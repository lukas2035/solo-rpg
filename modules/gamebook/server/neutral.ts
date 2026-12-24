import { AiError, NotFoundError, ValidationError, type ChatMessage, type ModuleServerContext } from '@solo-rpg/module-sdk/server'
import type { SceneMeta } from '@solo-rpg/shared'
import { MODULE_ID, NEUTRAL_MAX_LENGTH, summaryHash, type NeutralSummary, type NeutralView } from '../shared/index.js'
import { currentNeutral, previousScenes } from './context.js'
import { readPrompt } from './prompts.js'

export const NEUTRAL_KEY = 'neutral'
const MAX_TOKENS = 1000

export function buildNeutralMessages(system: string, scene: SceneMeta): ChatMessage[] {
  return [
    { role: 'system', content: system.trim() },
    { role: 'user', content: `## Scéna: ${scene.title}\n${scene.summary.trim()}` },
  ]
}

/** Neutrální shrnutí scén 🔞 – jediné, co se o nich dozví běžné scény */
export class NeutralSummaries {
  /** Právě vznikající shrnutí; souběžné žádosti o totéž se spojí do jednoho volání AI */
  private readonly running = new Map<string, Promise<void>>()

  constructor(private readonly ctx: ModuleServerContext) {}

  /** Neutrální shrnutí čte jen vlastní sestavovač – s jiným se za ně neplatí */
  private async needed(game: string): Promise<boolean> {
    return (await this.ctx.storage.getGameAi(game)).contextBuilder === MODULE_ID
  }

  private async scene(game: string, sceneId: string): Promise<SceneMeta> {
    const detail = await this.ctx.storage.getGame(game)
    const scene = detail?.scenes.find(s => s.id === sceneId)
    if (!scene) throw new NotFoundError(`Scéna „${sceneId}“ v kampani neexistuje.`)
    return scene
  }

  private stored(game: string, sceneId: string) {
    return this.ctx.data.get<NeutralSummary>(game, NEUTRAL_KEY, sceneId)
  }

  /** Po uložení shrnutí scény */
  async onSummarized(game: string, sceneId: string): Promise<void> {
    const scene = await this.scene(game, sceneId)
    if (scene.adult && !scene.offStory && (await this.needed(game))) await this.create(game, scene)
  }

  /** Před tahem v běžné scéně dožene neutrální shrnutí, která chybí; selhání tah nezastaví (scéna se vynechá) */
  async catchUp(game: string, sceneId: string, count: number): Promise<void> {
    const detail = await this.ctx.storage.getGame(game)
    const scene = detail?.scenes.find(s => s.id === sceneId)
    if (!detail || !scene || scene.adult) return
    const adult = previousScenes(detail, scene, count).filter(s => s.adult && s.summary.trim())
    if (!adult.length || !(await this.needed(game))) return
    const results = await Promise.allSettled(adult.map(s => this.create(game, s)))
    for (const [i, result] of results.entries()) {
      if (result.status === 'rejected') {
        const reason = result.reason instanceof Error ? result.reason.message : String(result.reason)
        this.ctx.log.warn(`[gamebook] neutrální shrnutí scény „${adult[i].title}“ se nepodařilo vytvořit: ${reason}`)
      }
    }
  }

  private create(game: string, scene: SceneMeta): Promise<void> {
    const key = `${scene.id}:${summaryHash(scene.summary)}`
    const existing = this.running.get(key)
    if (existing) return existing
    const promise = this.generate(game, scene).finally(() => this.running.delete(key))
    this.running.set(key, promise)
    return promise
  }

  private async generate(game: string, scene: SceneMeta): Promise<void> {
    if (!scene.summary.trim() || currentNeutral(scene, await this.stored(game, scene.id))) return
    const messages = buildNeutralMessages(await readPrompt('neutral-summary.md'), scene)
    const text = await this.ctx.ai.chatWith(
      game,
      'neutral-summary',
      messages,
      result => {
        const content = result.content.trim()
        if (result.refusal || !content) throw new AiError(502, 'AI neutrální shrnutí nevrátila.')
        return content.slice(0, NEUTRAL_MAX_LENGTH)
      },
      { maxTokens: MAX_TOKENS, scene: scene.title },
    )
    // Hráč mohl mezitím napsat vlastní, nebo se změnilo shrnutí scény
    const latest = await this.scene(game, scene.id)
    if (latest.summary !== scene.summary || currentNeutral(latest, await this.stored(game, scene.id))) return
    await this.ctx.data.set(game, NEUTRAL_KEY, { text, sourceHash: summaryHash(scene.summary) } satisfies NeutralSummary, scene.id)
  }

  async view(game: string, sceneId: string): Promise<NeutralView> {
    const scene = await this.scene(game, sceneId)
    const stored = await this.stored(game, sceneId)
    return { text: stored?.text ?? '', current: currentNeutral(scene, stored) !== null }
  }

  /** Úprava hráčem platí pro současné shrnutí scény; prázdný text = nechat vytvořit znovu */
  async save(game: string, sceneId: string, text: string): Promise<NeutralView> {
    const scene = await this.scene(game, sceneId)
    if (!text) {
      await this.ctx.data.delete(game, NEUTRAL_KEY, sceneId)
      return { text: '', current: false }
    }
    if (!scene.summary.trim()) throw new ValidationError('Scéna nemá shrnutí, ke kterému by neutrální shrnutí patřilo.')
    await this.ctx.data.set(game, NEUTRAL_KEY, { text, sourceHash: summaryHash(scene.summary) } satisfies NeutralSummary, sceneId)
    return { text, current: true }
  }
}
