import type { FloatingBox } from '@solo-rpg/module-sdk/ui'

/** Rozložení oken panelů modulů kampaně (docs/ARCHITECTURE_MODULES.md §8.4) – pamatuje se v localStorage */
export interface PanelLayout {
  /** Okno modulů je otevřené */
  open: boolean
  /** Aktivní záložka (klíč panelu) */
  active: string | null
  /** Odtržené panely (klíče) */
  detached: string[]
  /** Poloha a velikost oken: `MAIN_WINDOW` = okno modulů, jinak klíč odtrženého panelu */
  boxes: Record<string, FloatingBox>
}

export const MAIN_WINDOW = '__main__'

export const EMPTY_LAYOUT: PanelLayout = { open: false, active: null, detached: [], boxes: {} }

const storageKey = (game: string) => `solo-rpg:module-panels:${game}`

const isBox = (value: unknown): value is FloatingBox =>
  !!value && typeof value === 'object' && (['x', 'y', 'width', 'height'] as const).every(k => Number.isFinite((value as Record<string, unknown>)[k]))

export function loadPanelLayout(game: string): PanelLayout {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(storageKey(game)) ?? 'null')
    if (!raw || typeof raw !== 'object') return EMPTY_LAYOUT
    const value = raw as Record<string, unknown>
    const boxes = value.boxes && typeof value.boxes === 'object' ? (value.boxes as Record<string, unknown>) : {}
    return {
      open: value.open === true,
      active: typeof value.active === 'string' ? value.active : null,
      detached: Array.isArray(value.detached) ? value.detached.filter((k): k is string => typeof k === 'string') : [],
      boxes: Object.fromEntries(Object.entries(boxes).filter((entry): entry is [string, FloatingBox] => isBox(entry[1]))),
    }
  } catch {
    return EMPTY_LAYOUT
  }
}

export function savePanelLayout(game: string, layout: PanelLayout): void {
  try {
    localStorage.setItem(storageKey(game), JSON.stringify(layout))
  } catch {
    // plné nebo zakázané úložiště – rozložení se jen nezapamatuje
  }
}

/** Výchozí okno modulů: vlevo od scény, zrcadlově k oknu poznámek vpravo */
export function mainWindowDefaultBox(): FloatingBox {
  const width = Math.min(560, Math.max(360, Math.round(window.innerWidth * 0.28)))
  const height = Math.max(320, window.innerHeight - 200)
  return { x: 24, y: 150, width, height }
}

/** Výchozí odtržené okno (když ho panel neurčí): kousek vedle okna modulů */
export function detachedDefaultBox(index: number): FloatingBox {
  const main = mainWindowDefaultBox()
  const offset = 40 * (index + 1)
  return { x: main.x + offset, y: main.y + offset, width: main.width, height: Math.max(240, main.height - offset) }
}
