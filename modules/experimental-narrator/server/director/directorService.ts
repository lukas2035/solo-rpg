import type { GameDetail, SceneMeta } from '@solo-rpg/shared'
import { NotFoundError, ValidationError, type ModuleServerContext } from '@solo-rpg/module-sdk/server'
import {
  DEFAULT_SCENE_DATA,
  type BriefPatch,
  type CampaignPulse,
  type DirectorEvent,
  type DirectorState,
  type NarrativeBrief,
  type NarratorSettings,
  type RollOutcome,
  type SceneData,
  type SceneDirector,
} from '../../shared/index.js'
import { applyBriefPatch, buildBrief } from './briefBuilder.js'
import { describeBrief } from './briefPrompt.js'
import { beatFromPayload, computePulse, type BeatRecord } from './pulse.js'
import { randomSeed } from './rng.js'

/** Druhy událostí modulu (host před ně doplní `module.experimental-narrator.`); z `beat.accepted` se skládá puls */
export const BEAT_ACCEPTED_EVENT = 'beat.accepted'
export const BRIEF_CREATED_EVENT = 'brief.created'
export const EVENT_STARTED_EVENT = 'event.started'
export const EVENT_RESOLVED_EVENT = 'event.resolved'
export const EVENT_ABANDONED_EVENT = 'event.abandoned'

/** Kolik posledních beatů se čte pro puls */
const BEAT_HISTORY = 50

const EMPTY: SceneDirector = { brief: null, event: null }

/**
 * Director v1 (docs/ARCHITECTURE_V2.md §4.1, §4.3): drží rozpracovaný `NarrativeBrief` a probíhající `DirectorEvent`
 * per scéna (data modulu u scény – přežije restart), dopočítává `CampaignPulse` a při přijetí návrhu, který podle briefu
 * vznikl, zapíše beat do událostí modulu (z nich se puls příště skládá) a posune událost: první beat ji založí,
 * rozuzlení uzavře.
 */
export class DirectorService {
  constructor(private readonly ctx: ModuleServerContext) {}

  private async beats(game: string): Promise<BeatRecord[]> {
    const events = await this.ctx.events.list(game, { kinds: [BEAT_ACCEPTED_EVENT], limit: BEAT_HISTORY })
    return events.map(e => beatFromPayload(e.payload, e.createdAt)).filter((b): b is BeatRecord => b !== null)
  }

  private settings(game: string): Promise<NarratorSettings> {
    return this.ctx.settings<NarratorSettings>(game)
  }

  /** Data modulu u scény (nic uloženo = výchozí) */
  async sceneData(game: string, sceneId: string): Promise<SceneData> {
    return (await this.ctx.data.get<SceneData>(game, 'scene', sceneId)) ?? DEFAULT_SCENE_DATA
  }

  async saveSceneData(game: string, sceneId: string, data: SceneData): Promise<void> {
    await this.ctx.data.set(game, 'scene', data, sceneId)
  }

  private async saveDirector(game: string, sceneId: string, director: SceneDirector): Promise<void> {
    await this.saveSceneData(game, sceneId, { ...(await this.sceneData(game, sceneId)), director })
  }

  private async detail(game: string): Promise<GameDetail> {
    const detail = await this.ctx.storage.getGame(game)
    if (!detail) throw new NotFoundError(`Hra „${game}“ neexistuje.`)
    return detail
  }

  private scene(detail: GameDetail, sceneId: string): SceneMeta {
    const scene = detail.scenes.find(s => s.id === sceneId)
    if (!scene) throw new NotFoundError(`Scéna „${sceneId}“ neexistuje.`)
    return scene
  }

  private async pulseOf(game: string, detail: GameDetail): Promise<CampaignPulse> {
    return computePulse(detail, await this.beats(game), (await this.settings(game)).pulseOverride)
  }

  async pulse(game: string): Promise<CampaignPulse> {
    return this.pulseOf(game, await this.detail(game))
  }

  /** Rozpracovaný brief scény; null i pro scénu, kde modul není zapnutý (brief se tam ignoruje) */
  async pending(game: string, sceneId: string): Promise<NarrativeBrief | null> {
    const data = await this.sceneData(game, sceneId)
    return data.active ? (data.director?.brief ?? null) : null
  }

  async get(game: string, sceneId: string): Promise<DirectorState> {
    const detail = await this.detail(game)
    this.scene(detail, sceneId)
    const [pulse, data] = await Promise.all([this.pulseOf(game, detail), this.sceneData(game, sceneId)])
    const stored = data.director ?? EMPTY
    return { pulse, brief: stored.brief, event: stored.event }
  }

