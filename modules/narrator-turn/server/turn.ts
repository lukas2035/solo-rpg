/**
 * Čisté funkce tahu vypravěče: sestavení zpráv pro AI a převod odpovědi na repliky návrhu.
 *
 * Pořadí user zprávy: zadání kampaně a scény → vypravěč → postavy hráče / hrané AI → scéna → souvislosti z kampaně →
 * co ví jen vypravěč → dosavadní průběh (ořezaný na rozpočet od nejstarších) → důvody odmítnutí → pokyn hráče → úkol.
 * Vypravěč scény je jen mluvčí – jeho `aiPrompt` se nečte (§9.3).
 * Struktura vychází z vestavěného vypravěče jádra (`solo-rpg-be/src/ai/scenePrompt.ts`), píše se ale znovu (§9.3).
 */
import { campaignNarratorName, type Character, type Narrator, type StoryEntry } from '@solo-rpg/shared'
import { formatTranscript, parseSpeakerLines, storyEntries, transcriptCutoff, type ChatMessage, type GenerationMaterial } from '@solo-rpg/module-sdk/server'
import type { DraftEntry, TurnLength, TurnSettings } from '../shared/index.js'

/** Rozpočet přepisu scény v tokenech – stejný jako výchozí `AI_TRANSCRIPT_TOKENS` jádra (config modul nevidí) */
export const TRANSCRIPT_BUDGET_TOKENS = 8000

export const MAX_TOKENS: Record<TurnLength, number> = { short: 800, medium: 1500, long: 2500 }

const LENGTH_TASK: Record<TurnLength, string> = {
  short: 'Odpověz stručně: 1–3 řádky.',
  medium: 'Odpověz přiměřeně: zhruba 3–8 řádků.',
  long: 'Odpověz rozvinutěji: zhruba 8–15 řádků.',
}

export interface TurnPromptInput {
  /** Obsah `prompts/turn.md` */
  system: string
  /** Obsah `prompts/rules.md`; null = pravidla se neposílají */
  rulesPrompt: string | null
  settings: TurnSettings
  /** Všechny záznamy scény (i pokyny a změny pozadí – do přepisu jdou jen repliky) */
  entries: StoryEntry[]
  /** Jednorázový pokyn hráče; prázdný = bez pokynu */
  userPrompt: string
  rejectedReasons: string[]
  transcriptBudgetTokens?: number
}

/** Postavy scény rozdělené podle toho, kdo je hraje (v pořadí scény; neznámá jména se vynechají) */
export function sceneCharacters(material: Pick<GenerationMaterial, 'detail' | 'scene'>): { player: Character[]; ai: Character[] } {
  const { detail, scene } = material
  const all = scene.characters.map(name => detail.setup.characters.find(c => c.name === name)).filter((c): c is Character => !!c)
  const ai = new Set(scene.aiCharacters ?? [])
  return { player: all.filter(c => !ai.has(c.name)), ai: all.filter(c => ai.has(c.name)) }
}

function characterBlock(character: Character): string {
  const label = character.nickname === character.name ? character.name : `${character.nickname} (${character.name})`
  const notes = character.notes.trim()
  return notes ? `- **${label}**\n${notes.split('\n').map(l => `  ${l}`).join('\n')}` : `- **${label}**`
}

/** Sekce o kostkách a pravidlech – obecná část z `rules.md` + pravidla kampaně */
export function rulesSection(rulesPrompt: string, rules: string): string {
  const text = rules.trim()
  const system = text
    ? `## Herní pravidla pod příběhem\nHráč používá tento pravidlový systém; hody a mechaniky v textu vykládej podle něj:\n\n${text}`
    : '## Herní pravidla pod příběhem\nHráč nepoužívá žádný konkrétní pravidlový systém – hody v textu ber jako orákulum a jejich dopad odvozuj jen z hráčovy interpretace.'
  return [rulesPrompt.trim(), system].join('\n\n')
}

