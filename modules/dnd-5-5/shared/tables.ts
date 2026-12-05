/**
 * Tabulky pravidel D&D 5.5 (2024) jako data – ověřené 5. 12. 2026 proti exportům knih (docs/TASK_MODULE_DND.md §4).
 * Opravy dělat jen tady.
 */

export const MAX_LEVEL = 20

/** Minimum XP pro úroveň 1–20 (PHB 2024, „Character Advancement“); index = úroveň − 1 */
export const XP_BY_LEVEL: readonly number[] = [
  0, 300, 900, 2_700, 6_500, 14_000, 23_000, 34_000, 48_000, 64_000,
  85_000, 100_000, 120_000, 140_000, 165_000, 195_000, 225_000, 265_000, 305_000, 355_000,
]

/** Hodnoty CR od nejnižší, zapsané jako v knihách */
export const CR_VALUES = [
  '0', '1/8', '1/4', '1/2',
  '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '13', '14', '15',
  '16', '17', '18', '19', '20', '21', '22', '23', '24', '25', '26', '27', '28', '29', '30',
] as const
export type ChallengeRating = (typeof CR_VALUES)[number]

/**
 * XP podle CR (Monster Manual 2025, „Experience Points by Challenge Rating“). CR 0 je v pravidlech „0 nebo 10“ –
 * při dopočtu se bere 10; nestvůra za 0 XP musí mít v souboru výslovně `"xp": 0`.
 */
export const XP_BY_CR: Readonly<Record<ChallengeRating, number>> = {
  '0': 10, '1/8': 25, '1/4': 50, '1/2': 100,
  '1': 200, '2': 450, '3': 700, '4': 1_100, '5': 1_800, '6': 2_300, '7': 2_900, '8': 3_900, '9': 5_000, '10': 5_900,
  '11': 7_200, '12': 8_400, '13': 10_000, '14': 11_500, '15': 13_000, '16': 15_000, '17': 18_000, '18': 20_000,
  '19': 22_000, '20': 25_000, '21': 33_000, '22': 41_000, '23': 50_000, '24': 62_000, '25': 75_000, '26': 90_000,
  '27': 105_000, '28': 120_000, '29': 135_000, '30': 155_000,
}

/** Stupně obtížnosti encounteru (DMG 2024) */
export const DIFFICULTY_TIERS = ['low', 'moderate', 'high'] as const
export type DifficultyTier = (typeof DIFFICULTY_TIERS)[number]
export type XpBudget = Readonly<Record<DifficultyTier, number>>

/** Rozpočet XP na postavu podle úrovně (DMG 2024, „XP Budget per Character“); index = úroveň − 1 */
export const XP_BUDGET_BY_LEVEL: readonly XpBudget[] = [
  { low: 50, moderate: 75, high: 100 },
  { low: 100, moderate: 150, high: 200 },
  { low: 150, moderate: 225, high: 400 },
  { low: 250, moderate: 375, high: 500 },
  { low: 500, moderate: 750, high: 1_100 },
  { low: 600, moderate: 1_000, high: 1_400 },
  { low: 750, moderate: 1_300, high: 1_700 },
  { low: 1_000, moderate: 1_700, high: 2_100 },
  { low: 1_300, moderate: 2_000, high: 2_600 },
  { low: 1_600, moderate: 2_300, high: 3_100 },
  { low: 1_900, moderate: 2_900, high: 4_100 },
  { low: 2_200, moderate: 3_700, high: 4_700 },
  { low: 2_600, moderate: 4_200, high: 5_400 },
  { low: 2_900, moderate: 4_900, high: 6_200 },
  { low: 3_300, moderate: 5_400, high: 7_800 },
  { low: 3_800, moderate: 6_100, high: 9_800 },
  { low: 4_500, moderate: 7_200, high: 11_700 },
  { low: 5_000, moderate: 8_700, high: 14_200 },
  { low: 5_500, moderate: 10_700, high: 17_200 },
  { low: 6_400, moderate: 13_200, high: 22_000 },
]

/** Rychlá tlačítka dialogu přidání XP (§6.2): XP za CR 0–3 a navíc +5 */
export const XP_QUICK_AMOUNTS: readonly number[] = [5, 10, 25, 50, 100, 200, 450, 700]
