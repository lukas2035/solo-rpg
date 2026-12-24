import { randomInt } from 'node:crypto'
import { chanceOf, isSuccess, type Chances, type Decision, type Difficulty } from '../shared/index.js'

/** Hod 1–100; v testech jde podstrčit jiný zdroj */
export type RollDice = () => number
export const rollD100: RollDice = () => randomInt(1, 101)

/** Vyhodnotí volbu podle aktuálních šancí; varianta bez rizika nehází */
export function decide(option: { choiceId: string | null; text: string; difficulty: Difficulty }, chances: Chances, roll: RollDice): Decision {
  const chance = chanceOf(option.difficulty, chances)
  if (chance === null) return { ...option, chance: null, roll: null, success: null }
  const value = roll()
  return { ...option, chance, roll: value, success: isSuccess(value, chance) }
}
