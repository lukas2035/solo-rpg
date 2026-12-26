/** Sestavení zpráv a převod odpovědí AI – čisté funkce (bez úložiště), aby šly testovat snapshotem */
import { formatTranscript, storyEntries, transcriptCutoff, type ChatMessage, type GenerationMaterial } from '@solo-rpg/module-sdk/server'
import { proseDocToMarkdown, remoteCharacterNote, type Character, type ProseDoc, type SceneMeta, type StoryEntry } from '@solo-rpg/shared'
import { z } from 'zod'
import type { TableSize } from '../shared/index.js'

/** Konec dosavadního textu scény (má‑li scéna už nějaký text) */
export interface SceneText {
  text: string
  /** Začátek textu se vynechal (rozpočet) */
  omitted: boolean
  /** Hráč zvolil celou scénu – text se neořezává */
  whole?: boolean
}

/** Rozpočet pro konec dosavadního textu scény */
export const SCENE_TEXT_BUDGET_TOKENS = 1500
/** Rozpočet pro konec prózy (znaky) */
export const PROSE_TAIL_CHARS = 5000

/** Strop tokenů odpovědi */
export const TABLE_MAX_TOKENS: Record<TableSize, number> = { 6: 800, 10: 1200, 20: 2200 }
export const INTERPRET_MAX_TOKENS = 1000

function characterBlock(character: Character, scene: SceneMeta, markPlayer = false): string {
  const name = character.nickname === character.name ? character.name : `${character.nickname} (${character.name})`
  const label = markPlayer && character.player ? `${name} – postava hráče` : name
  const remote = remoteCharacterNote(scene, character.name)
  const notes = character.notes.trim()
  return notes ? `- **${label}**${remote}\n${notes.split('\n').map(l => `  ${l}`).join('\n')}` : `- **${label}**${remote}`
}

/** Název, místo (se stavem), popis a postavy scény */
export function sceneMarkdown(material: GenerationMaterial): string {
  const { scene, detail } = material
  const lines = [`## Scéna: ${scene.title}`]
  if (scene.location) {
    lines.push(`Místo: ${scene.location}`)
    const location = detail.locations.find(l => l.title === scene.location)
    if (location?.state.trim()) lines.push(`Stav místa:\n${location.state.trim()}`)
  }
  lines.push(scene.description.trim() ? `Popis scény:\n${scene.description.trim()}` : '(scéna nemá popis)')
  const sections = [lines.join('\n')]

  const characters = scene.characters
    .map(name => detail.setup.characters.find(c => c.name === name))
    .filter((c): c is Character => c !== undefined)
  if (scene.mode === 'play') {
    const ai = characters.filter(c => scene.aiCharacters.includes(c.name))
    const player = characters.filter(c => !scene.aiCharacters.includes(c.name))
    sections.push(`## Postavy hráče (za ty nemluv ani nejednej)\n${player.length ? player.map(c => characterBlock(c, scene)).join('\n') : '- (žádné)'}`)
    if (ai.length) sections.push(`## Další postavy ve scéně\n${ai.map(c => characterBlock(c, scene)).join('\n')}`)
  } else {
    // Próza repliky nerozděluje – postavu hráče určuje jen `Character.player`
    sections.push(`## Postavy ve scéně\n${characters.length ? characters.map(c => characterBlock(c, scene, true)).join('\n') : '- (žádné)'}`)
  }
  return sections.join('\n\n')
}

/** Konec textu prózy (obrázky vynechané, začátek uříznutý na hranici odstavce); null = próza nemá text */
export function sceneTextFromProse(doc: ProseDoc | null, tailChars = PROSE_TAIL_CHARS): SceneText | null {
  if (!doc) return null
  const markdown = proseDocToMarkdown(doc, () => null).trim()
  if (!markdown) return null
  if (markdown.length <= tailChars) return { text: markdown, omitted: false }
  const tail = markdown.slice(-tailChars)
  const paragraph = tail.indexOf('\n\n')
  return { text: (paragraph >= 0 ? tail.slice(paragraph) : tail).trim(), omitted: true }
}

/** Konec přepisu hrané scény; null = scéna nemá žádnou repliku */
export function sceneTextFromEntries(entries: StoryEntry[], characters: Character[], narratorName: string, budgetTokens = SCENE_TEXT_BUDGET_TOKENS): SceneText | null {
  const story = storyEntries(entries)
  if (story.length === 0) return null
  const cutoff = transcriptCutoff(story.map(e => e.text), budgetTokens)
  return { text: formatTranscript(story.slice(cutoff), characters, narratorName), omitted: cutoff > 0 }
}

function sceneTextSection(sceneText: SceneText | null): string {
  if (!sceneText) return ''
  if (sceneText.whole) return `## Dosavadní text scény (celý)\n${sceneText.text}`
  return `## Dosavadní text scény (konec)\n${sceneText.omitted ? '(začátek vynechán)\n\n' : ''}${sceneText.text}`
}

export interface TableMessagesOptions {
  prompt: string
  size: TableSize
  hidden: boolean
  sceneText: SceneText | null
  /** `prompts/table.md` */
  system: string
}

