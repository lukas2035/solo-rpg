import { useSyncExternalStore } from 'react'
import { INTERACTIVE_TEXT_WIDTH_DEFAULT, INTERACTIVE_TEXT_WIDTH_MAX, INTERACTIVE_TEXT_WIDTH_MIN } from '@solo-rpg/shared'

/** Nejmenší šířka obrázku vlevo v px – sloupec s textem nikdy nezabere celé okno */
const IMAGE_MIN_WIDTH = 160

/** Největší šířka sloupce s textem v daném okně (px) */
export function maxInteractiveTextWidth(viewportWidth: number): number {
  return Math.min(INTERACTIVE_TEXT_WIDTH_MAX, Math.max(INTERACTIVE_TEXT_WIDTH_MIN, Math.round(viewportWidth) - IMAGE_MIN_WIDTH))
}

/** Omezí šířku sloupce s textem (px) na povolený rozsah; s `viewportWidth` i tak, aby vlevo zůstalo místo na obrázek */
export function clampInteractiveTextWidth(width: number, viewportWidth?: number): number {
  if (!Number.isFinite(width)) return INTERACTIVE_TEXT_WIDTH_DEFAULT
  const max = viewportWidth === undefined ? INTERACTIVE_TEXT_WIDTH_MAX : maxInteractiveTextWidth(viewportWidth)
  return Math.min(max, Math.max(INTERACTIVE_TEXT_WIDTH_MIN, Math.round(width)))
}

function subscribeResize(listener: () => void): () => void {
  window.addEventListener('resize', listener)
  return () => window.removeEventListener('resize', listener)
}

/** Aktuální šířka okna prohlížeče (px), přepočítá se při změně velikosti okna */
export function useViewportWidth(): number {
  return useSyncExternalStore(subscribeResize, () => window.innerWidth)
}
