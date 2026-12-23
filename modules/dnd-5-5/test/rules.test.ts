import { describe, expect, it } from 'vitest'
import {
  CR_VALUES,
  XP_BUDGET_BY_LEVEL,
  XP_BY_CR,
  XP_BY_LEVEL,
  addToEncounter,
  addXp,
  clampXpToLevel,
  encounterDifficulty,
  encounterNote,
  encounterXp,
  isChallengeRating,
  isLevelUpPending,
  levelForXp,
  levelProgress,
  minXpForLevel,
  nextLevelXp,
  partyBudget,
  passDay,
  pendingLevelUps,
  setEncounterCount,
  splitXp,
  xpForCr,
  type Encounter,
  type EncounterItem,
} from '../shared/index.js'
import { manifest } from '../manifest.js'

describe('tabulky', () => {
  it('mají úplné a rostoucí řady', () => {
    expect(XP_BY_LEVEL).toHaveLength(20)
    expect(XP_BUDGET_BY_LEVEL).toHaveLength(20)
    expect(CR_VALUES).toHaveLength(34)
    expect(Object.keys(XP_BY_CR).sort()).toEqual([...CR_VALUES].sort())
    for (let i = 1; i < CR_VALUES.length; i++) expect(XP_BY_CR[CR_VALUES[i]]).toBeGreaterThan(XP_BY_CR[CR_VALUES[i - 1]])
    for (let i = 1; i < 20; i++) {
      expect(XP_BY_LEVEL[i]).toBeGreaterThan(XP_BY_LEVEL[i - 1])
      expect(XP_BUDGET_BY_LEVEL[i].high).toBeGreaterThan(XP_BUDGET_BY_LEVEL[i - 1].high)
    }
    for (const budget of XP_BUDGET_BY_LEVEL) {
      expect(budget.low).toBeLessThan(budget.moderate)
      expect(budget.moderate).toBeLessThan(budget.high)
    }
  })

  it('manifest odpovídá zadání', () => {
    expect(manifest.id).toBe('dnd-5-5')
    expect(manifest.settings?.defaults).toEqual({ leveling: 'xp' })
    expect(Object.keys(manifest.data ?? {})).toEqual(['sheet', 'encounter', 'supplies', 'sheet-card', 'xp-log'])
    expect(manifest.data?.['xp-log'].clientWritable).toBeFalsy()
  })
})

describe('úrovně a XP', () => {
  it('minimum úrovně a další cíl', () => {
    expect(minXpForLevel(1)).toBe(0)
    expect(minXpForLevel(3)).toBe(900)
    expect(minXpForLevel(20)).toBe(355_000)
    expect(nextLevelXp(3)).toBe(2_700)
    expect(nextLevelXp(19)).toBe(355_000)
    expect(nextLevelXp(20)).toBeNull()
  })

  it('úroveň podle XP na hranách prahů', () => {
    expect(levelForXp(0)).toBe(1)
    expect(levelForXp(299)).toBe(1)
    expect(levelForXp(300)).toBe(2)
    expect(levelForXp(2_700)).toBe(4)
    expect(levelForXp(354_999)).toBe(19)
    expect(levelForXp(355_000)).toBe(20)
    expect(levelForXp(9_999_999)).toBe(20)
  })

  it('postup k další úrovni', () => {
    expect(levelProgress({ level: 3, xp: 900 })).toBe(0)
    expect(levelProgress({ level: 3, xp: 1_800 })).toBe(0.5)
    expect(levelProgress({ level: 3, xp: 5_000 })).toBe(1)
    expect(levelProgress({ level: 3, xp: 0 })).toBe(0)
    expect(levelProgress({ level: 20, xp: 355_000 })).toBe(1)
    expect(levelProgress({ level: 20, xp: 0 })).toBe(1)
  })

  it('level up čeká, ale úroveň se sama nemění (akceptace 2)', () => {
    const sheet = { level: 3, xp: minXpForLevel(3) }
    expect(sheet.xp).toBe(900)
    expect(isLevelUpPending(sheet)).toBe(false)
    const after = { ...sheet, xp: addXp(sheet.xp, 1_800) }
    expect(after.xp).toBe(2_700)
    expect(isLevelUpPending(after)).toBe(true)
    expect(isLevelUpPending({ ...after, level: 4 })).toBe(false)
    expect(pendingLevelUps({ level: 1, xp: 2_700 })).toBe(3)
    expect(isLevelUpPending({ level: 20, xp: 999_999 })).toBe(false)
  })

  it('XP pod minimem úrovně se zvednou na minimum', () => {
    expect(clampXpToLevel(4, 900)).toBe(2_700)
    expect(clampXpToLevel(4, 3_000)).toBe(3_000)
  })

  it('XP neklesnou pod 0', () => {
    expect(addXp(100, 50)).toBe(150)
    expect(addXp(100, -152)).toBe(0)
  })

  it('dělení XP družině rovným dílem, zbytek propadá (akceptace 3)', () => {
    expect(splitXp(610, 4)).toEqual({ each: 152, remainder: 2 })
    expect(splitXp(600, 4)).toEqual({ each: 150, remainder: 0 })
    expect(splitXp(3, 4)).toEqual({ each: 0, remainder: 3 })
    expect(splitXp(100, 0)).toEqual({ each: 0, remainder: 100 })
  })
})

