import type { Character, Narrator, SceneMeta, StoryEntry } from '@solo-rpg/shared'
import { formatTranscript, parseSpeakerLines, storyEntries, type ParseSpeakerLinesOptions } from '@solo-rpg/module-sdk/server'
import { transcriptCutoff } from './tokens.js'
import type { ChatMessage } from './types.js'

/**
 * Sestavení požadavku pro AI vypravěče a parsování jeho odpovědi.
 *
 * Pořadí částí požadavku (domluvené):
 *  1. výchozí prompt pro vedení scény (soubor `prompts/scene-prompt.md`) + při zapnutém `rulesInAi` sekce o kostkách/pravidlech
 *     (`prompts/rules-prompt.md` + popis pravidel hry) – system zpráva
 *  2. postavy hráče a postavy hrané AI (s popisem, pokud je)
 *  3. popis scény (+ volitelný doplňující popis situace ze scény `aiPrompt`)
 *  3b. kontext kampaně vybraný `narrative/contextBuilder.ts` (shrnutí předchozích scén, lokace, questy, nitě, frakce, lore, tajemství)
 *  4. dosavadní průběh scény ve formátu „kopírovat do schránky“ (`**Jméno**: text`), ořezaný na rozpočet tokenů od nejstarších
 *  5. doplňkový prompt aktuálního vypravěče (stylu)
 *  6. důvody odmítnutí předchozích návrhů ve scéně (jsou-li)
 * Odpověď modelu = řádky `Jméno: text`, které se převedou na záznamy scény.
 *
 * Vypravěč vystupuje vůči AI vždy pod jednotným názvem kampaně (`narratorName` – DM, Storyteller…), ať text psal
 * kterýkoli konkrétní vypravěč; ten do promptu přispívá jen svými pokyny (`aiPrompt`).
 */

export interface ScenePromptContext {
  defaultPrompt: string
  /** Sekce o kostkách a pravidlech (viz `rulesPrompt.ts`); prázdná = nepřipojí se nic */
  rulesPrompt?: string
  /** Konkrétní vypravěč scény – do promptu jdou jen jeho pokyny (`aiPrompt`) */
  narrator: Narrator
  /** Jednotný název vypravěče kampaně (`campaignNarratorName`) – pod ním vypravěč vystupuje v promptu i přepisu */
  narratorName: string
  scene: SceneMeta
  /** Postavy scény hrané hráčem */
  playerCharacters: Character[]
  /** Postavy scény hrané AI */
  aiCharacters: Character[]
  entries: StoryEntry[]
  /** Sekce slotu `context` od přispěvatelů (moduly) – vloží se mezi scénu a přepis */
  contextSections?: string[]
  /** Důvody, proč hráč odmítl předchozí návrhy v této scéně – model se jim má vyhnout */
  rejectedReasons?: string[]
  /** Sekce slotu `direction` od přispěvatelů (moduly) – za důvody odmítnutí, před pokynem hráče; prázdné se vynechají */
  directionSections?: string[]
  /** Rozpočet tokenů pro přepis scény; starší záznamy nad rozpočet se vynechají */
  transcriptBudgetTokens?: number
  /** Jednorázový pokyn hráče pro tento krok („Zadat prompt“); prázdný = bez pokynu */
  userPrompt?: string
}

// Implementace přepisu a parseru je v SDK, aby je mohly používat i moduly
export { formatTranscript, parseSpeakerLines, storyEntries, type ParseSpeakerLinesOptions }

export const normalize = (s: string) => s.trim().toLocaleLowerCase('cs')

/** Jména jiných vypravěčů, kteří mají ve scéně záznamy (po přepnutí vypravěče uprostřed scény) – parser je bere jako aktuálního */
export function previousNarratorNames(entries: StoryEntry[], narrator: Narrator): string[] {
  const current = normalize(narrator.name)
  const names = new Map<string, string>()
  for (const entry of entries) {
    if (entry.characterName !== null || !entry.narratorName) continue
    const key = normalize(entry.narratorName)
    if (key !== current && !names.has(key)) names.set(key, entry.narratorName)
  }
  return [...names.values()]
}

