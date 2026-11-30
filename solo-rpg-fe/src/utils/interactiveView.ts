export const INTERACTIVE_TEXT_WIDTH_DEFAULT = 20
const TEXT_WIDTH_MIN = 15
const TEXT_WIDTH_MAX = 70

/** Omezí šířku sloupce s textem na povolený rozsah (i pro hodnotu načtenou z localStorage) */
export function clampInteractiveTextWidth(width: number): number {
  return Number.isFinite(width) ? Math.min(TEXT_WIDTH_MAX, Math.max(TEXT_WIDTH_MIN, width)) : INTERACTIVE_TEXT_WIDTH_DEFAULT
}
