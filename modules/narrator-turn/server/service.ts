import fs from 'node:fs/promises'
import { AiError, NotFoundError, ValidationError, type ModuleServerContext } from '@solo-rpg/module-sdk/server'
import { campaignNarratorName } from '@solo-rpg/shared'
import {
  EMPTY_STATE,
  MAX_WRITTEN,
  NO_NARRATOR_MESSAGE,
  TURN_GENERATOR_ID,
  TurnRunInputSchema,
  TurnSettingsSchema,
  TurnStateSchema,
  DEFAULT_SETTINGS,
  type AiCharactersResponse,
  type RegenerateRequest,
  type RegenerateResponse,
  type TurnOutput,
  type TurnRequest,
  type TurnResponse,
  type TurnSettings,
  type TurnState,
  type WrittenEntry,
  type WrittenRequest,
} from '../shared/index.js'
import { MAX_TOKENS, buildTurnMessages, parseRegenerated, parseTurn, previousNarratorNames, sceneCharacters } from './turn.js'

const DATA_KEY = 'turn'

/** Prompty se čtou při každém běhu, ať je jde ladit bez restartu serveru */
async function readPrompt(file: string): Promise<string> {
  const url = new URL(`./prompts/${file}`, import.meta.url)
  try {
    return await fs.readFile(url, 'utf8')
  } catch {
    throw new AiError(500, `Soubor s promptem modulu Tah vypravěče nenalezen: ${url.pathname}`)
  }
}

export class TurnService {
  constructor(private readonly ctx: ModuleServerContext) {}

  async state(game: string, sceneId: string): Promise<TurnState> {
    const stored = await this.ctx.data.get<unknown>(game, DATA_KEY, sceneId)
    const parsed = TurnStateSchema.safeParse(stored ?? EMPTY_STATE)
    return parsed.success ? parsed.data : EMPTY_STATE
  }

  /** Hraná scéna s vypravěčem a vše, co běh tahu potřebuje */
  private async prepare(game: string, sceneId: string) {
    const detail = await this.ctx.storage.getGame(game)
    if (!detail) throw new NotFoundError(`Hra „${game}“ neexistuje.`)
    const scene = detail.scenes.find(s => s.id === sceneId)
    if (!scene) throw new ValidationError(`Scéna „${sceneId}“ v kampani neexistuje.`)
    const narrator = scene.narrator ? detail.setup.narrators.find(n => n.name === scene.narrator) : undefined
    if (!narrator) throw new ValidationError(NO_NARRATOR_MESSAGE)

    const parsedSettings = TurnSettingsSchema.safeParse(await this.ctx.settings(game))
    const settings: TurnSettings = parsedSettings.success ? parsedSettings.data : DEFAULT_SETTINGS
    const entries = (await this.ctx.storage.getSceneEntries(game, sceneId)) ?? []
    const system = await readPrompt('turn.md')
    const rulesPrompt = settings.rules ? await readPrompt('rules.md') : null
    const { player, ai } = sceneCharacters({ detail, scene })
    const aliases = [campaignNarratorName(detail.setup.narratorName), ...previousNarratorNames(entries, narrator)]
    return { detail, scene, narrator, settings, entries, system, rulesPrompt, characters: [...player, ...ai], aliases }
  }

  /** Vygeneruje tah; repliky vloží do scény klient a jejich id ohlásí přes `written` */
  async turn(game: string, sceneId: string, request: TurnRequest): Promise<TurnResponse> {
    const { narrator, settings, entries, system, rulesPrompt, characters, aliases } = await this.prepare(game, sceneId)
    const { runId, output } = await this.ctx.generation.run<TurnOutput>({
      game,
      sceneId,
      generatorId: TURN_GENERATOR_ID,
      input: { prompt: request.prompt, settings },
      buildMessages: material => buildTurnMessages(material, { system, rulesPrompt, settings, entries, userPrompt: request.prompt }),
      parse: result => ({ entries: parseTurn(result.content, characters, narrator, aliases) }),
      options: { maxTokens: MAX_TOKENS[settings.length] },
    })
    return { runId, entries: output.entries }
  }

