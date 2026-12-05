import type { AiSuggestion } from '@solo-rpg/shared'
import type { NarratorHooks, NarratorTurn } from '@solo-rpg/module-sdk/server'
import type { FastifyBaseLogger as Logger } from 'fastify'

/**
 * Hooky AI vypravěče hraných scén (docs/ARCHITECTURE_MODULES.md §6.3): jádro v daných bodech obvolá přispěvatele
 * (zapnuté moduly kampaně v pořadí registrace) a o jejich identitě nic neví.
 */

/** Přispěvatel do pipeline vypravěče; `id` je klíč v `AiSuggestion.moduleTags` */
export interface NarratorContributor {
  id: string
  hooks: NarratorHooks
}

/** Co přispěvatelé přidali do promptu – sekce po slotech v pořadí přispěvatelů */
export interface NarratorAdditions {
  context: string[]
  direction: string[]
  included: string[]
  tags: Record<string, unknown>
}

export const NO_ADDITIONS: NarratorAdditions = { context: [], direction: [], included: [], tags: {} }

export interface NarratorPipeline {
  /** Výjimka přispěvatele generování zastaví (hráč ji uvidí) */
  beforeGenerate(turn: NarratorTurn): Promise<NarratorAdditions>
  /** Výjimky přispěvatelů se v těchto hoocích jen zalogují – repliky už jsou uložené */
  suggestionAccepted(game: string, sceneId: string, suggestion: AiSuggestion): Promise<void>
  suggestionRejected(game: string, sceneId: string, suggestion: AiSuggestion, reason: string): Promise<void>
  sceneForgotten(game: string, sceneId: string): Promise<void>
}

/** Pipeline nad přispěvateli, které pro kampaň vrátí `contributors` (jen zapnuté, v pořadí registrace) */
export function createNarratorPipeline(contributors: (game: string) => Promise<NarratorContributor[]>, log?: Logger): NarratorPipeline {
  const swallow = async (id: string, hook: string, run: () => Promise<void> | undefined) => {
    try {
      await run()
    } catch (error) {
      log?.warn(`[moduly] ${id}.${hook} selhal: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  /** Přispěvatelé pro notifikace – když nejde ani zjistit, kdo je zapnutý (kampaň smazaná…), nikdo */
  const listFor = async (game: string, hook: string) => {
    try {
      return await contributors(game)
    } catch (error) {
      log?.warn(`[moduly] ${hook}: nepodařilo se zjistit zapnuté moduly: ${error instanceof Error ? error.message : String(error)}`)
      return []
    }
  }

  return {
    async beforeGenerate(turn) {
      const result: NarratorAdditions = { context: [], direction: [], included: [], tags: {} }
      for (const { id, hooks } of await contributors(turn.game)) {
        const contribution = await hooks.beforeGenerate?.(turn)
        if (!contribution) continue
        for (const section of contribution.sections) result[section.slot].push(section.markdown)
        if (contribution.included) result.included.push(...contribution.included)
        if (contribution.tag !== undefined) result.tags[id] = contribution.tag
      }
      return result
    },
    async suggestionAccepted(game, sceneId, suggestion) {
      for (const { id, hooks } of await listFor(game, 'onSuggestionAccepted')) {
        await swallow(id, 'onSuggestionAccepted', () => hooks.onSuggestionAccepted?.({ game, sceneId, suggestion, tag: suggestion.moduleTags[id] }))
      }
    },
    async suggestionRejected(game, sceneId, suggestion, reason) {
      for (const { id, hooks } of await listFor(game, 'onSuggestionRejected')) {
        await swallow(id, 'onSuggestionRejected', () => hooks.onSuggestionRejected?.({ game, sceneId, suggestion, reason, tag: suggestion.moduleTags[id] }))
      }
    },
    async sceneForgotten(game, sceneId) {
      for (const { id, hooks } of await listFor(game, 'onSceneForgotten')) {
        await swallow(id, 'onSceneForgotten', () => hooks.onSceneForgotten?.(game, sceneId))
      }
    },
  }
}
