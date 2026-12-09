import type { ModuleManifest } from '@solo-rpg/module-sdk'
import type { ClientModule, EntryPicker, ModulePanel, ProseBlockPicker, SlotId } from '@solo-rpg/module-sdk/client'
import type { GameModulesState } from '@solo-rpg/shared'
import { createContext, useContext } from 'react'

/** Místo ve stránce, kam host vykreslí komponentu modulu ve slotu (portálem) */
export interface SlotEntry {
  key: string
  name: SlotId
  moduleId: string
  props: Record<string, unknown>
  element: HTMLElement
}

/** Registr vložených `<ModuleSlot>`; `ModuleRoot` každého modulu si z něj bere svá místa */
export class SlotStore {
  private entries = new Map<string, SlotEntry>()
  private snapshot: SlotEntry[] = []
  private readonly listeners = new Set<() => void>()

  set(entry: SlotEntry): void {
    const prev = this.entries.get(entry.key)
    if (prev && prev.element === entry.element && prev.name === entry.name && prev.moduleId === entry.moduleId && shallowEqual(prev.props, entry.props)) return
    this.entries.set(entry.key, entry)
    this.changed()
  }

  delete(key: string): void {
    if (this.entries.delete(key)) this.changed()
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  getSnapshot = () => this.snapshot

  private changed() {
    this.snapshot = [...this.entries.values()]
    for (const listener of this.listeners) listener()
  }
}

function shallowEqual(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every(key => Object.is(a[key], b[key]))
}

/** Panel zapnutého modulu; `key` = `<id modulu>:<id panelu>` */
export interface PanelRef {
  key: string
  moduleId: string
  panel: ModulePanel
}

export const panelKey = (moduleId: string, panelId: string) => `${moduleId}:${panelId}`

/**
 * Stálé DOM prvky panelů: obsah panelu se do nich vykresluje portálem a okna si prvek jen „půjčí“ (přesunou do sebe),
 * takže odtržení / vrácení panelu nepřipojuje komponentu znovu a neztratí rozpracovaný stav.
 */
export class PanelElements {
  private readonly elements = new Map<string, HTMLDivElement>()

  get(key: string): HTMLDivElement {
    let element = this.elements.get(key)
    if (!element) {
      element = document.createElement('div')
      element.className = 'h-full min-h-0 overflow-auto'
      this.elements.set(key, element)
    }
    return element
  }
}

/** Interní stav hostu pro komponenty jádra (sloty, tlačítka v pásu kampaně, dialog AI) */
export interface ModuleHostInternal {
  gameName: string
  modules: GameModulesState
  enabled: ClientModule[]
  enabledManifests: ModuleManifest[]
  slots: SlotStore
  panels: PanelRef[]
  panelsOpen: boolean
  togglePanels(): void
  modulesModalOpen: boolean
  openModulesModal(): void
  /** Otevře dialog generátoru modulu pro aktuální scénu (spouštěč ✨) */
  openGenerator(moduleId: string, generatorId: string): void
  /** Otevře seznam běhů generování aktuální scény */
  openGenerationRuns(): void
  /** Zvyšuje se po zavření dialogu generátoru – podnět k novému načtení skryté paměti scény */
  generationVersion: number
  /** Zapnutý režim výběru replik některého modulu (`useEntryPicker`); null = běžné chování scény */
  entryPicker: EntryPicker | null
  /** Repliky zvýrazněné moduly (`useEntryHighlight`); `focus` = naposledy zvýrazněná */
  entryHighlight: EntryHighlight
  /** Bloky prózy aktuální scény: žádost modulů o id, výběr a zvýraznění */
  proseBlocks: ProseBlocksHost
}

/** Zvýrazněné repliky nebo bloky prózy; `focus` = naposledy zvýrazněná (na ni se scéna posune) */
export interface EntryHighlight {
  ids: ReadonlySet<string>
  focus: string | null
}
const NO_HIGHLIGHT: EntryHighlight = { ids: new Set(), focus: null }

export interface ProseBlocksHost {
  /** Aspoň jeden modul chce id textových bloků (`useProseBlockIds`) */
  ids: boolean
  /** Režim výběru bloků (`useProseBlockPicker`); null = běžné psaní */
  picker: ProseBlockPicker | null
  /** Bloky zvýrazněné moduly (`useProseBlockHighlight`) */
  highlight: EntryHighlight
}
const NO_PROSE_BLOCKS: ProseBlocksHost = { ids: false, picker: null, highlight: NO_HIGHLIGHT }

/** Bloky prózy z modulů (mimo editor kampaně nic) */
export function useProseBlocksInternal(): ProseBlocksHost {
  return useContext(ModuleHostInternalContext)?.proseBlocks ?? NO_PROSE_BLOCKS
}

/** Režim výběru replik modulu (null = žádný / mimo editor kampaně) */
export function useEntryPickerInternal(): EntryPicker | null {
  return useContext(ModuleHostInternalContext)?.entryPicker ?? null
}

/** Zvýrazněné repliky modulů (mimo editor kampaně žádné) */
export function useEntryHighlightInternal(): EntryHighlight {
  return useContext(ModuleHostInternalContext)?.entryHighlight ?? NO_HIGHLIGHT
}

/** Otevřený dialog generátoru */
export interface OpenGenerator {
  moduleId: string
  generatorId: string
  sceneId: string
}

export const ModuleHostInternalContext = createContext<ModuleHostInternal | null>(null)

export const useModuleHostInternal = () => useContext(ModuleHostInternalContext)

/** Zapnuté moduly kampaně (bez hostu – např. mimo editor kampaně – prázdné) */
export function useEnabledModuleManifests(): ModuleManifest[] {
  return useContext(ModuleHostInternalContext)?.enabledManifests ?? EMPTY
}
const EMPTY: ModuleManifest[] = []