  /** Klient vložil repliky tahu `runId` do scény: zapamatují se, aby je šlo přegenerovat */
  async written(game: string, sceneId: string, request: WrittenRequest): Promise<TurnState> {
    const run = await this.ctx.generation.getRun(game, request.runId)
    if (!run || run.sceneId !== sceneId || run.generatorId !== TURN_GENERATOR_ID || run.status !== 'ok') {
      throw new ValidationError('Tah, ke kterému repliky patří, ve scéně není.')
    }
    const ids = new Set(request.entryIds)
    const present = new Set(((await this.ctx.storage.getSceneEntries(game, sceneId)) ?? []).map(e => e.id))
    const state = await this.state(game, sceneId)
    const kept = state.written.filter(w => !ids.has(w.entryId) && present.has(w.entryId))
    const added: WrittenEntry[] = request.entryIds.map(entryId => ({ entryId, runId: request.runId }))
    return this.save(game, sceneId, [...kept, ...added])
  }

  /**
   * Napíše znovu jednu repliku tahu: AI dostane průběh scény jen po ni, původní znění a pokyn hráče. Do scény nový
   * text dá klient (`updateSceneEntry`); u repliky se zapamatuje nový běh.
   */
  async regenerate(game: string, sceneId: string, request: RegenerateRequest): Promise<RegenerateResponse> {
    const state = await this.state(game, sceneId)
    const written = state.written.find(w => w.entryId === request.entryId)
    if (!written) throw new ValidationError('Přegenerovat jde jen repliku, kterou napsal Tah vypravěče.')
    const { detail, narrator, settings, entries, system, rulesPrompt, characters, aliases } = await this.prepare(game, sceneId)
    const index = entries.findIndex(e => e.id === request.entryId)
    if (index < 0) throw new ValidationError('Replika už ve scéně není.')
    const target = entries[index]
    const speakerName = target.characterName
    const speakerCharacter = speakerName === null ? null : detail.setup.characters.find(c => c.name === speakerName)
    if (speakerName !== null && !speakerCharacter) throw new ValidationError(`Postava „${speakerName}“ v kampani není.`)
    const speaker = speakerCharacter ? speakerCharacter.nickname : campaignNarratorName(detail.setup.narratorName)
    const parseCharacters = speakerCharacter && !characters.some(c => c.name === speakerCharacter.name) ? [...characters, speakerCharacter] : characters
    const prompt = await this.originalPrompt(game, written.runId)

    const { runId, output } = await this.ctx.generation.run<TurnOutput>({
      game,
      sceneId,
      generatorId: TURN_GENERATOR_ID,
      input: { prompt, settings, regenerate: { entryId: target.id, instruction: request.instruction, original: target.text } },
      parentRunId: written.runId,
      buildMessages: material =>
        buildTurnMessages(material, {
          system,
          rulesPrompt,
          settings,
          entries: entries.slice(0, index),
          userPrompt: prompt,
          regenerate: { speaker, original: target.text, instruction: request.instruction },
        }),
      parse: result => ({ entries: [{ character: speakerName, text: parseRegenerated(result.content, speakerName, parseCharacters, narrator, aliases) }] }),
      options: { maxTokens: MAX_TOKENS[settings.length] },
    })

    const latest = await this.state(game, sceneId)
    await this.save(game, sceneId, latest.written.map(w => (w.entryId === target.id ? { ...w, runId } : w)))
    return { runId, text: output.entries[0].text }
  }

  /** Pokyn tahu, který repliku napsal (přegenerování ho dědí); běh smazaný ořezem = bez pokynu */
  private async originalPrompt(game: string, runId: string): Promise<string> {
    const run = await this.ctx.generation.getRun(game, runId)
    const input = TurnRunInputSchema.safeParse(run?.input ?? {})
    return input.success ? input.data.prompt : ''
  }

  private async save(game: string, sceneId: string, written: WrittenEntry[]): Promise<TurnState> {
    const next: TurnState = { written: written.slice(-MAX_WRITTEN) }
    await this.ctx.data.set(game, DATA_KEY, next, sceneId)
    return next
  }

  /** Označí postavy scény jako hrané AI (totéž, co hráč udělá v nastavení AI scény); dosavadní zůstanou */
  async addAiCharacters(game: string, sceneId: string, names: string[]): Promise<AiCharactersResponse> {
    const detail = await this.ctx.storage.getGame(game)
    if (!detail) throw new NotFoundError(`Hra „${game}“ neexistuje.`)
    const scene = detail.scenes.find(s => s.id === sceneId)
    if (!scene) throw new ValidationError(`Scéna „${sceneId}“ v kampani neexistuje.`)
    const missing = names.filter(name => !scene.characters.includes(name))
    if (missing.length) throw new ValidationError(`Postava „${missing[0]}“ ve scéně není.`)
    const aiCharacters = [...new Set([...scene.aiCharacters, ...names])]
    const saved = await this.ctx.storage.updateScene(game, sceneId, { title: scene.title, aiCharacters })
    return { aiCharacters: saved.aiCharacters }
  }
}
