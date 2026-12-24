import { describe, expect, it } from 'vitest'
import { manifest } from '../manifest.js'
import { decide, rollD100 } from '../server/dice.js'
import { DEFAULT_CHANCES, DEFAULT_SETTINGS, GamebookSettingsSchema, chanceOf, isSuccess, parseSettings } from '../shared/index.js'

const option = (difficulty: 'none' | 'easy' | 'medium' | 'hard' | 'extreme') => ({ choiceId: 'c1', text: 'Skočit.', difficulty })
const never = () => {
  throw new Error('Tady se házet nemá.')
}

describe('hod', () => {
  it('úspěch = hod nejvýš roven šanci', () => {
    const chances = { ...DEFAULT_CHANCES, hard: 45 }
    expect(decide(option('hard'), chances, () => 45)).toEqual({ ...option('hard'), chance: 45, roll: 45, success: true })
    expect(decide(option('hard'), chances, () => 46)).toEqual({ ...option('hard'), chance: 45, roll: 46, success: false })
    expect(isSuccess(1, 1)).toBe(true)
    expect(isSuccess(100, 99)).toBe(false)
  })

  it('varianta bez rizika nehází', () => {
    expect(decide(option('none'), DEFAULT_CHANCES, never)).toEqual({ ...option('none'), chance: null, roll: null, success: null })
  })

  it('kostka dává celá čísla 1–100', () => {
    const rolls = Array.from({ length: 5000 }, () => rollD100())
    expect(rolls.every(r => Number.isInteger(r) && r >= 1 && r <= 100)).toBe(true)
    expect(new Set(rolls).size).toBeGreaterThan(90)
  })
})

describe('nastavení', () => {
  it('výchozí hodnoty odpovídají zadání', () => {
    expect(DEFAULT_SETTINGS).toEqual({
      choiceCount: 'auto', risk: 'balanced', length: 'medium',
      chances: { easy: 80, medium: 60, hard: 40, extreme: 15 },
      sceneTextTokens: 8000, summaryCount: 6, extraPrompt: '', adultPrompt: '',
    })
    expect(manifest.settings?.defaults).toBe(DEFAULT_SETTINGS)
    expect(chanceOf('extreme', DEFAULT_SETTINGS.chances)).toBe(15)
  })

  it('meze: šance 1–99, 2–6 variant; neplatné nastavení = výchozí', () => {
    const ok = (patch: object) => GamebookSettingsSchema.safeParse(patch).success
    expect(ok({ choiceCount: 6 })).toBe(true)
    expect(ok({ choiceCount: 7 })).toBe(false)
    expect(ok({ choiceCount: 1 })).toBe(false)
    expect(ok({ chances: { ...DEFAULT_CHANCES, easy: 100 } })).toBe(false)
    expect(ok({ chances: { ...DEFAULT_CHANCES, extreme: 0 } })).toBe(false)
    expect(parseSettings({ choiceCount: 'hodně' })).toEqual(DEFAULT_SETTINGS)
    expect(parseSettings(undefined)).toEqual(DEFAULT_SETTINGS)
  })
})
