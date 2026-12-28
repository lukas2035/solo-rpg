/**
 * @solo-rpg/module-sdk – kontrakt mezi jádrem aplikace a moduly (docs/ARCHITECTURE_MODULES.md).
 * Izomorfní část: čte ji server i klient, nesmí importovat React ani Node API.
 */
import type { AiUsage, EntityKind, SceneMode } from '@solo-rpg/shared'
import type { z } from 'zod'

export { GameModulesStateSchema, ModuleStateSchema, ModuleStateUpdateSchema, type GameModulesState, type ModuleState, type ModuleStateUpdate } from '@solo-rpg/shared'
export {
  ContextSectionSchema,
  ContextSourceSchema,
  GenerationRunSchema,
  GenerationRunSummarySchema,
  GenerationTraceSchema,
  SceneMemoryItemSchema,
  type ContextSection,
  type ContextSource,
  type GenerationRun,
  type GenerationRunSummary,
  type GenerationTrace,
  type SceneMemoryItem,
} from '@solo-rpg/shared'
export { graphNeighborhood, playerCharacterTest, type GraphNeighborhood, type GraphNeighborhoodEntry, type GraphNeighborhoodOptions } from './graph.js'

/** Popis modulu (§4.1) */
export interface ModuleManifest<Settings = unknown> {
  /** kebab-case; klíč v DB – nikdy se nemění */
  id: string
  /** Zobrazovaný název a popis (česky) – do dialogu „Moduly“ */
  name: string
  description: string
  icon: string
  /** Štítek „experimentální“ v UI */
  experimental?: boolean
  /** Moduly, které musí být zapnuté spolu s tímto (host je při zapnutí zapne také, při vypnutí závislého varuje) */
  requires?: string[]
  /** Nastavení modulu per kampaň; `defaults` se použije, dokud hráč nic nezmění, i když uložená data neprojdou schématem */
  settings?: { schema: z.ZodType<Settings>; defaults: Settings }
  /** Data, která modul ukládá (§5) – klíč → specifikace */
  data?: Record<string, ModuleDataSpec>
  /** Použití AI, která modul potřebuje (§7) */
  aiUsages?: ModuleAiUsage[]
  /** Generátory, které modul nabízí (docs/ARCHITECTURE_AI_GENERATION.md §4) */
  generators?: GeneratorSpec[]
  /** Modul umí sestavovat kontext pro generátory (docs/ARCHITECTURE_AI_GENERATION.md §5); serverová část pak musí mít `contextBuilder` */
  contextBuilder?: { label: string; hint: string }
}

/** Generátor modulu (docs/ARCHITECTURE_AI_GENERATION.md §3.1) */
export interface GeneratorSpec {
  /** Klíč v rámci modulu (kebab-case), nikdy se nemění – je v záznamech běhů */
  id: string
  label: string
  icon: string
  /** Jedna věta do nabídky generátorů */
  hint: string
  /** Ve kterých režimech scény se nabízí */
  sceneModes: SceneMode[]
  /** Klíč z `aiUsages` – která AI se použije, když běh neurčí jinou */
  aiUsage: string
  /** Klíč z `aiUsages` pro scény označené 🔞 (`SceneMeta.adult`); chybí = i ty použijí `aiUsage` */
  aiUsageAdult?: string
}

export interface ModuleDataSpec<T = unknown> {
  /**
   * `campaign` = jedna hodnota (nebo kolekce) pro kampaň; `entity` = hodnota přilepená k entitě; `app` = společná pro
   * celou aplikaci – vidí ji všechny kampaně se zapnutým modulem a nesmaže ji smazání kampaně ani „Smazat data modulu“
   */
  scope: 'campaign' | 'entity' | 'app'
  /** U `entity`: ke kterým druhům entit smí být (`character`, `scene`, …); chybí = ke všem */
  entityKinds?: EntityKind[]
  /** Kolekce položek pod klíči `<klíč>/<idPoložky>` (místnosti dungeonu, encountery…) místo jedné hodnoty */
  collection?: boolean
  schema: z.ZodType<T>
  /** Verze tvaru + migrace v → v+1, stejný princip jako `solo-rpg-be/src/storage/kinds.ts` */
  version: number
  migrations?: Record<number, (old: unknown) => unknown>
  /** Smí hodnotu zapisovat FE přes obecné REST API (§5.3)? Výchozí false = zapisuje jen serverová část modulu */
  clientWritable?: boolean
}

interface ModuleAiUsageBase {
  /** Klíč v rámci modulu (`rooms`, `context-scenes`) */
  key: string
  label: string
  hint: string
}

/**
 * Použití AI modulu. Textové (výchozí) volá `ctx.ai.chat`, hlasové (`kind: 'speech'`) převádí text na řeč přes
 * `ctx.ai.speech`. Přiřadit mu jde jen AI stejného druhu; přiřazení jiného druhu se bere jako nepřiřazené.
 */
export type ModuleAiUsage =
  | (ModuleAiUsageBase & {
      kind?: 'text'
      /** Dokud hráč nepřiřadí jinou, použije se AI přiřazená tomuto použití jádra */
      fallback: AiUsage
    })
  | (ModuleAiUsageBase & {
      /** Dokud hráč nepřiřadí jinou, použije se první hlasová AI kampaně */
      kind: 'speech'
    })

/** Druh použití AI modulu */
export const moduleAiUsageKind = (usage: ModuleAiUsage): 'text' | 'speech' => usage.kind ?? 'text'

/** Identifikátor použití AI modulu v `GameAiConfig.moduleUsage`: `<moduleId>:<key>` */
export const moduleAiUsageId = (moduleId: string, key: string): string => `${moduleId}:${key}`

/** Účel požadavku na AI modulu v historii AI požadavků: `module:<moduleId>:<key>` */
export const moduleAiPurpose = (moduleId: string, key: string): `module:${string}` => `module:${moduleAiUsageId(moduleId, key)}`

export const defineManifest = <Settings = unknown>(manifest: ModuleManifest<Settings>): ModuleManifest<Settings> => manifest
