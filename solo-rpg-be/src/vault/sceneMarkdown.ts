import type { StoryEntry } from '@solo-rpg/shared'

/**
 * Formát scény v Markdownu (čitelný a editovatelný v Obsidianu):
 *
 * <!-- entry id="1700000000000" ts="1700000000000" -->
 * **[[Aria]]**: Jednořádková replika postavy.
 *
 * <!-- entry id="1700000000001" ts="1700000000001" -->
 * **[[Kronikář]]**:
 * Víceřádkový markdown vypravěče
 * pokračuje na dalších řádcích.
 *
 * Postavy jsou wikilinky na soubory v `characters/` (celé jméno) s aliasem = nickname,
 * vypravěči jsou wikilinky na soubory v `narrators/` s aliasem = název vypravěče kampaně
 * (`**[[Seduction|DM]]**:` – v Obsidianu se zobrazí jednotně „DM“). Záznam vypravěče bez souboru
 * (`**<název vypravěče kampaně>**:`, starý zápis `**DM**:` / `**Vypravěč**:`) se čte jako vypravěč bez jména.
 * Text za dvojtečkou na téže řádce = jednořádkový záznam, text od nové řádky = markdown.
 *
 * Další atributy markeru: `kind="prompt"` (jednorázový prompt hráče pro AI, hlavička `**Prompt AI**:`),
 * `ai="1"` (text vygenerovala AI), `prompt="<id>"` (id promptu, podle kterého AI psala),
 * `kind="background"` (změna obrázku na pozadí scény, hlavička `**Pozadí**:` a za ní odkaz na obrázek).
 */

const ENTRY_MARKER = /<!--\s*entry\s+([^>]*?)\s*-->/g
const ATTR = /(\w+)="([^"]*)"/g
const SPEAKER_LINE = /^\*\*(?:\[\[([^\]]+?)(?:\|[^\]]*)?\]\]|([^*\n]+?))\*\*:(?:[ \t]+|(?=\n)|$)/
/** Začátek řádku s mluvčím kdekoli v textu – pro záznamy dopsané ručně bez markeru */
const SPEAKER_LINE_GLOBAL = /^\*\*(?:\[\[[^\]]+?\]\]|[^*\n]+?)\*\*:/gm
/** Hlavička vypravěče bez souboru; `DM` je historický zápis */
const NARRATOR_FALLBACK = 'Vypravěč'
const LEGACY_NARRATOR_NAMES = new Set(['DM', NARRATOR_FALLBACK])
/** Hlavička záznamu typu prompt (jen pro čitelnost v Obsidianu; rozhoduje atribut `kind`) */
const PROMPT_LABEL = 'Prompt AI'
/** Hlavička záznamu typu background (změna pozadí scény); text záznamu je odkaz na obrázek */
const BACKGROUND_LABEL = 'Pozadí'

/** Známí mluvčí scény: celá jména + nicknamy postav, jména vypravěčů a název vypravěče kampaně */
export interface SceneSpeakers {
  characters: Iterable<string>
  narrators: Iterable<string>
  /** Název vypravěče kampaně – prostá hlavička `**Název**:` je záznam vypravěče bez souboru */
  narratorAlias?: string
}

