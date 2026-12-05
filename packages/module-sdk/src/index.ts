/**
 * @solo-rpg/module-sdk – kontrakt mezi jádrem aplikace a moduly (docs/ARCHITECTURE_MODULES.md).
 * Izomorfní část: čte ji server i klient, nesmí importovat React ani Node API.
 */
import type { AiUsage, EntityKind } from '@solo-rpg/shared'
import type { z } from 'zod'

export { GameModulesStateSchema, ModuleStateSchema, ModuleStateUpdateSchema, type GameModulesState, type ModuleState, type ModuleStateUpdate } from '@solo-rpg/shared'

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
}

export interface ModuleDataSpec<T = unknown> {
  /** `campaign` = jedna hodnota (nebo kolekce) pro kampaň; `entity` = hodnota přilepená k entitě */
  scope: 'campaign' | 'entity'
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

export interface ModuleAiUsage {
  /** Klíč v rámci modulu (`rooms`, `context-scenes`) */
  key: string
  label: string
  hint: string
  /** Dokud hráč nepřiřadí jinou, použije se AI přiřazená tomuto použití jádra */
  fallback: AiUsage
}

/** Identifikátor použití AI modulu v `GameAiConfig.moduleUsage`: `<moduleId>:<key>` */
export const moduleAiUsageId = (moduleId: string, key: string): string => `${moduleId}:${key}`

/** Účel požadavku na AI modulu v historii AI požadavků: `module:<moduleId>:<key>` */
export const moduleAiPurpose = (moduleId: string, key: string): `module:${string}` => `module:${moduleAiUsageId(moduleId, key)}`

export const defineManifest = <Settings = unknown>(manifest: ModuleManifest<Settings>): ModuleManifest<Settings> => manifest