export function buildTableMessages(material: GenerationMaterial, options: TableMessagesOptions): ChatMessage[] {
  const task = [
    `Vyrob tabulku s přesně ${options.size} možnostmi – odpovědmi na otázku výše.`,
    options.hidden
      ? 'Tabulka je skrytá: hráč ji neuvidí, uvidí jen vyprávění výsledku. Možnosti mohou obsahovat i to, co postavy zatím nepoznají.'
      : 'Tabulku uvidí hráč celou – žádná možnost nesmí prozradit nic, co postavy nemohou vědět.',
    `Vrať jen JSON pole ${options.size} řetězců.`,
  ]
  const sections = [
    material.briefMarkdown,
    material.sceneBriefMarkdown,
    material.contextMarkdown,
    material.memoryMarkdown,
    sceneMarkdown(material),
    sceneTextSection(options.sceneText),
    `## Otázka\n${options.prompt.trim()}`,
    `## Úkol\n${task.join('\n')}`,
  ]
  return [
    { role: 'system', content: options.system.trim() },
    { role: 'user', content: sections.filter(Boolean).join('\n\n') },
  ]
}

const NUMBERING = /^\s*(?:\d{1,2}[.):]|[-*•])\s+/
const RowsSchema = z.array(z.string())

function rowsFromJson(text: string): string[] | null {
  const start = text.indexOf('[')
  const end = text.lastIndexOf(']')
  if (start < 0 || end <= start) return null
  try {
    const parsed = RowsSchema.safeParse(JSON.parse(text.slice(start, end + 1)))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

/** Záložní cesta: model vrátil očíslovaný seznam místo JSON */
function rowsFromList(text: string): string[] {
  return text
    .split('\n')
    .filter(line => NUMBERING.test(line))
    .map(line => line.replace(NUMBERING, ''))
}

/** Řádky tabulky z odpovědi; jiný počet než `size` je chyba (běh skončí jako `rejected`) */
export function parseTable(raw: string, size: TableSize): string[] {
  const text = raw.trim().replace(/^```[a-z]*\n?|\n?```$/g, '')
  const rows = (rowsFromJson(text) ?? rowsFromList(text)).map(row => row.replace(NUMBERING, '').trim()).filter(Boolean)
  if (rows.length !== size) throw new Error(`AI vrátila ${rows.length} možností místo ${size}.`)
  return rows
}

export interface InterpretMessagesOptions {
  prompt: string
  size: TableSize
  roll: number
  row: string
  hidden: boolean
  /** Název položky skryté paměti s výsledkem (jen skrytá tabulka) */
  memoryTitle: string | null
  sceneText: SceneText | null
  /** `prompts/interpret.md` */
  system: string
}

export function buildInterpretMessages(material: GenerationMaterial, options: InterpretMessagesOptions): ChatMessage[] {
  const result = [`Otázka hráče: ${options.prompt.trim()}`, `Na tabulce ${options.size} možností padlo číslo ${options.roll}:`, options.row.trim()]
  if (options.hidden) {
    result.push(
      '',
      `Výsledek je skrytý${options.memoryTitle ? ` (v části „Co ví jen vypravěč“ pod nadpisem „${options.memoryTitle}“)` : ''} – hráč ho nezná a uvidí jen tvé vyprávění.`,
    )
  }
  const task = [
    material.scene.mode === 'play'
      ? 'Vylož výsledek hodu: napiš repliku vypravěče, co postavy v tuto chvíli vnímají. Plynule navaž na dosavadní text scény.'
      : 'Vylož výsledek hodu: scéna je psaná jako souvislá próza a výklad bude jejím dalším textem. Napiš, co postavy v tuto chvíli vnímají, a plynule navaž na dosavadní text – stejný styl, vypravěčská osoba i čas.',
    options.hidden ? 'Neprozraď víc, než mohou postavy samy poznat.' : 'Hráč výsledek zná – rozveď ho do živého vyprávění.',
  ]
  const sections = [
    material.briefMarkdown,
    material.sceneBriefMarkdown,
    material.contextMarkdown,
    material.memoryMarkdown,
    sceneMarkdown(material),
    sceneTextSection(options.sceneText),
    `## Výsledek hodu\n${result.join('\n')}`,
    `## Úkol\n${task.join('\n')}`,
  ]
  return [
    { role: 'system', content: options.system.trim() },
    { role: 'user', content: sections.filter(Boolean).join('\n\n') },
  ]
}

export function parseInterpretation(raw: string): string {
  const text = raw.trim().replace(/^```[a-z]*\n?|\n?```$/g, '').trim()
  if (!text) throw new Error('AI nevrátila žádný výklad.')
  return text
}

/** Obsah položky skryté paměti se skrytým hodem */
export function hiddenRollMarkdown(prompt: string, size: TableSize, roll: number, row: string): string {
  return `Na otázku „${prompt.trim()}“ padlo na tabulce ${size} možností číslo ${roll}:\n${row.trim()}`
}
