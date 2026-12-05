/** Čistá pravidla modulu D&D 5.5 (docs/TASK_MODULE_DND.md §4) */
import type { EncounterItem, Encounter, Sheet, Supplies } from './schemas.js'
import {
  CR_VALUES,
  MAX_LEVEL,
  XP_BUDGET_BY_LEVEL,
  XP_BY_CR,
  XP_BY_LEVEL,
  type ChallengeRating,
  type DifficultyTier,
  type XpBudget,
} from './tables.js'

const clampLevel = (level: number): number => Math.min(MAX_LEVEL, Math.max(1, Math.trunc(level)))

// ---------- Úrovně a XP ----------

export const minXpForLevel = (level: number): number => XP_BY_LEVEL[clampLevel(level) - 1]

/** Minimum další úrovně; na úrovni 20 null (není kam postoupit) */
export const nextLevelXp = (level: number): number | null =>
  clampLevel(level) >= MAX_LEVEL ? null : XP_BY_LEVEL[clampLevel(level)]

/** Nejvyšší úroveň, na kterou XP stačí */
export function levelForXp(xp: number): number {
  let level = 1
  while (level < MAX_LEVEL && xp >= XP_BY_LEVEL[level]) level++
  return level
}

/** Postup k další úrovni 0–1; na úrovni 20 plný pruh */
export function levelProgress({ level, xp }: Pick<Sheet, 'level' | 'xp'>): number {
  const next = nextLevelXp(level)
  if (next === null) return 1
  const min = minXpForLevel(level)
  return Math.min(1, Math.max(0, (xp - min) / (next - min)))
}

/** O kolik úrovní by postava mohla postoupit (úroveň se sama nikdy nemění) */
export const pendingLevelUps = ({ level, xp }: Pick<Sheet, 'level' | 'xp'>): number =>
  Math.max(0, levelForXp(xp) - clampLevel(level))

export const isLevelUpPending = (sheet: Pick<Sheet, 'level' | 'xp'>): boolean => pendingLevelUps(sheet) > 0

/** XP pod minimem úrovně se zvednou na minimum (ruční změna úrovně, přepnutí milestone → XP) */
export const clampXpToLevel = (level: number, xp: number): number => Math.max(xp, minXpForLevel(level))

/** Přičte (nebo záporným `amount` odečte) XP; nikdy pod 0 */
export const addXp = (xp: number, amount: number): number => Math.max(0, xp + amount)

/** Dělení XP družině: každé aktivní postavě `floor(total / počet)`, zbytek propadá */
export function splitXp(total: number, activeCount: number): { each: number; remainder: number } {
  if (activeCount <= 0) return { each: 0, remainder: total }
  const each = Math.floor(total / activeCount)
  return { each, remainder: total - each * activeCount }
}

// ---------- Nestvůry a encounter ----------

export const isChallengeRating = (value: unknown): value is ChallengeRating =>
  typeof value === 'string' && (CR_VALUES as readonly string[]).includes(value)

export const xpForCr = (cr: ChallengeRating): number => XP_BY_CR[cr]

export const encounterXp = (items: readonly Pick<EncounterItem, 'xp' | 'count'>[]): number =>
  items.reduce((sum, item) => sum + item.xp * item.count, 0)

/** Poznámka do historie, např. „3× Goblin Warrior, 1× Bugbear“ */
export const encounterNote = (items: readonly Pick<EncounterItem, 'name' | 'count'>[]): string =>
  items.map((item) => `${item.count}× ${item.name}`).join(', ')

/** Přidá položku; stejný klíč jen zvýší počet */
export function addToEncounter(encounter: Encounter, item: Omit<EncounterItem, 'count'>, count = 1): Encounter {
  const existing = encounter.items.find((it) => it.key === item.key)
  if (existing) return setEncounterCount(encounter, item.key, existing.count + count)
  return { items: [...encounter.items, { ...item, count }] }
}

/** Nastaví počet položky; 0 a méně ji odebere */
export function setEncounterCount(encounter: Encounter, key: string, count: number): Encounter {
  if (count <= 0) return { items: encounter.items.filter((it) => it.key !== key) }
  return { items: encounter.items.map((it) => (it.key === key ? { ...it, count } : it)) }
}

/** Rozpočty družiny = součet rozpočtů jejích (aktivních) postav */
export const partyBudget = (levels: readonly number[]): XpBudget =>
  levels.reduce<XpBudget>(
    (sum, level) => {
      const own = XP_BUDGET_BY_LEVEL[clampLevel(level) - 1]
      return { low: sum.low + own.low, moderate: sum.moderate + own.moderate, high: sum.high + own.high }
    },
    { low: 0, moderate: 0, high: 0 },
  )

export type EncounterDifficulty =
  | { kind: 'no-party'; total: number }
  | {
      kind: 'rated'
      total: number
      /** `below` = pod nízkým rozpočtem */
      tier: 'below' | DifficultyTier
      budget: XpBudget
      /** O kolik XP encounter přesahuje vysoký rozpočet (0 = nepřesahuje) */
      overHigh: number
    }

/** Obtížnost podle pravidel 2024 – bez násobitelů podle počtu nestvůr */
export function encounterDifficulty(totalXp: number, activeLevels: readonly number[]): EncounterDifficulty {
  if (activeLevels.length === 0) return { kind: 'no-party', total: totalXp }
  const budget = partyBudget(activeLevels)
  const tier =
    totalXp >= budget.high ? 'high' : totalXp >= budget.moderate ? 'moderate' : totalXp >= budget.low ? 'low' : 'below'
  return { kind: 'rated', total: totalXp, tier, budget, overHigh: Math.max(0, totalXp - budget.high) }
}

// ---------- Zásoby ----------

/** „Uplynul den“: −1 jídlo a −1 voda za každou aktivní postavu, nikdy pod 0; `missing` = kolik chybělo */
export function passDay(
  supplies: Supplies,
  activeCount: number,
): { supplies: Supplies; missing: { rations: number; water: number } } {
  const need = Math.max(0, activeCount)
  return {
    supplies: {
      ...supplies,
      rations: Math.max(0, supplies.rations - need),
      water: Math.max(0, supplies.water - need),
    },
    missing: { rations: Math.max(0, need - supplies.rations), water: Math.max(0, need - supplies.water) },
  }
}
