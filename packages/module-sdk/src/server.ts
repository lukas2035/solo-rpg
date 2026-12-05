/** Serverová část kontraktu modulů (docs/ARCHITECTURE_MODULES.md §6, §7) */
import type { AiSuggestion, GameDetail, SceneMeta, StoryEntry } from '@solo-rpg/shared'
import type { ModuleManifest } from './index.js'

/**
 * Hooky AI vypravěče (§6.3). Seznam musí odpovídat dokumentu – hlídá `scripts/check-module-boundaries.mjs`.
 */
export interface NarratorHooks {
  /**
   * Před generováním návrhu. Modul může přispět sekcemi do promptu, nebo generování zablokovat vyhozením
   * `ValidationError` („Nejdřív v režii zadej výsledek hodu.“). Null = modul se této scény neúčastní.
   */
  beforeGenerate?(turn: NarratorTurn): Promise<NarratorContribution | null>
  /** Návrh byl celý přijat (ne po částech) → např. brief se stane beatem */
  onSuggestionAccepted?(event: { game: string; sceneId: string; suggestion: AiSuggestion; tag: unknown }): Promise<void>
  onSuggestionRejected?(event: { game: string; sceneId: string; suggestion: AiSuggestion; reason: string; tag: unknown }): Promise<void>
  /** Stav scény se zahazuje (smazání scény) */
  onSceneForgotten?(game: string, sceneId: string): Promise<void>
}

export interface NarratorTurn {
  game: string
  detail: GameDetail
  scene: SceneMeta
  entries: StoryEntry[]
  userPrompt: string
  rejectedReasons: string[]
  /** Rozpočty z konfigurace (`config.ai.contextTokens`, …) */
  budget: { contextTokens: number; transcriptTokens: number }
}

export interface NarratorContribution {
  sections: { slot: NarratorPromptSlot; markdown: string }[]
  /** Čitelný seznam toho, co modul do promptu vložil (jde do `AiSuggestion.contextIncluded` a do logu) */
  included?: string[]
  /** Libovolná data modulu připnutá k návrhu; vrátí se v `onSuggestionAccepted/Rejected` a FE je vidí v návrhu */
  tag?: unknown
}

/**
 * Místo v uživatelské zprávě promptu (pořadí viz `solo-rpg-be/src/ai/scenePrompt.ts`):
 * - `context`   – za popisem scény, před přepisem (dnešní „3b kontext kampaně“)
 * - `direction` – za důvody odmítnutí, před jednorázovým pokynem hráče (dnešní sekce „Režie“)
 */
export type NarratorPromptSlot = 'context' | 'direction'

export interface ServerModule {
  manifest: ModuleManifest
}

export const defineServerModule = (module: ServerModule) => module
