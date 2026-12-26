/**
 * Čisté funkce tahu vypravěče: sestavení zpráv pro AI a převod odpovědi na repliky tahu.
 *
 * Pořadí user zprávy: zadání kampaně a scény → vypravěč → postavy hráče / hrané AI → scéna → souvislosti z kampaně →
 * co ví jen vypravěč → dosavadní průběh (ořezaný na rozpočet od nejstarších) → pokyn hráče → úkol.
 * U přegenerování repliky jde průběh jen po ni a úkol žádá jen ji (s původním zněním a pokynem, jak ji přepsat).
 * Vypravěč scény je jen mluvčí – jeho `aiPrompt` se nečte (§9.3).
 * Struktura vychází z někdejšího vestavěného vypravěče jádra (odstraněn, docs/TASK_GRAPH_1_CLEANUP.md).
 */
import { campaignNarratorName, remoteCharacterNote, type Character, type Narrator, type SceneMeta, type StoryEntry } from '@solo-rpg/shared'
import { formatTranscript, parseSpeakerLines, storyEntries, transcriptCutoff, type ChatMessage, type GenerationMaterial } from '@solo-rpg/module-sdk/server'
import type { TurnEntry, TurnLength, TurnSettings } from '../shared/index.js'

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
  /** Záznamy scény, na které tah navazuje (i pokyny a změny pozadí – do přepisu jdou jen repliky) */
  entries: StoryEntry[]
  /** Jednorázový pokyn hráče; prázdný = bez pokynu */
  userPrompt: string
  /** Přegenerování jedné repliky místo nového tahu */
  regenerate?: RegenerateTask
  transcriptBudgetTokens?: number
}

export interface RegenerateTask {
  /** Jméno mluvčího, jak ho AI vidí v přepisu (přezdívka postavy / název vypravěče kampaně) */
  speaker: string
  /** Dosavadní znění repliky */
  original: string
  /** Jak ji přepsat; prázdný = jen jinak */
  instruction: string
}

/** Postavy scény rozdělené podle toho, kdo je hraje (v pořadí scény; neznámá jména se vynechají) */
export function sceneCharacters(material: Pick<GenerationMaterial, 'detail' | 'scene'>): { player: Character[]; ai: Character[] } {
  const { detail, scene } = material
  const all = scene.characters.map(name => detail.setup.characters.find(c => c.name === name)).filter((c): c is Character => !!c)
  const ai = new Set(scene.aiCharacters ?? [])
  return { player: all.filter(c => !ai.has(c.name)), ai: all.filter(c => ai.has(c.name)) }
}

function characterBlock(character: Character, scene: SceneMeta): string {
  const label = character.nickname === character.name ? character.name : `${character.nickname} (${character.name})`
  const remote = remoteCharacterNote(scene, character.name)
  const notes = character.notes.trim()
  return notes ? `- **${label}**${remote}\n${notes.split('\n').map(l => `  ${l}`).join('\n')}` : `- **${label}**${remote}`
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
  sections.push(`## Postavy hráče (za ty NIKDY nemluv)\n${player.length ? player.map(c => characterBlock(c, scene)).join('\n') : '- (žádné)'}`)
  sections.push(`## Postavy hrané AI (za ty mluvíš a jednáš ty)\n${ai.length ? ai.map(c => characterBlock(c, scene)).join('\n') : '- (žádné – hraješ jen vypravěče)'}`)

  const sceneLines = [`## Scéna: ${scene.title}`]
  if (scene.location) {
    const location = detail.locations.find(l => l.title === scene.location)
    const state = location?.state.trim()
    sceneLines.push(state ? `Místo: ${scene.location} – ${state}` : `Místo: ${scene.location}`)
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

  if (input.userPrompt.trim()) {
    sections.push(`## Pokyn hráče pro tento krok\nHráč chce, aby se další pokračování řídilo tímto pokynem (má přednost před obecným směřováním scény):\n${input.userPrompt.trim()}`)
  }

  const task = input.regenerate
  if (task) {
    const instruction = task.instruction.trim()
    sections.push(
      `## Úkol\nNavaž na poslední záznam a napiš znovu jen další repliku mluvčího \`${task.speaker}\`. Hráč chce nahradit tohle znění:\n\n${task.original.trim()}\n\n` +
        `${instruction ? `Jak ji přepsat (má přednost před vším ostatním):\n${instruction}` : 'Napiš ji jinak.'}\n\n` +
        `Délku drž podobnou původnímu znění, pokud pokyn neříká jinak. Odpověz pouze touto replikou ve formátu \`${task.speaker}: text\` (smí mít víc odstavců); za jiné mluvčí nepiš.`,
    )
  } else {
    sections.push(`## Úkol\nNavaž na poslední záznam a pokračuj ve scéně. ${LENGTH_TASK[input.settings.length]} Odpověz pouze řádky ve formátu \`Jméno: text\`.`)
  }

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
 * Odpověď AI → repliky tahu. Mluvčí = postavy scény (celé jméno i přezdívka) a vypravěč (jeho jméno, název vypravěče
 * kampaně, obecná označení i dřívější vypravěči scény); neznámé jméno se připíše vypravěči i se jménem v textu.
 */
export function parseTurn(raw: string, characters: Character[], narrator: Narrator, narratorAliases: string[]): TurnEntry[] {
  const entries = parseSpeakerLines(raw, characters, narrator, narratorAliases, { unknownSpeaker: 'narrator' })
  if (!entries.length) throw new Error('AI nevrátila žádný text tahu.')
  return entries.map(e => ({ character: e.characterName, text: e.text }))
}

/**
 * Odpověď AI na přegenerování → text jedné repliky mluvčího `speaker` (celé jméno postavy, null = vypravěč).
 * Repliky jiných mluvčích se zahodí; nenajde‑li se žádná replika mluvčího, vezme se celá odpověď.
 */
export function parseRegenerated(raw: string, speaker: string | null, characters: Character[], narrator: Narrator, narratorAliases: string[]): string {
  const entries = parseTurn(raw, characters, narrator, narratorAliases)
  const own = entries.filter(e => e.character === speaker)
  const text = (own.length ? own : entries).map(e => e.text.trim()).filter(Boolean).join('\n\n')
  if (!text) throw new Error('AI nevrátila žádný text repliky.')
  return text
}
