import type { TableRow } from './schemas.js'
import { COMMON_DICE, dieSize } from './tables.js'

export interface ParsedTable {
  /** Název poznaný z textu; null = žádný */
  name: string | null
  rows: TableRow[]
  /** Upozornění pro hráče – import neblokují */
  warnings: string[]
  /** Seznam bez čísel: bere se první řádek jako název? null = není co přepínat (název je jasný z tvaru) */
  firstRowIsName: boolean | null
}

export interface ParseOptions {
  /** Obsah CSV souboru (buňky v uvozovkách, oddělovač `,` nebo `;`) */
  csv?: boolean
  /** Rozhodnutí hráče u seznamu bez čísel; bez něj se odhadne podle počtu řádků */
  firstRowIsName?: boolean
}

/** Číslo nebo rozsah na začátku řádku: `1⇥text`, `1. text`, `1) text`, `1–3 text`, `1 - text`; `00` = 100 */
const NUMBERED = /^(\d{1,4})(?:\s*[–—-]\s*(\d{1,4}))?(?:\s*[.):;|]\s*|\s+[–—-]\s+|\s+)(\S.*)$/
/** Hlavička s kostkou: `D20⇥Název`, `k100`, `1d6 | Název` */
const DIE_HEADER = /^1?[dk](\d{1,4}|%)(?:[\s:;|.–—-]+(.*))?$/i
const HEADING = /^#{1,6}\s+(.+)$/
/** Obecné nadpisy sloupců, které nejsou názvem tabulky */
const GENERIC = /^(#|č\.?|číslo|hod|roll|možnosti?|varianty?|výsledek|text|popis|název|name|result|option|description|položka)$/i

const unformat = (text: string): string => text.replace(/\*\*(.+?)\*\*/g, '$1').replace(/__(.+?)__/g, '$1').trim()
const cleanName = (text: string): string => unformat(text).replace(/^[🎲📚]\s*/u, '').replace(/\s+/g, ' ').trim()
const faceOf = (digits: string): number => (/^0+$/.test(digits) ? 100 : Number(digits))

interface Line {
  /** Buňky spojené tabulátorem */
  text: string
  /** Řádek před oddělovačem `|---|` markdown tabulky = nadpisy sloupců */
  header: boolean
  /** Před řádkem byl prázdný řádek */
  afterGap: boolean
}

/** Buňky řádku `| a | b |`; `\|` je svislítko v textu */
const markdownCells = (line: string): string[] =>
  line.replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/).map(cell => cell.replace(/\\\|/g, '|').replace(/<br\s*\/?>/gi, ' ').trim())

/** Jednoduché CSV: uvozovky, zdvojené uvozovky, konce řádků v buňce; oddělovač podle prvního řádku */
export function parseCsv(text: string): string[][] {
  const firstLine = text.slice(0, text.search(/\r?\n|$/)).replace(/"[^"]*"/g, '')
  const semicolons = firstLine.split(';').length
  const separator = semicolons > 1 && semicolons >= firstLine.split(',').length ? ';' : ','
  const records: string[][] = []
  let record: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (quoted) {
      if (char !== '"') cell += char
      else if (text[i + 1] === '"') { cell += '"'; i++ }
      else quoted = false
    } else if (char === '"' && !cell.trim()) { quoted = true; cell = '' }
    else if (char === separator) { record.push(cell); cell = '' }
    else if (char === '\n') { record.push(cell); records.push(record); record = []; cell = '' }
    else if (char !== '\r') cell += char
  }
  if (cell || record.length) records.push([...record, cell])
  return records.map(cells => cells.map(c => c.replace(/\s+/g, ' ').trim())).filter(cells => cells.some(Boolean))
}

/** První buňka zvlášť (bývá číslo), zbytek spojený pomlčkou */
const joinCells = (cells: readonly string[]): string => {
  const [first = '', ...rest] = cells
  const others = rest.filter(Boolean).join(' – ')
  return first && others ? `${first}\t${others}` : first || others
}

