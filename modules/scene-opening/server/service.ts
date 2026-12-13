import fs from 'node:fs/promises'
import { AiError, NotFoundError, ValidationError, type ModuleServerContext } from '@solo-rpg/module-sdk/server'
import { campaignNarratorName, type GameDetail, type SceneMeta } from '@solo-rpg/shared'
import {
  GENERATOR_ID,
  OpeningOutputSchema,
  hasAdultStyle,
  previousScene,
  secretHintList,
  type AcceptResponse,
  type GenerateRequest,
  type GenerateResponse,
  type ImagePromptRequest,
  type ImagePromptResponse,
  type OpeningOutput,
} from '../shared/index.js'
import {
  MAX_TOKENS,
  SECRET_EXTRA_TOKENS,
  buildImagePromptMessages,
  buildOpeningMessages,
  parseImagePrompt,
  parseOpening,
  PREVIOUS_PROSE_TAIL_CHARS,
  PREVIOUS_TEXT_BUDGET_TOKENS,
  sceneTextFromEntries,
  sceneTextFromProse,
  type PreviousScene,
  type SceneText,
} from './opening.js'

/** Název položky skryté paměti – vidí ho hráč, nesmí nic prozradit */
export const SECRET_MEMORY_TITLE = 'Tajné pozadí scény'

/** Prompty se čtou při každém běhu, ať je jde ladit bez restartu serveru */
async function readPrompt(file: string): Promise<string> {
  const url = new URL(`./prompts/${file}`, import.meta.url)
  try {
    return await fs.readFile(url, 'utf8')
  } catch {
    throw new AiError(500, `Soubor s promptem modulu Začátek scény nenalezen: ${url.pathname}`)
  }
}

export class OpeningService {
  constructor(private readonly ctx: ModuleServerContext) {}

  private async scene(game: string, sceneId: string): Promise<{ detail: GameDetail; scene: SceneMeta }> {
    const detail = await this.ctx.storage.getGame(game)
    if (!detail) throw new NotFoundError(`Hra „${game}“ neexistuje.`)
    const scene = detail.scenes.find(s => s.id === sceneId)
    if (!scene) throw new NotFoundError(`Scéna „${sceneId}“ neexistuje.`)
    return { detail, scene }
  }

  private async sceneText(game: string, detail: GameDetail, scene: SceneMeta, short = false): Promise<SceneText | null> {
    if (scene.mode === 'prose') return sceneTextFromProse(await this.ctx.storage.getSceneDocument(game, scene.id), short ? PREVIOUS_PROSE_TAIL_CHARS : undefined)
    const entries = (await this.ctx.storage.getSceneEntries(game, scene.id)) ?? []
    return sceneTextFromEntries(entries, detail.setup.characters, campaignNarratorName(detail.setup.narratorName), short ? PREVIOUS_TEXT_BUDGET_TOKENS : undefined)
  }

  /** Předchozí scéna podle pořadí – shrnutí a krátký konec textu; null = scéna je první */
  private async previous(game: string, detail: GameDetail, scene: SceneMeta): Promise<PreviousScene | null> {
    const previous = previousScene(detail.scenes, scene.id)
    if (!previous) return null
    return { title: previous.title, summary: previous.summary, text: await this.sceneText(game, detail, previous, true) }
  }

  /**
   * Uloží zadání do scény (se stylem 🔞 scénu i označí) a napíše úvod. Tajné pozadí zůstane jen ve výstupu běhu –
   * do skryté paměti ho zapíše až `accept`.
   */
  async generate(game: string, sceneId: string, request: GenerateRequest): Promise<GenerateResponse> {
    const { scene } = await this.scene(game, sceneId)
    const adult = scene.adult || hasAdultStyle(request.brief)
    const sceneUpdated = request.brief !== scene.aiPrompt || adult !== scene.adult
    if (sceneUpdated) await this.ctx.storage.updateScene(game, scene.id, { title: scene.title, aiPrompt: request.brief, adult })

    const mode = scene.mode === 'play' ? request.secret : 'off'
    const secret = mode !== 'off'
    // Nápad na řádek, bez odrážek; prázdné řádky a samotné odrážky se nepočítají
    const secretHints = secret ? secretHintList(request.secretHints).join('\n') : ''
    const prompts = {
      system: await readPrompt('opening.md'),
      secret: secret ? await readPrompt('secret-background.md') : '',
      decide: mode === 'auto' && !secretHints ? await readPrompt('secret-decide.md') : '',
    }
    const { runId, output } = await this.ctx.generation.run<OpeningOutput>({
      game,
      sceneId: scene.id,
      generatorId: GENERATOR_ID,
      input: { brief: request.brief, length: request.length, secret: mode, secretHints, previous: request.previous },
      secret,
      buildMessages: async material =>
        buildOpeningMessages(material, {
          length: request.length,
          secret: mode,
          secretHints,
          prompts,
          sceneText: await this.sceneText(game, material.detail, material.scene),
          previous: request.previous ? await this.previous(game, material.detail, material.scene) : null,
        }),
      parse: result => parseOpening(result.content, secret),
      options: { maxTokens: MAX_TOKENS[request.length] + (secret ? SECRET_EXTRA_TOKENS : 0) },
    })
    return { runId, text: output.text, hasSecret: output.secret !== null, noSecretReason: output.noSecretReason, sceneUpdated }
  }

  /** Prompt obrázku z hotového (případně upraveného) textu – bez kontextu a bez skryté paměti */
  async imagePrompt(game: string, sceneId: string, request: ImagePromptRequest): Promise<ImagePromptResponse> {
    await this.openingRun(game, sceneId, request.parentRunId)
    const system = await readPrompt('image-prompt.md')
    const { runId, output } = await this.ctx.generation.run<string>({
      game,
      sceneId,
      generatorId: GENERATOR_ID,
      input: { text: request.text },
      parentRunId: request.parentRunId,
      buildMessages: material => buildImagePromptMessages(material, request.text, system),
      parse: result => parseImagePrompt(result.content),
      options: { aiUsage: 'image-prompt', memory: false, context: false, maxTokens: 600 },
    })
    return { runId, prompt: output }
  }

  /** Hráč vložil úvod do scény – tajné pozadí běhu se zapíše do skryté paměti (opakované volání nic nezdvojí) */
  async accept(game: string, sceneId: string, runId: string): Promise<AcceptResponse> {
    const output = await this.openingRun(game, sceneId, runId)
    if (!output.secret) return { memoryItemId: null }
    const existing = (await this.ctx.memory.list(game, sceneId)).find(item => item.runId === runId)
    if (existing) return { memoryItemId: existing.id }
    const item = await this.ctx.memory.add(game, sceneId, { generatorId: GENERATOR_ID, title: SECRET_MEMORY_TITLE, markdown: output.secret, runId })
    return { memoryItemId: item.id }
  }

  /** Úspěšný běh úvodu v této scéně */
  private async openingRun(game: string, sceneId: string, runId: string): Promise<OpeningOutput> {
    const run = await this.ctx.generation.getRun(game, runId)
    const output = OpeningOutputSchema.safeParse(run?.output)
    if (!run || run.sceneId !== sceneId || run.generatorId !== GENERATOR_ID || run.status !== 'ok' || !output.success) {
      throw new ValidationError('Běh úvodu scény neexistuje nebo už byl smazán.')
    }
    return output.data
  }
}
