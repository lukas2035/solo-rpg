/** Serverová část kontraktu modulů (docs/ARCHITECTURE_MODULES.md §6, §7) */
import type { AiSuggestion, GameDetail, SceneMeta, StoryEntry } from '@solo-rpg/shared'
import type { FastifyBaseLogger, FastifyInstance } from 'fastify'
import type { ChatMessage, ChatResult } from './ai.js'
import type { ModuleManifest } from './index.js'
import type { GameEvent, StorageProvider } from './storage.js'

export { AiError, type ChatMessage, type ChatResult, type ChatUsage } from './ai.js'
export { ConflictError, NotFoundError, ValidationError, type AssetInput, type GameEvent, type GameEventInput, type StorageProvider } from './storage.js'
export { estimateTokens, transcriptCutoff } from './tokens.js'

/**
 * Hooky AI vypravěče (§6.3). Seznam musí odpovídat dokumentu – hlídá `scripts/check-module-boundaries.mjs`.
 */
export interface NarratorHooks {
  /**
   * Před generováním návrhu. Modul může přispět sekcemi do promptu, nebo generování zablokovat vyhozením
   * `ValidationError` („Nejdřív v režii zadej výsledek hodu.“). Null = modul se této scény neúčastní.
   */
  beforeGenerate?(turn: NarratorTurn): Promise<NarratorContribution | null>
  /** Návrh byl celý přijat (ne po částech) → např. modul zapíše, co se v příběhu odehrálo */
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
  /** Jednou při startu BE – modul si z kontextu postaví své služby */
  setup?(ctx: ModuleServerContext): void | Promise<void>
  /** Vlastní routy; `app` je zapouzdřená instance s prefixem `/api/games/:game/modules/<id>` */
  routes?(app: FastifyInstance, ctx: ModuleServerContext): void
  /** Hooky do pipeline AI vypravěče hraných scén (§6.3) */
  narrator?: NarratorHooks
  lifecycle?: {
    onEnabled?(game: string): Promise<void>
    onDisabled?(game: string): Promise<void>
    /**
     * Po uložení změněného nastavení (i u vypnutého modulu). `previous` a `next` jsou zvalidované schématem
     * nastavení (`previous` případně výchozí); chyba se jen zaloguje, nastavení zůstane uložené.
     */
    onSettingsChanged?(game: string, previous: unknown, next: unknown): Promise<void>
  }
}

export const defineServerModule = (module: ServerModule) => module

/** Co modul od hostu dostane (§6.2) */
export interface ModuleServerContext {
  moduleId: string
  log: FastifyBaseLogger
  /** Celé úložiště kampaně – čtení i zápis všeho, co umí jádro (postavy, scény, repliky, nitě, questy, …) */
  storage: StorageProvider
  /** Vlastní data modulu (§5.3) */
  data: ModuleDataStore
  /** Nastavení modulu v kampani (zvalidované, s výchozími hodnotami) */
  settings<S>(game: string): Promise<S>
  /** Je modul v kampani zapnutý? (routy to hlídá host sám; hodí se uvnitř služeb) */
  enabled(game: string): Promise<boolean>
  events: {
    /** `kind` bez prefixu – host doplní `module.<id>.` */
    append(game: string, event: { sceneId?: string; kind: string; payload: unknown }): Promise<void>
    /** `kinds` bez prefixu; vrácené události mají `kind` také bez něj */
    list(game: string, query: { kinds: string[]; sceneId?: string; limit?: number }): Promise<GameEvent[]>
  }
  ai: ModuleAi
  /** `DATA_DIR/modules/<id>/` – uživatelské soubory modulu mimo kampaň */
  dataDir: string
  newId(prefix: string): string
}

/**
 * Vlastní data modulu (§5.3). `key` musí být deklarovaný v `manifest.data`; čtení projde migracemi a Zod schématem
 * ze specifikace – data, která neprojdou, se berou jako neexistující (a zalogují se).
 */
export interface ModuleDataStore {
  get<T>(game: string, key: string, entityId?: string): Promise<T | null>
  set<T>(game: string, key: string, value: T, entityId?: string): Promise<void>
  delete(game: string, key: string, entityId?: string): Promise<void>
  /** Položky kolekce (`key` = název kolekce) */
  list<T>(game: string, collection: string, entityId?: string): Promise<{ id: string; data: T }[]>
  /** Hodnota klíče u všech entit, které ji mají (D&D: listy všech postav) */
  byEntity<T>(game: string, key: string): Promise<Record<string, T>>
}

export interface ModuleAiOptions {
  maxTokens?: number
  temperature?: number
  /** Název scény do historie AI požadavků */
  scene?: string
}

/** AI pro moduly (§7); `usage` = klíč použití z `manifest.aiUsages` */
export interface ModuleAi {
  /** Zavolá AI přiřazenou použití `usage` modulu; chybí‑li klíč providera → AiError 503 se stejnou hláškou jako jádro */
  chat(game: string, usage: string, messages: ChatMessage[], options?: ModuleAiOptions): Promise<string>
  /** Varianta s převodem odpovědi – když `process` vyhodí, odpověď se uloží do historie jako nepoužitelná (jako `chatCompletionWith`) */
  chatWith<T>(game: string, usage: string, messages: ChatMessage[], process: (result: ChatResult) => T | Promise<T>, options?: ModuleAiOptions): Promise<T>
}