function escapeSpeaker(name: string): string {
  return name.replace(/[[\]|*]/g, '')
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Hlavička mluvčího-postavy: `**[[Celé jméno|nick]]**:` (alias jen pokud se liší od jména) */
export function speakerLink(name: string, nickname?: string): string {
  const safeName = escapeSpeaker(name)
  const alias = nickname ? escapeSpeaker(nickname) : ''
  return alias && alias !== safeName ? `**[[${safeName}|${alias}]]**:` : `**[[${safeName}]]**:`
}

/** Přepíše ve scéně hlavičky mluvčího jedné postavy (přejmenování / změna nicku). Vrací null bez změny. */
export function renameSpeaker(body: string, oldName: string, newName: string, newNickname: string): string | null {
  const pattern = new RegExp(`\\*\\*\\[\\[${escapeRegExp(escapeSpeaker(oldName))}(?:\\|[^\\]]*)?\\]\\]\\*\\*:`, 'g')
  if (!pattern.test(body)) return null
  return body.replace(pattern, speakerLink(newName, newNickname))
}

/**
 * Přepíše ve scéně hlavičky vypravěčů na nový název vypravěče kampaně: alias wikilinků vypravěčů se soubory
 * i prostou hlavičku vypravěče bez souboru (`**Starý název**:` hned za markerem záznamu). Vrací null bez změny.
 */
export function renameNarratorAlias(body: string, narratorNames: Iterable<string>, oldAlias: string, newAlias: string): string | null {
  let next = body
  for (const name of narratorNames) next = renameSpeaker(next, name, name, newAlias) ?? next
  const plain = new RegExp(`(<!--\\s*entry\\s[^>]*-->\\r?\\n)\\*\\*${escapeRegExp(escapeSpeaker(oldAlias))}\\*\\*:`, 'g')
  next = next.replace(plain, (_, marker: string) => `${marker}**${escapeSpeaker(newAlias)}**:`)
  return next === body ? null : next
}

export function serializeEntries(entries: StoryEntry[], nicknames: ReadonlyMap<string, string> = new Map(), narratorAlias?: string): string {
  return entries
    .map(entry => {
      const speaker = entry.kind === 'prompt'
        ? `**${PROMPT_LABEL}**:`
        : entry.kind === 'background'
          ? `**${BACKGROUND_LABEL}**:`
        : entry.characterName !== null
          ? speakerLink(entry.characterName, nicknames.get(entry.characterName))
          : entry.narratorName
            ? speakerLink(entry.narratorName, narratorAlias)
            : `**${narratorAlias ? escapeSpeaker(narratorAlias) : NARRATOR_FALLBACK}**:`
      const text = entry.text.trim()
      // Víceřádkový text musí začínat na nové řádce, jinak by se při čtení rozpadl na více záznamů
      const separator = entry.markdown || text.includes('\n') ? '\n' : ' '
      const attrs = [`id="${entry.id}"`, `ts="${entry.timestamp}"`]
      if (entry.kind) attrs.push(`kind="${entry.kind}"`)
      if (entry.ai) attrs.push('ai="1"')
      if (entry.promptId) attrs.push(`prompt="${entry.promptId.replace(/"/g, '')}"`)
      return `<!-- entry ${attrs.join(' ')} -->\n${speaker}${separator}${text}`
    })
    .join('\n\n')
    .concat(entries.length ? '\n' : '')
}

export function parseEntries(body: string, known: SceneSpeakers = { characters: [], narrators: [] }): StoryEntry[] {
  const entries: StoryEntry[] = []
  const markers = [...body.matchAll(ENTRY_MARKER)]
  const characters = new Set(known.characters)
  const narrators = new Set(known.narrators)
  const unnamedNarrators = new Set(known.narratorAlias ? [...LEGACY_NARRATOR_NAMES, known.narratorAlias] : LEGACY_NARRATOR_NAMES)
  const speakers = new Set([...unnamedNarrators, ...narrators, ...characters])
  let generated = 0

  const pushSingle = (attrs: Record<string, string>, chunk: string) => {
    const trimmed = chunk.trim()
    if (!trimmed) return
    const fallbackTs = Date.now() + generated++
    const timestamp = Number(attrs.ts)
    const base = {
      id: attrs.id || `md-${fallbackTs}`,
      timestamp: Number.isFinite(timestamp) && timestamp > 0 ? timestamp : fallbackTs,
    }
    if (attrs.kind === 'prompt' || attrs.kind === 'background') {
      // Prompt pro AI / změna pozadí: hlavička je jen popisek, mluvčího nemá
      const match = trimmed.match(SPEAKER_LINE)
      const text = (match ? trimmed.slice(match[0].length) : trimmed).replace(/^\n/, '').trim()
      if (attrs.kind === 'background') entries.push({ ...base, characterName: null, narratorName: null, text, kind: 'background' })
      else entries.push({ ...base, characterName: null, narratorName: null, text, timestamp: base.timestamp, kind: 'prompt', markdown: text.includes('\n') || undefined })
      return
    }
    const parsed = parseSpeaker(trimmed, characters, narrators, unnamedNarrators)
    entries.push({
      ...base,
      characterName: parsed.characterName,
      narratorName: parsed.characterName === null ? parsed.narratorName : undefined,
      text: parsed.text,
      markdown: parsed.markdown || undefined,
      ai: attrs.ai === '1' || attrs.ai === 'true' || undefined,
      promptId: attrs.prompt || undefined,
    })
  }

  /** Jeden blok za markerem může obsahovat další ručně dopsané záznamy `**Jméno**:` – rozdělíme je. */
  const pushChunk = (attrs: Record<string, string>, chunk: string) => {
    const trimmed = chunk.trim()
    if (!trimmed) return
    // Prompt pro AI se nedělí – může obsahovat libovolný markdown včetně tučných hlaviček; změna pozadí je jen odkaz
    if (attrs.kind === 'prompt' || attrs.kind === 'background') {
      pushSingle(attrs, trimmed)
      return
    }
    // Wikilink dělí vždy; prosté `**Text**:` jen pokud jde o známého mluvčího (jinak je to jen tučný text)
    const starts = [...trimmed.matchAll(SPEAKER_LINE_GLOBAL)]
      .filter(m => m.index === 0 || m[0].includes('[[') || speakers.has(m[0].slice(2, -3).trim()))
      .map(m => m.index ?? 0)
    // Úvodní text bez hlavičky mluvčího je také samostatný záznam
    if (starts[0] !== 0) starts.unshift(0)
    starts.forEach((start, i) => {
      const end = starts[i + 1] ?? trimmed.length
      pushSingle(i === 0 ? attrs : {}, trimmed.slice(start, end))
    })
  }

  // Text před prvním markerem (např. ručně dopsaný v Obsidianu)
  const leading = body.slice(0, markers[0]?.index ?? body.length)
  pushChunk({}, leading)

  markers.forEach((marker, i) => {
    const start = (marker.index ?? 0) + marker[0].length
    const end = markers[i + 1]?.index ?? body.length
    const attrs: Record<string, string> = {}
    for (const m of marker[1].matchAll(ATTR)) attrs[m[1]] = m[2]
    pushChunk(attrs, body.slice(start, end))
  })

  return entries
}

interface ParsedSpeaker {
  characterName: string | null
  narratorName: string | null
  text: string
  markdown: boolean
}

function parseSpeaker(chunk: string, characters: ReadonlySet<string>, narrators: ReadonlySet<string>, unnamedNarrators: ReadonlySet<string>): ParsedSpeaker {
  const match = chunk.match(SPEAKER_LINE)
  if (!match) {
    // Bez hlavičky mluvčího – bereme jako text vypravěče
    return { characterName: null, narratorName: null, text: chunk, markdown: chunk.includes('\n') }
  }
  const linked = match[1]
  const plain = match[2]
  const rest = chunk.slice(match[0].length)
  const text = rest.replace(/^\n/, '').trim()
  const markdown = rest.startsWith('\n') || text.includes('\n')

  const name = (linked ?? plain ?? '').trim()
  // Wikilink na vypravěče (pokud stejné jméno nemá i postava); prosté jméno vypravěče, název vypravěče kampaně nebo starý zápis `DM`
  if (narrators.has(name) && !characters.has(name)) return { characterName: null, narratorName: name, text, markdown }
  if (!linked && unnamedNarrators.has(name)) return { characterName: null, narratorName: null, text, markdown }
  return { characterName: name, narratorName: null, text, markdown }
}
