import fs from 'node:fs/promises'
import { AiError, NotFoundError, ValidationError, type ModuleServerContext } from '@solo-rpg/module-sdk/server'
import { campaignNarratorName } from '@solo-rpg/shared'
import {
  EMPTY_STATE,
  MAX_REASONS,
  NO_NARRATOR_MESSAGE,
  TURN_GENERATOR_ID,
  TurnSettingsSchema,
  TurnStateSchema,
  DEFAULT_SETTINGS,
  type RejectRequest,
  type TurnOutput,
  type TurnRequest,
  type TurnState,
} from '../shared/index.js'
import { MAX_TOKENS, buildTurnMessages, parseTurn, previousNarratorNames, sceneCharacters } from './turn.js'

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

  /**
   * Vygeneruje tah a uloží ho jako rozpracovaný návrh scény (přepíše předchozí – tak funguje i „Znovu“).
   * Do běhu jdou důvody odmítnutí předchozích návrhů ve scéně.
   */
  async turn(game: string, sceneId: string, request: TurnRequest): Promise<TurnState> {
    const detail = await this.ctx.storage.getGame(game)
    if (!detail) throw new NotFoundError(`Hra „${game}“ neexistuje.`)
    const scene = detail.scenes.find(s => s.id === sceneId)
    if (!scene) throw new ValidationError(`Scéna „${sceneId}“ v kampani neexistuje.`)
    const narrator = scene.narrator ? detail.setup.narrators.find(n => n.name === scene.narrator) : undefined
    if (!narrator) throw new ValidationError(NO_NARRATOR_MESSAGE)

    const parsedSettings = TurnSettingsSchema.safeParse(await this.ctx.settings(game))
    const settings = parsedSettings.success ? parsedSettings.data : DEFAULT_SETTINGS
    const { rejectedReasons } = await this.state(game, sceneId)
    const entries = (await this.ctx.storage.getSceneEntries(game, sceneId)) ?? []
    const system = await readPrompt('turn.md')
    const rulesPrompt = settings.rules ? await readPrompt('rules.md') : null
    const { player, ai } = sceneCharacters({ detail, scene })
    const aliases = [campaignNarratorName(detail.setup.narratorName), ...previousNarratorNames(entries, narrator)]

    const { runId, output } = await this.ctx.generation.run<TurnOutput>({
      game,
      sceneId,
      generatorId: TURN_GENERATOR_ID,
      input: { prompt: request.prompt, rejectedReasons, settings },
      buildMessages: material => buildTurnMessages(material, { system, rulesPrompt, settings, entries, userPrompt: request.prompt, rejectedReasons }),
      parse: result => ({ entries: parseTurn(result.content, [...player, ...ai], narrator, aliases) }),
      options: { maxTokens: MAX_TOKENS[settings.length] },
    })

    const next: TurnState = { ...(await this.state(game, sceneId)), draft: { runId, prompt: request.prompt, entries: output.entries } }
    await this.ctx.data.set(game, DATA_KEY, next, sceneId)
    return next
  }

  /**
   * Hráč návrh přijal (repliky už vložil klient přes `insertIntoScene`): návrh zmizí a důvody odmítnutí se vymažou.
   * Jiný než aktuální návrh nic nezmění – opakované přijetí je neškodné.
   */
  async accept(game: string, sceneId: string, runId: string): Promise<TurnState> {
    const state = await this.state(game, sceneId)
    if (state.draft?.runId !== runId) return state
    const next: TurnState = { draft: null, rejectedReasons: [] }
    await this.ctx.data.set(game, DATA_KEY, next, sceneId)
    return next
  }

  /** Odmítnutí návrhu; neprázdný důvod se uloží (posledních `MAX_REASONS`) a půjde do dalšího běhu */
  async reject(game: string, sceneId: string, request: RejectRequest): Promise<TurnState> {
    const state = await this.state(game, sceneId)
    if (state.draft?.runId !== request.runId) throw new ValidationError('Tento návrh už neplatí – mezitím vznikl jiný nebo byl vyřízen.')
    const rejectedReasons = request.reason ? [...state.rejectedReasons, request.reason].slice(-MAX_REASONS) : state.rejectedReasons
    const next: TurnState = { draft: null, rejectedReasons }
    await this.ctx.data.set(game, DATA_KEY, next, sceneId)
    return next
  }

  async clearReasons(game: string, sceneId: string): Promise<TurnState> {
    const next: TurnState = { ...(await this.state(game, sceneId)), rejectedReasons: [] }
    await this.ctx.data.set(game, DATA_KEY, next, sceneId)
    return next
  }
}