function readLines(text: string, csv: boolean): Line[] {
  if (csv) {
    // Nadpisy sloupců poznáme jen u více sloupců; u jednoho rozhodne odhad názvu jako u prostého seznamu
    return parseCsv(text).map((cells, i) => ({ text: joinCells(cells), header: i === 0 && cells.filter(Boolean).length > 1 && !/^\d/.test(cells[0]), afterGap: false }))
  }
  const lines: Line[] = []
  let gap = false
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) { gap = true; continue }
    if (/^```/.test(line)) continue
    if (/^\|?[\s:|-]*-{2,}[\s:|-]*$/.test(line)) {
      if (line.includes('|') && lines.length) lines[lines.length - 1].header = true
      continue
    }
    lines.push({ text: line.startsWith('|') ? joinCells(markdownCells(line)) : line, header: false, afterGap: gap && lines.length > 0 })
    gap = false
  }
  return lines
}

/** Rozpozná jednu tabulku ve vloženém textu (tvary viz docs/TASK_MODULE_TABLE_LIBRARY.md §5) */
export function parseTableText(source: string, options: ParseOptions = {}): ParsedTable {
  const lines = readLines(source.replace(/^\uFEFF/, ''), options.csv === true)
  let heading: string | null = null
  let headerName: string | null = null
  let expected: number | null = null

  // Úvodní řádky, které nejsou variantami: nadpis `# …`, hlavička s kostkou, nadpisy sloupců
  while (lines.length) {
    const { text, header } = lines[0]
    const title = HEADING.exec(text)
    const plain = unformat(text)
    const die = DIE_HEADER.exec(plain)
    if (title) heading ??= cleanName(title[1])
    else if (die && lines.length > 1) {
      expected = die[1] === '%' ? 100 : Number(die[1])
      const name = cleanName(die[2] ?? '')
      if (name && !GENERIC.test(name)) headerName = name
    } else if (header) {
      const name = cleanName(plain.split('\t').at(-1) ?? '')
      if (name && !GENERIC.test(name)) headerName = name
    } else break
    lines.shift()
  }

  const numberedCount = lines.filter(line => NUMBERED.test(unformat(line.text))).length
  const parsed = numberedCount * 2 > lines.length
    ? parseNumbered(lines, heading ?? headerName)
    : parsePlain(lines, heading ?? headerName, options, expected)

  const size = dieSize(parsed.rows)
  if (expected !== null && size !== expected) parsed.warnings.unshift(`Hlavička říká k${expected}, ale čísel je ${size}.`)
  else if (expected === null && parsed.rows.length && !COMMON_DICE.includes(size)) parsed.warnings.unshift(`Vychází k${size}, což není běžná kostka. Házet na ní v aplikaci jde.`)
  const repeated = duplicates(parsed.rows)
  if (repeated.length) parsed.warnings.push(`Opakují se řádky: ${repeated.slice(0, 5).map(t => `„${t}“`).join(', ')}${repeated.length > 5 ? ' a další' : ''}.`)
  return parsed
}

function parseNumbered(lines: readonly Line[], knownName: string | null): ParsedTable {
  let name = knownName
  const rows: TableRow[] = []
  const warnings: string[] = []
  const unnumbered: string[] = []
  let gaps = false
  let last = 0
  for (const line of lines) {
    const text = unformat(line.text)
    const match = NUMBERED.exec(text)
    if (!match) {
      // Text před prvním číslem je název, ne varianta
      if (!rows.length) name ??= cleanName(text.replace(/\t/g, ' '))
      else { rows.push({ text, span: 1 }); unnumbered.push(text); last++ }
      continue
    }
    const from = faceOf(match[1])
    const to = match[2] === undefined ? from : faceOf(match[2])
    if (from !== last + 1 || to < from) gaps = true
    rows.push({ text: match[3].replace(/\t/g, ' – ').trim(), span: Math.max(1, to - from + 1) })
    last = Math.max(from, to)
  }
  if (gaps) warnings.push('Čísla nejdou po sobě (chybí, nebo se překrývají). Řádky se přečíslují podle pořadí.')
  if (unnumbered.length) warnings.push(`Řádky bez čísla: ${unnumbered.slice(0, 3).map(t => `„${t}“`).join(', ')}${unnumbered.length > 3 ? ' a další' : ''}.`)
  return { name, rows, warnings, firstRowIsName: null }
}

function parsePlain(lines: readonly Line[], knownName: string | null, options: ParseOptions, expected: number | null): ParsedTable {
  const texts = lines.map(line => unformat(line.text.replace(/^(?:[-*+•]\s+)/, '')).replace(/\t/g, ' – ')).filter(Boolean)
  if (knownName !== null || texts.length < 2) {
    return { name: knownName, rows: texts.map(text => ({ text, span: 1 })), warnings: [], firstRowIsName: null }
  }
  const fits = (count: number) => (expected === null ? COMMON_DICE.includes(count) : count === expected)
  /** Jediná mezera v textu hned za prvním řádkem = nadpis */
  const separated = lines[1]?.afterGap === true && lines.slice(2).every(line => !line.afterGap)
  const guess = separated || (fits(texts.length - 1) && !fits(texts.length))
  const firstRowIsName = options.firstRowIsName ?? guess
  const rows = (firstRowIsName ? texts.slice(1) : texts).map(text => ({ text, span: 1 }))
  return { name: firstRowIsName ? cleanName(texts[0]) : null, rows, warnings: [], firstRowIsName }
}

function duplicates(rows: readonly TableRow[]): string[] {
  const seen = new Set<string>()
  const repeated = new Map<string, string>()
  for (const { text } of rows) {
    const key = text.toLocaleLowerCase('cs')
    if (seen.has(key)) repeated.set(key, text)
    seen.add(key)
  }
  return [...repeated.values()]
}
