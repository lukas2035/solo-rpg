import type { GameDetail, SceneMeta } from '@solo-rpg/shared'
import { NotFoundError, ValidationError, type NarratorContribution, type NarratorHooks } from '@solo-rpg/module-sdk/server'
import type { DirectorEvent, DirectorTag, NarrativeBrief } from '../shared/index.js'
import { buildSceneContext } from './context/contextBuilder.js'
import { buildBriefSection } from './director/briefPrompt.js'
import type { DirectorService } from './director/directorService.js'

export interface DirectorContributionInput {
  detail: GameDetail
  scene: SceneMeta
  /** Je modul v této scéně zapnutý (data modulu u scény) */
  active: boolean
  /** Ručně vybrané kontextové scény (id); prázdné = všechny předchozí */
  contextSceneIds: readonly string[]
  brief: NarrativeBrief | null
  /** Probíhající událost Režie, do které brief patří (jen u briefu s `eventId`) */
  event: DirectorEvent | null
  budget: { contextTokens: number }
  /** Čas pro výběr kontextu kampaně (testy); výchozí = teď */
  now?: number
}

/**
 * Příspěvek modulu do promptu vypravěče – čistá funkce. Scéna bez zapnutého modulu = null (jen vypravěč jádra);
 * jinak kontext kampaně (slot `context`) a Režie (slot `direction`).
 */
export function directorContribution(input: DirectorContributionInput): NarratorContribution | null {
  const { detail, scene, brief } = input
  if (!input.active) return null
  const context = buildSceneContext(detail, scene, { budgetTokens: input.budget.contextTokens, contextSceneIds: input.contextSceneIds, now: input.now })
  const sections: NarratorContribution['sections'] = context.sections.map(markdown => ({ slot: 'context' as const, markdown }))
  if (brief) sections.push({ slot: 'direction', markdown: buildBriefSection(brief, detail, input.event) })
  return { sections, included: context.included, tag: brief ? ({ briefId: brief.id } satisfies DirectorTag) : undefined }
}

function briefIdOf(tag: unknown): string | null {
  if (!tag || typeof tag !== 'object') return null
  const briefId = (tag as Partial<DirectorTag>).briefId
  return typeof briefId === 'string' ? briefId : null
}

/** Hooky vypravěče; služba vzniká až v `setup()`, proto se předává funkcí */
export function createNarratorHooks(director: () => DirectorService): NarratorHooks {
  return {
    async beforeGenerate({ game, detail, scene, budget }) {
      const data = await director().sceneData(game, scene.id)
      if (!data.active) return null
      const brief = data.director?.brief ?? null
      if (brief && brief.rollPhase === 'after' && !brief.outcome) throw new ValidationError('Nejdřív v režii zadej výsledek hodu / střetu – AI pak popíše dopad.')
      // Beat uvnitř probíhající události: AI dostane i její dosavadní průběh
      const event = brief?.eventId ? (data.director?.event ?? null) : null
      return directorContribution({ detail, scene, active: true, contextSceneIds: data.contextSceneIds, brief, event, budget })
    },
    async onSuggestionAccepted({ game, sceneId, suggestion, tag }) {
      const briefId = briefIdOf(tag)
      if (briefId) await director().consume(game, sceneId, briefId, suggestion.id)
    },
    async onSceneForgotten(game, sceneId) {
      try {
        await director().clear(game, sceneId)
      } catch (err) {
        // Scéna už může být smazaná – její data modulu odešla s ní
        if (!(err instanceof NotFoundError)) throw err
      }
    },
  }
}
