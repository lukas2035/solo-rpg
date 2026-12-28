import type { TableRow } from './schemas.js'

/** Běžné kostky – podle nich se pozná název v seznamu bez čísel a hlídá se počet řádků */
export const COMMON_DICE: readonly number[] = [4, 6, 8, 10, 12, 20, 30, 100]

/** Kostka tabulky = součet čísel, která řádky zabírají */
export const dieSize = (rows: readonly { span: number }[]): number => rows.reduce((sum, row) => sum + row.span, 0)

/** Rozsahy čísel jednotlivých řádků (od–do včetně) */
export function rowRanges(rows: readonly { span: number }[]): { from: number; to: number }[] {
  let next = 1
  return rows.map(({ span }) => {
    const from = next
    next += span
    return { from, to: next - 1 }
  })
}

export const rangeLabel = ({ from, to }: { from: number; to: number }): string => (from === to ? String(from) : `${from}–${to}`)

/** Řádek, na který padlo číslo; mimo rozsah kostky null */
export function rowAt(rows: readonly TableRow[], roll: number): TableRow | null {
  if (!Number.isInteger(roll) || roll < 1) return null
  const index = rowRanges(rows).findIndex(range => roll <= range.to)
  return index < 0 ? null : rows[index]
}

/** Hod 1–`size` rovnoměrně (odmítnutí zbytku, aby nízká čísla nepadala častěji) */
export function rollDie(size: number, random: () => number = randomUint32): number {
  const limit = Math.floor(0x1_0000_0000 / size) * size
  for (;;) {
    const value = random()
    if (value < limit) return (value % size) + 1
  }
}

const randomUint32 = (): number => globalThis.crypto.getRandomValues(new Uint32Array(1))[0]

/** Nabízí se v kampani? Bez zvolených štítků vše; tabulka bez štítku je univerzální */
export const matchesTags = (item: { tags: readonly string[] }, chosen: readonly string[]): boolean =>
  !chosen.length || !item.tags.length || item.tags.some(tag => chosen.some(c => sameText(c, tag)))

export const sameText = (a: string, b: string): boolean => a.trim().toLocaleLowerCase('cs') === b.trim().toLocaleLowerCase('cs')

/** „Fantasy, D&D“ → štítky bez prázdných a opakovaných */
export function parseTags(text: string): string[] {
  const tags: string[] = []
  for (const part of text.split(',')) {
    const tag = part.trim().replace(/\s+/g, ' ')
    if (tag && !tags.some(t => sameText(t, tag))) tags.push(tag)
  }
  return tags
}

/** Všechny použité štítky podle abecedy */
export function allTags(items: readonly { tags: readonly string[] }[]): string[] {
  return parseTags(items.flatMap(item => item.tags).join(',')).sort((a, b) => a.localeCompare(b, 'cs'))
}

/** Vybrané výsledky hodů jako odrážky pro zadání scény, vložení do scény i schránku */
export const resultsMarkdown = (results: readonly { label: string; text: string }[]): string =>
  results
    .filter(result => result.text.trim())
    .map(result => `- **${result.label.trim()}:** ${result.text.trim().replace(/\s+/g, ' ')}`)
    .join('\n')

/** Připíše text na konec zadání scény za prázdný řádek */
export const appendBrief = (brief: string, text: string): string => (brief.trim() ? `${brief.trimEnd()}\n\n${text.trim()}` : text.trim())

/** Odebere připsaný text ze zadání scény (poslední výskyt, okolní úpravy hráče zůstanou); null = už v něm není */
export function removeBrief(brief: string, text: string): string | null {
  const at = brief.lastIndexOf(text.trim())
  if (at < 0) return null
  const before = brief.slice(0, at).trimEnd()
  const after = brief.slice(at + text.trim().length).trimStart()
  return before && after ? `${before}\n\n${after}` : before || after
}