  /**
   * Nový brief (nahradí případný rozpracovaný); bez seedu = náhodný („přehodit“). Má‑li scéna aktivní událost,
   * brief je jejím dalším beatem; `resolve` ji uzavře beatem rozuzlení s daným výsledkem.
   */
  async create(game: string, sceneId: string, seed?: number, resolve?: { outcome: RollOutcome | null }): Promise<NarrativeBrief> {
    const detail = await this.detail(game)
    const scene = this.scene(detail, sceneId)
    const data = await this.sceneData(game, sceneId)
    if (!data.active) throw new ValidationError('Experimentální AI vypravěč není v této scéně zapnutý (🤖 → nastavení AI).')
    const stored = data.director ?? EMPTY
    if (resolve && !stored.event) throw new NotFoundError('Scéna nemá probíhající událost, kterou by šlo uzavřít.')
    const [pulse, settings] = await Promise.all([this.pulseOf(game, detail), this.settings(game)])
    const brief = buildBrief({ detail, scene, pulse, seed: seed ?? randomSeed(), rulesSystem: settings.rulesSystem, event: stored.event, resolve, newId: this.ctx.newId })
    await this.saveSceneData(game, sceneId, { ...data, director: { ...stored, brief } })
    await this.ctx.events.append(game, { sceneId, kind: BRIEF_CREATED_EVENT, payload: { briefId: brief.id, eventId: brief.eventId, seed: brief.seed, summary: describeBrief(brief), pulse } })
    return brief
  }

  async patch(game: string, sceneId: string, patch: BriefPatch): Promise<NarrativeBrief> {
    const detail = await this.detail(game)
    this.scene(detail, sceneId)
    const stored = (await this.sceneData(game, sceneId)).director ?? EMPTY
    if (!stored.brief) throw new NotFoundError('Scéna nemá rozpracovaný brief – nech si vygenerovat nový.')
    const next = applyBriefPatch(stored.brief, patch, (await this.settings(game)).rulesSystem)
    await this.saveDirector(game, sceneId, { ...stored, brief: next })
    return next
  }

  /** Přeskočit režii – scéna se bude psát bez briefu (událost zůstává) */
  async clear(game: string, sceneId: string): Promise<void> {
    const stored = (await this.ctx.data.get<SceneData>(game, 'scene', sceneId))?.director
    if (!stored?.brief) return
    await this.saveDirector(game, sceneId, { ...stored, brief: null })
  }

  /** Hráč událost zahodil bez rozuzlení (brief, který k ní patřil, také) */
  async abandonEvent(game: string, sceneId: string): Promise<DirectorState> {
    const detail = await this.detail(game)
    this.scene(detail, sceneId)
    const stored = (await this.sceneData(game, sceneId)).director ?? EMPTY
    if (stored.event) {
      const brief = stored.brief?.eventId === stored.event.id ? null : stored.brief
      await this.saveDirector(game, sceneId, { brief, event: null })
      await this.ctx.events.append(game, { sceneId, kind: EVENT_ABANDONED_EVENT, payload: { eventId: stored.event.id, beats: stored.event.beats.length } })
    }
    return this.get(game, sceneId)
  }

  /**
   * Návrh podle briefu byl přijat → beat je kánon: zapsat do událostí, brief uvolnit a posunout událost
   * (první beat nové události ji založí, pokud není jednorázová; rozuzlení uzavře)
   */
  async consume(game: string, sceneId: string, briefId: string, suggestionId: string): Promise<void> {
    const stored = (await this.sceneData(game, sceneId)).director ?? EMPTY
    const brief = stored.brief
    if (!brief || brief.id !== briefId) return
    const now = Date.now()
    const beat = { briefId, suggestionId, beatKind: brief.beatKind, rollPhase: brief.rollPhase, difficulty: brief.difficulty, outcome: brief.outcome, twist: brief.twist, createdAt: now }
    let event: DirectorEvent | null = stored.event

    if (brief.mode === 'event') {
      if (event && brief.eventId === event.id) {
        event = { ...event, beats: [...event.beats, beat] }
      } else if (!event && (brief.beatKind !== 'resolution' || brief.rollPhase === 'before')) {
        // Rozuzlení bez hodu je jednorázová událost – nezakládá se
        event = {
          id: this.ctx.newId('evt'),
          sceneId,
          eventType: brief.eventType ?? 'neutral',
          obstacleKind: brief.obstacleKind,
          stakes: brief.stakes,
          focus: brief.focus,
          status: 'active',
          beats: [beat],
          createdAt: now,
          resolvedAt: null,
        }
        await this.ctx.events.append(game, { sceneId, kind: EVENT_STARTED_EVENT, payload: { eventId: event.id, eventType: event.eventType, obstacleKind: event.obstacleKind, stakes: event.stakes } })
      }
    }

    await this.ctx.events.append(game, { sceneId, kind: BEAT_ACCEPTED_EVENT, payload: { suggestionId, brief, eventId: event?.id ?? null, summary: describeBrief(brief) } })

    // Rozuzlení uzavře událost; výjimkou je rozuzlení, které teprve vede k hodu (výsledek přijde dalším beatem)
    if (event && event.status === 'active' && brief.eventId === event.id && brief.beatKind === 'resolution' && brief.rollPhase !== 'before') {
      await this.ctx.events.append(game, { sceneId, kind: EVENT_RESOLVED_EVENT, payload: { eventId: event.id, outcome: brief.outcome, beats: event.beats.length } })
      event = null
    }
    await this.saveDirector(game, sceneId, { brief: null, event })
  }
}
