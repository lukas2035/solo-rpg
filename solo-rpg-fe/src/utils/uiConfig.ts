import { useSyncExternalStore } from 'react'
import type { UiConfig } from '@solo-rpg/shared'
import { getUiConfig } from './api'

/** Nastavení vzhledu z `solo-rpg-be/.env`; dokud se nenačte (nebo když BE neodpoví), platí výchozí hodnoty */
const DEFAULT_UI_CONFIG: UiConfig = { showZoomPercent: false }

let current: UiConfig = DEFAULT_UI_CONFIG
let requested = false
const listeners = new Set<() => void>()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  // Načíst jednou za běh aplikace, až když to někdo potřebuje
  if (!requested) {
    requested = true
    getUiConfig()
      .then(loaded => {
        current = loaded
        for (const notify of listeners) notify()
      })
      .catch(() => { /* zůstávají výchozí hodnoty */ })
  }
  return () => { listeners.delete(listener) }
}

/** Nastavení vzhledu z `.env` (sdílené všemi komponentami, načítá se jednou) */
export function useUiConfig(): UiConfig {
  return useSyncExternalStore(subscribe, () => current)
}
