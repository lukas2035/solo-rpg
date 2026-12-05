/** Odhad tokenů pro rozpočty promptu – sdílí ho jádro (přepis scény) i moduly (kontext kampaně) */

const DEFAULT_CHARS_PER_TOKEN = 3.5

/** Odhad počtu tokenů textu (čeština ~3,5 znaku na token) */
export function estimateTokens(text: string, charsPerToken = DEFAULT_CHARS_PER_TOKEN): number {
  return Math.ceil(text.length / charsPerToken)
}

/**
 * Ořez přepisu scény na rozpočet tokenů – zachová nejnovější záznamy. Vrací index prvního zachovaného záznamu
 * (0 = nic se nevynechalo).
 */
export function transcriptCutoff(entryTexts: readonly string[], budgetTokens: number, charsPerToken = DEFAULT_CHARS_PER_TOKEN): number {
  let used = 0
  for (let i = entryTexts.length - 1; i >= 0; i--) {
    used += estimateTokens(entryTexts[i], charsPerToken) + 2
    if (used > budgetTokens) return i + 1
  }
  return 0
}