describe('encounter', () => {
  const goblin: Omit<EncounterItem, 'count'> = { key: 'MM/Goblin Warrior', name: 'Goblin Warrior', cr: '1/4', xp: 50, source: 'MM', tag: 'MM' }
  const bugbear: Omit<EncounterItem, 'count'> = { key: 'MM/Bugbear', name: 'Bugbear', cr: '1', xp: 200, source: 'MM', tag: 'MM' }

  it('XP z CR včetně CR 0', () => {
    expect(xpForCr('0')).toBe(10)
    expect(xpForCr('1/8')).toBe(25)
    expect(xpForCr('3')).toBe(700)
    expect(xpForCr('30')).toBe(155_000)
    expect(isChallengeRating('1/4')).toBe(true)
    expect(isChallengeRating('31')).toBe(false)
    expect(isChallengeRating(1)).toBe(false)
  })

  it('přidání téže nestvůry zvýší počet, 0 položku odebere', () => {
    let encounter: Encounter = { items: [] }
    encounter = addToEncounter(encounter, goblin)
    encounter = addToEncounter(encounter, bugbear)
    encounter = addToEncounter(encounter, goblin, 2)
    expect(encounter.items.map((it) => [it.name, it.count])).toEqual([['Goblin Warrior', 3], ['Bugbear', 1]])
    expect(encounterXp(encounter.items)).toBe(350)
    expect(encounterNote(encounter.items)).toBe('3× Goblin Warrior, 1× Bugbear')
    encounter = setEncounterCount(encounter, goblin.key, 0)
    expect(encounter.items.map((it) => it.name)).toEqual(['Bugbear'])
  })

  it('rozpočet družiny je součet postav', () => {
    expect(partyBudget([1, 1, 3])).toEqual({ low: 250, moderate: 375, high: 600 })
    expect(partyBudget([])).toEqual({ low: 0, moderate: 0, high: 0 })
  })

  it('obtížnost na hranách prahů', () => {
    const levels = [1, 1, 1, 1] // 200 / 300 / 400
    const tier = (xp: number) => {
      const result = encounterDifficulty(xp, levels)
      return result.kind === 'rated' ? [result.tier, result.overHigh] : result.kind
    }
    expect(tier(0)).toEqual(['below', 0])
    expect(tier(199)).toEqual(['below', 0])
    expect(tier(200)).toEqual(['low', 0])
    expect(tier(299)).toEqual(['low', 0])
    expect(tier(300)).toEqual(['moderate', 0])
    expect(tier(400)).toEqual(['high', 0])
    expect(tier(550)).toEqual(['high', 150])
  })

  it('bez aktivních postav obtížnost nejde určit', () => {
    expect(encounterDifficulty(500, [])).toEqual({ kind: 'no-party', total: 500 })
  })
})

describe('zásoby', () => {
  it('Uplynul den odečte za každou aktivní postavu a nahlásí, co chybí', () => {
    const supplies = { rations: 5, water: 2, torches: 3 }
    expect(passDay(supplies, 4)).toEqual({
      supplies: { rations: 1, water: 0, torches: 3 },
      missing: { rations: 0, water: 2 },
    })
    expect(passDay(supplies, 0).supplies).toEqual(supplies)
  })
})
