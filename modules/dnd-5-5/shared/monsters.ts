/** Načítání souborů s nestvůrami (docs/TASK_MODULE_DND.md §5) – čisté funkce; čtení disku dělá server */
import type { Monster, MonsterProblem } from './schemas.js'
import { isChallengeRating, xpForCr } from './rules.js'
import type { ChallengeRating } from './tables.js'

export const MAX_TAG_LENGTH = 6

export interface MonsterFileInput {
  /** Název souboru včetně přípony (`Monster Manual.json`) */
  fileName: string
  /** Obsah po `JSON.parse` */
  content: unknown
}

export interface MonsterCatalog {
  monsters: Monster[]
  problems: MonsterProblem[]
}

export const monsterKey = (source: string, name: string): string => `${source}/${name}`

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined

const finiteNumber = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined

const FRACTION_CR: Record<number, ChallengeRating> = { 0.125: '1/8', 0.25: '1/4', 0.5: '1/2' }

/** CR jako řetězec z knihy; číslo (1, 0.25) se toleruje */
function parseCr(value: unknown): ChallengeRating | undefined {
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return isChallengeRating(trimmed) ? trimmed : undefined
  }
  if (typeof value === 'number') {
    const asText = FRACTION_CR[value] ?? String(value)
    return isChallengeRating(asText) ? asText : undefined
  }
  return undefined
}

/** Značka zdroje: 1–6 znaků, velkými písmeny; neplatná → undefined */
function parseTag(value: unknown): string | undefined {
  const tag = text(value)
  return tag && tag.length <= MAX_TAG_LENGTH ? tag.toUpperCase() : undefined
}

const fileSourceName = (fileName: string): string => fileName.replace(/\.json$/i, '')

/** Jeden soubor → nestvůry a problémy; vadná položka se přeskočí, zbytek se načte */
export function parseMonsterFile({ fileName, content }: MonsterFileInput): MonsterCatalog {
  const monsters: Monster[] = []
  const problems: MonsterProblem[] = []
  const problem = (item: number | null, message: string) => problems.push({ file: fileName, item, message })

  if (!isRecord(content) || !Array.isArray(content.monsters)) {
    problem(null, 'Soubor musí být objekt s polem "monsters".')
    return { monsters, problems }
  }
  if (content.source !== undefined && !text(content.source)) {
    problem(null, '"source" musí být neprázdný text – použije se název souboru.')
  }
  if (content.tag !== undefined && !parseTag(content.tag)) {
    problem(null, `"tag" musí mít 1–${MAX_TAG_LENGTH} znaků – zobrazí se plný název zdroje.`)
  }
  const fileSource = text(content.source) ?? fileSourceName(fileName)
  const fileTag = parseTag(content.tag) ?? null

  content.monsters.forEach((raw: unknown, index) => {
    const item = index + 1
    if (!isRecord(raw)) return problem(item, 'Položka není objekt.')
    const name = text(raw.name)
    if (!name) return problem(item, 'Chybí "name".')
    const cr = parseCr(raw.cr)
    if (!cr) return problem(item, `${name}: neplatné "cr" (očekává se "0", "1/8", "1/4", "1/2", "1" … "30").`)
    let xp = xpForCr(cr)
    if (raw.xp !== undefined) {
      if (typeof raw.xp !== 'number' || !Number.isInteger(raw.xp) || raw.xp < 0) {
        return problem(item, `${name}: "xp" musí být nezáporné celé číslo.`)
      }
      xp = raw.xp
    }
    const ownSource = text(raw.source)
    const source = ownSource ?? fileSource
    const tag = ownSource ? (parseTag(raw.tag) ?? null) : (parseTag(raw.tag) ?? fileTag)
    const page = finiteNumber(raw.page) ?? text(raw.page)
    monsters.push({
      key: monsterKey(source, name),
      name,
      cr,
      xp,
      source,
      tag,
      ...(text(raw.type) && { type: text(raw.type) }),
      ...(text(raw.size) && { size: text(raw.size) }),
      ...(finiteNumber(raw.ac) !== undefined && { ac: finiteNumber(raw.ac) }),
      ...(finiteNumber(raw.hp) !== undefined && { hp: finiteNumber(raw.hp) }),
      ...(page !== undefined && { page }),
      ...(text(raw.notes) && { notes: text(raw.notes) }),
    })
  })
  return { monsters, problems }
}

/**
 * Všechny soubory → jeden katalog. Duplicitní klíč (stejný zdroj a jméno) se nahlásí a načte se jen první výskyt;
 * stejná značka u různých zdrojů se jen nahlásí.
 */
export function buildMonsterCatalog(files: readonly MonsterFileInput[]): MonsterCatalog {
  const monsters: Monster[] = []
  const problems: MonsterProblem[] = []
  const seen = new Set<string>()
  const sourcesByTag = new Map<string, Set<string>>()

  for (const file of files) {
    const parsed = parseMonsterFile(file)
    problems.push(...parsed.problems)
    parsed.monsters.forEach((monster) => {
      if (seen.has(monster.key)) {
        problems.push({ file: file.fileName, item: null, message: `${monster.name}: ve zdroji „${monster.source}“ už je – přeskočeno.` })
        return
      }
      seen.add(monster.key)
      monsters.push(monster)
      if (monster.tag) {
        const sources = sourcesByTag.get(monster.tag) ?? new Set<string>()
        sources.add(monster.source)
        sourcesByTag.set(monster.tag, sources)
      }
    })
  }
  for (const [tag, sources] of sourcesByTag) {
    if (sources.size > 1) {
      problems.push({ file: null, item: null, message: `Značka „${tag}“ patří více zdrojům: ${[...sources].join(', ')}.` })
    }
  }
  return { monsters, problems }
}
