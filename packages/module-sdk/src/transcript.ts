/**
 * Přepis scény pro AI a parsování odpovědí ve tvaru `Jméno: text` – sdílí ho vestavěný vypravěč jádra
 * (`solo-rpg-be/src/ai/scenePrompt.ts` re‑exportuje) i generátory modulů.
 */
import type { Character, Narrator, StoryEntry } from '@solo-rpg/shared'

/** Jen repliky příběhu – záznamy typu `prompt` (jednorázové pokyny pro AI) ani změny pozadí do přepisu nepatří */
export const storyEntries = (entries: StoryEntry[]) => entries.filter(e => !e.kind)

const normalize = (s: string) => s.trim().toLocaleLowerCase('cs')

/** Zobrazované jméno mluvčího – stejné jako v exportu do schránky (nickname postavy / název vypravěče kampaně) */
function speakerLabel(entry: StoryEntry, characters: Character[], narratorName: string): string {
  if (entry.characterName === null) return narratorName
  const character = characters.find(c => c.name === entry.characterName)
  return character?.nickname ?? entry.characterName
}

/** Průběh scény ve stejném formátu jako tlačítko „Zkopírovat příběh jako Markdown“ */
export function formatTranscript(entries: StoryEntry[], characters: Character[], narratorName: string): string {
  return storyEntries(entries)
    .map(entry => `**${speakerLabel(entry, characters, narratorName)}**:${entry.markdown ? '\n' : ' '}${entry.text}`)
    .join('\n\n')
}

/** Obecná označení vypravěče, která model může použít místo jeho jména */
const GENERIC_NARRATOR_NAMES = ['narrator', 'vypravěč', 'vypravec', 'gm', 'game master', 'dm', 'storyteller']
/** Řádek `Jméno: text`, volitelně s tučným jménem – `**Jméno**: text` (jako v přepisu) i `**Jméno:** text` */
const SPEAKER_LINE = /^\s*(?:\*\*)?\s*([^:*\n]{1,80}?)\s*(?:\*\*)?\s*:\s*(?:\*\*)?\s*(.*)$/

/** Odstraní z textu repliky zbylé značky tučného písma na okrajích (`** text`, `text**`) */
const stripBoldEdges = (text: string) => text.replace(/^\s*(?:\*\*|__)\s*/, '').replace(/\s*(?:\*\*|__)\s*$/, '').trim()

interface ParsedLine {
  characterName: string | null
  narratorName: string | null
  lines: string[]
}

export interface ParseSpeakerLinesOptions {
  /** Ostatní vypravěči hry (mimo `narrator`) – jejich řádky se uloží pod jejich jménem, ne pod aktuálního vypravěče */
  otherNarrators?: Narrator[]
  /**
   * Co s řádkem `Jméno: text`, kde jméno neodpovídá žádné postavě ani vypravěči:
   * - `narrator` (AI odpověď): připsat vypravěči, jméno zůstane v textu (`Jméno: text`)
   * - `bold-character` (import přepisu): tučné `**Jméno**:` = nová (dočasná) postava s tímto jménem, netučné = pokračování textu
   */
  unknownSpeaker?: 'narrator' | 'bold-character'
  /**
   * Vlastní párování jména na postavu (místo výchozího: celé jméno, pak nickname). `null` = neznámé jméno,
   * `'ambiguous'` = odpovídá více postavám – řádek se zpracuje jako neznámý a jméno se nahlásí přes `onAmbiguous`.
   */
  matchCharacter?: (name: string) => Character | 'ambiguous' | null
  onAmbiguous?: (name: string) => void
}

/**
 * Převede text ve tvaru řádků `Jméno: text` (volitelně `**Jméno**:` / `**Jméno:**`) na záznamy scény. Známí mluvčí =
 * vypravěč (jméno, obecná označení i `narratorAliases` – název vypravěče kampaně a jména předchozích vypravěčů ze scény,
 * vždy se uloží pod aktuálního), další vypravěči hry (`otherNarrators`) a postavy scény (celé jméno i nickname). Text před prvním mluvčím
 * a řádky bez mluvčího navazují na předchozí záznam (víceřádkový markdown). Neznámé jméno viz `unknownSpeaker`.
 */
export function parseSpeakerLines(raw: string, characters: Character[], narrator: Narrator, narratorAliases: string[] = [], options: ParseSpeakerLinesOptions = {}): StoryEntry[] {
  const unknownSpeaker = options.unknownSpeaker ?? 'narrator'
  // Občas model obalí odpověď do bloku kódu
  const text = raw.replace(/^\s*```[a-z]*\s*\n?/i, '').replace(/\n?```\s*$/, '').trim()
  const parsed: ParsedLine[] = []
  const narratorKeys = new Set([narrator.name, ...narratorAliases, ...GENERIC_NARRATOR_NAMES].map(normalize))
  const otherNarrators = (options.otherNarrators ?? []).filter(n => n.name !== narrator.name)

  const resolveSpeaker = (name: string): { characterName: string | null; narratorName: string | null } | null => {
    const key = normalize(name)
    if (narratorKeys.has(key)) return { characterName: null, narratorName: narrator.name }
    const character = options.matchCharacter
      ? options.matchCharacter(name)
      : characters.find(c => normalize(c.name) === key) ?? characters.find(c => normalize(c.nickname) === key) ?? null
    if (character === 'ambiguous') {
      options.onAmbiguous?.(name.trim())
      return null
    }
    if (character) return { characterName: character.name, narratorName: null }
    const other = otherNarrators.find(n => normalize(n.name) === key)
    return other ? { characterName: null, narratorName: other.name } : null
  }

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trimEnd()
    const match = line.match(SPEAKER_LINE)
    if (match) {
      const speaker = resolveSpeaker(match[1])
      if (speaker) {
        parsed.push({ ...speaker, lines: [stripBoldEdges(match[2])] })
        continue
      }
      // Neznámý mluvčí (např. nová NPC); delší „jméno“ je spíš věta s dvojtečkou
      const name = match[1].trim()
      const looksLikeName = name.split(/\s+/).length <= 3 && !/["„“]/.test(name)
      if (looksLikeName && unknownSpeaker === 'narrator') {
        // → vypravěč, jméno zůstane v textu
        parsed.push({ characterName: null, narratorName: narrator.name, lines: [`${name}: ${stripBoldEdges(match[2])}`] })
        continue
      }
      if (looksLikeName && unknownSpeaker === 'bold-character' && line.trimStart().startsWith('**')) {
        parsed.push({ characterName: name, narratorName: null, lines: [stripBoldEdges(match[2])] })
        continue
      }
    }
    if (!line.trim()) {
      // Prázdný řádek = odstavec uvnitř víceřádkového záznamu
      if (parsed.length && parsed[parsed.length - 1].lines[parsed[parsed.length - 1].lines.length - 1] !== '') parsed[parsed.length - 1].lines.push('')
      continue
    }
    if (parsed.length) parsed[parsed.length - 1].lines.push(line.trim())
    else parsed.push({ characterName: null, narratorName: narrator.name, lines: [line.trim()] })
  }

  const base = Date.now()
  return parsed
    .map(p => ({ ...p, text: p.lines.join('\n').trim() }))
    .filter(p => p.text)
    .map((p, index) => ({
      id: `${base + index}`,
      characterName: p.characterName,
      narratorName: p.characterName === null ? p.narratorName : undefined,
      text: p.text,
      timestamp: base + index,
      markdown: p.text.includes('\n') ? true : undefined,
    }))
}