function characterBlock(character: Character): string {
  const label = character.nickname === character.name ? character.name : `${character.nickname} (${character.name})`
  const notes = character.notes.trim()
  return notes ? `- **${label}**\n${notes.split('\n').map(l => `  ${l}`).join('\n')}` : `- **${label}**`
}

export function buildMessages(ctx: ScenePromptContext): ChatMessage[] {
  const { narrator, narratorName, scene, playerCharacters, aiCharacters } = ctx
  const entries = storyEntries(ctx.entries)
  const sections: string[] = []

  sections.push(`## Vypravěč\nŘádky vypravěče uvozuj přesně jménem: \`${narratorName}:\``)

  sections.push(
    `## Postavy hráče (za ty NIKDY nemluv)\n${playerCharacters.length ? playerCharacters.map(characterBlock).join('\n') : '- (žádné)'}`
  )
  sections.push(
    `## Postavy hrané AI (za ty mluvíš a jednáš ty)\n${aiCharacters.length ? aiCharacters.map(characterBlock).join('\n') : '- (žádné – hraješ jen vypravěče)'}`
  )

  const sceneLines = [`## Scéna: ${scene.title}`]
  if (scene.location) sceneLines.push(`Lokace: ${scene.location}`)
  sceneLines.push(scene.description.trim() || '(bez popisu)')
  sections.push(sceneLines.join('\n'))

  if (scene.aiPrompt.trim()) sections.push(`## Doplňující popis situace (pro vypravěče)\n${scene.aiPrompt.trim()}`)

  if (ctx.contextSections?.length) sections.push(...ctx.contextSections)

  const allCharacters = [...playerCharacters, ...aiCharacters]
  const cutoff = ctx.transcriptBudgetTokens ? transcriptCutoff(entries.map(e => e.text), ctx.transcriptBudgetTokens) : 0
  const transcript = formatTranscript(entries.slice(cutoff), allCharacters, narratorName)
  const transcriptNote = cutoff > 0 ? `(starších ${cutoff} záznamů vynecháno – viz shrnutí výše)\n\n` : ''
  sections.push(`## Dosavadní průběh scény\n${transcriptNote}${transcript || '(scéna zatím nezačala – uveď ji úvodním popisem)'}`)

  if (narrator.aiPrompt.trim()) sections.push(`## Pokyny vypravěče „${narratorName}“\n${narrator.aiPrompt.trim()}`)

  const reasons = (ctx.rejectedReasons ?? []).map(r => r.trim()).filter(Boolean)
  if (reasons.length) {
    sections.push(`## Odmítnuté předchozí návrhy pokračování\nHráč odmítl předchozí návrhy z těchto důvodů – jsou to fakta o světě, respektuj je a napiš jiné pokračování:\n${reasons.map(r => `- ${r}`).join('\n')}`)
  }

  for (const section of ctx.directionSections ?? []) if (section.trim()) sections.push(section.trim())

  if (ctx.userPrompt?.trim()) {
    sections.push(`## Pokyn hráče pro tento krok\nHráč chce, aby se další pokračování řídilo tímto pokynem (má přednost před obecným směřováním scény):\n${ctx.userPrompt.trim()}`)
  }

  sections.push('## Úkol\nNavaž na poslední záznam a pokračuj ve scéně. Odpověz pouze řádky ve formátu `Jméno: text`.')

  return [
    { role: 'system', content: [ctx.defaultPrompt.trim(), ctx.rulesPrompt?.trim()].filter(Boolean).join('\n\n') },
    { role: 'user', content: sections.join('\n\n') },
  ]
}

/** Převede odpověď AI modelu na záznamy scény (neznámá jména se připíší vypravěči) – viz `parseSpeakerLines` */
export function parseAiReply(raw: string, characters: Character[], narrator: Narrator, narratorAliases: string[] = []): StoryEntry[] {
  return parseSpeakerLines(raw, characters, narrator, narratorAliases, { unknownSpeaker: 'narrator' })
}
