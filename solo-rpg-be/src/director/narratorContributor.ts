import type { DirectorEvent, GameDetail, NarrativeBrief, SceneMeta } from '@solo-rpg/shared'
import type { NarratorContribution } from '@solo-rpg/module-sdk/server'
import { buildSceneContext } from '../narrative/contextBuilder.js'
import type { NarratorContributor } from '../narrative/narratorPipeline.js'
import { ValidationError, type StorageProvider } from '../vault/StorageProvider.js'
import { buildBriefSection } from './briefPrompt.js'
import type { DirectorService } from './directorService.js'

/** Klíč v `AiSuggestion.moduleTags` – Režie se ve fázi 3 stěhuje do modulu `experimental-narrator` pod stejným id */
export const DIRECTOR_TAG_KEY = 'experimental-narrator'

export interface DirectorTag {
  briefId: string
}

export interface DirectorContributionInput {
  detail: GameDetail
  scene: SceneMeta
  brief: NarrativeBrief | null
  /** Probíhající událost Režie, do které brief patří (jen u briefu s `eventId`) */
  event: DirectorEvent | null
  budget: { contextTokens: number }
  /** Čas pro výběr kontextu kampaně (testy); výchozí = teď */
  now?: number
}

/**
 * Příspěvek pokročilého režimu do promptu vypravěče – čistá funkce. Základní režim scény = null (jen vypravěč, postavy,
 * scéna a její průběh); pokročilý = kontext kampaně (slot `context`) a Režie (slot `direction`).
 */
export function directorContribution(input: DirectorContributionInput): NarratorContribution | null {
  const { detail, scene, brief } = input
  if (scene.aiMode !== 'advanced') return null
  const context = buildSceneContext(detail, scene, { budgetTokens: input.budget.contextTokens, now: input.now })
  const sections: NarratorContribution['sections'] = context.sections.map(markdown => ({ slot: 'context' as const, markdown }))
  if (brief) sections.push({ slot: 'direction', markdown: buildBriefSection(brief, detail, input.event) })
  return { sections, included: context.included, tag: brief ? ({ briefId: brief.id } satisfies DirectorTag) : undefined }
}

function briefIdOf(tag: unknown): string | null {
  if (!tag || typeof tag !== 'object') return null
  const briefId = (tag as Partial<DirectorTag>).briefId
  return typeof briefId === 'string' ? briefId : null
}

/** Režie jako přispěvatel do pipeline vypravěče (do fáze 3 interní součást jádra, pak modul `experimental-narrator`) */
export function directorContributor(director: DirectorService, storage: StorageProvider): NarratorContributor {
  return {
    id: DIRECTOR_TAG_KEY,
    hooks: {
      async beforeGenerate({ game, detail, scene, budget }) {
        if (scene.aiMode !== 'advanced') return null
        const stored = await storage.getSceneDirector(game, scene.id)
        const brief = stored?.brief ?? null
        if (brief && brief.rollPhase === 'after' && !brief.outcome) throw new ValidationError('Nejdřív v režii zadej výsledek hodu / střetu – AI pak popíše dopad.')
        // Beat uvnitř probíhající události: AI dostane i její dosavadní průběh
        const event = brief?.eventId ? (stored?.event ?? null) : null
        return directorContribution({ detail, scene, brief, event, budget })
      },
      async onSuggestionAccepted({ game, sceneId, suggestion, tag }) {
        const briefId = briefIdOf(tag)
        if (briefId) await director.consume(game, sceneId, briefId, suggestion.id)
      },
      async onSceneForgotten(game, sceneId) {
        await director.clear(game, sceneId)
      },
    },
  }
}
