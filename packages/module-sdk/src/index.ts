/**
 * @solo-rpg/module-sdk – kontrakt mezi jádrem aplikace a moduly (docs/ARCHITECTURE_MODULES.md).
 * Izomorfní část: čte ji server i klient, nesmí importovat React ani Node API.
 */

/** Popis modulu (§4.1) */
export interface ModuleManifest {
  /** kebab-case; klíč v DB – nikdy se nemění */
  id: string
  /** Zobrazovaný název a popis (česky) – do dialogu „Moduly“ */
  name: string
  description: string
  icon: string
  /** Štítek „experimentální“ v UI */
  experimental?: boolean
}

export const defineManifest = <M extends ModuleManifest>(manifest: M) => manifest