export function buildTurnMessages(material: GenerationMaterial, input: TurnPromptInput): ChatMessage[] {
  const { detail, scene } = material
  const narratorName = campaignNarratorName(detail.setup.narratorName)
  const { player, ai } = sceneCharacters(material)
  const sections: string[] = []

  if (material.briefMarkdown) sections.push(material.briefMarkdown)
  if (material.sceneBriefMarkdown) sections.push(material.sceneBriefMarkdown)

  sections.push(`## Vypravěč\nŘádky vypravěče uvozuj přesně jménem: \`${narratorName}:\``)
  sections.push(`## Postavy hráče (za ty NIKDY nemluv)\n${player.length ? player.map(characterBlock).join('\n') : '- (žádné)'}`)
  sections.push(`## Postavy hrané AI (za ty mluvíš a jednáš ty)\n${ai.length ? ai.map(characterBlock).join('\n') : '- (žádné – hraješ jen vypravěče)'}`)

  // Tajemství lokace sem nepatří – co má AI vědět navíc, je ve skryté paměti scény
  const sceneLines = [`## Scéna: ${scene.title}`]
  if (scene.location) {
    const location = detail.locations.find(l => l.title === scene.location)
    const description = location?.description.trim()
    sceneLines.push(description ? `Lokace: ${scene.location} – ${description}` : `Lokace: ${scene.location}`)
  }
  sceneLines.push(scene.description.trim() || '(bez popisu)')
  sections.push(sceneLines.join('\n'))

  if (material.contextMarkdown) sections.push(material.contextMarkdown)
  if (material.memoryMarkdown) sections.push(material.memoryMarkdown)

  const entries = storyEntries(input.entries)
  const budget = input.transcriptBudgetTokens ?? TRANSCRIPT_BUDGET_TOKENS
  const cutoff = transcriptCutoff(entries.map(e => e.text), budget)
  const transcript = formatTranscript(entries.slice(cutoff), detail.setup.characters, narratorName)
  const note = cutoff > 0 ? `(starších ${cutoff} záznamů vynecháno)\n\n` : ''
  sections.push(`## Dosavadní průběh scény\n${note}${transcript || '(scéna zatím nezačala – uveď ji úvodním popisem)'}`)

  const reasons = input.rejectedReasons.map(r => r.trim()).filter(Boolean)
  if (reasons.length) {
    sections.push(
      `## Odmítnuté předchozí návrhy pokračování\nHráč odmítl předchozí návrhy z těchto důvodů – jsou to fakta o světě, respektuj je a napiš jiné pokračování:\n${reasons.map(r => `- ${r}`).join('\n')}`,
    )
  }

  if (input.userPrompt.trim()) {
    sections.push(`## Pokyn hráče pro tento krok\nHráč chce, aby se další pokračování řídilo tímto pokynem (má přednost před obecným směřováním scény):\n${input.userPrompt.trim()}`)
  }

  sections.push(`## Úkol\nNavaž na poslední záznam a pokračuj ve scéně. ${LENGTH_TASK[input.settings.length]} Odpověz pouze řádky ve formátu \`Jméno: text\`.`)

  const system = [input.system.trim()]
  if (input.rulesPrompt !== null) system.push(rulesSection(input.rulesPrompt, detail.setup.rules))
  if (input.settings.extraPrompt.trim()) system.push(`## Doplněk promptu\n${input.settings.extraPrompt.trim()}`)

  return [
    { role: 'system', content: system.join('\n\n') },
    { role: 'user', content: sections.join('\n\n') },
  ]
}

const normalize = (s: string) => s.trim().toLocaleLowerCase('cs')

/** Jména jiných vypravěčů, kteří mají ve scéně repliky (po přepnutí vypravěče) – parser je bere jako aktuálního */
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

/**
 * Odpověď AI → repliky návrhu. Mluvčí = postavy scény (celé jméno i přezdívka) a vypravěč (jeho jméno, název vypravěče
 * kampaně, obecná označení i dřívější vypravěči scény); neznámé jméno se připíše vypravěči i se jménem v textu.
 */
export function parseTurn(raw: string, characters: Character[], narrator: Narrator, narratorAliases: string[]): DraftEntry[] {
  const entries = parseSpeakerLines(raw, characters, narrator, narratorAliases, { unknownSpeaker: 'narrator' })
  if (!entries.length) throw new Error('AI nevrátila žádný text tahu.')
  return entries.map(e => ({ character: e.characterName, text: e.text }))
}
