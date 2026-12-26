/** Sestavení zpráv a převod odpovědí AI – čisté funkce (bez úložiště), aby šly testovat snapshotem */
import { formatTranscript, storyEntries, transcriptCutoff, type ChatMessage, type GenerationMaterial } from '@solo-rpg/module-sdk/server'
import { proseDocToMarkdown, remoteCharacterNote, type Character, type ProseDoc, type SceneMeta, type StoryEntry } from '@solo-rpg/shared'
import { secretHintList, type OpeningLength, type OpeningOutput, type SecretMode } from '../shared/index.js'

export interface OpeningPrompts {
  /** `prompts/opening.md` */
  system: string
  /** `prompts/secret-background.md` – připojí se k systémovému promptu, když se tajné pozadí tvoří nebo smí tvořit */
  secret: string
  /** `prompts/secret-decide.md` – připojí se navíc, když o tajném pozadí rozhoduje AI */
  decide: string
}

/** Konec dosavadního textu scény (má‑li scéna už nějaký text) */
export interface SceneText {
  text: string
  /** Začátek textu se vynechal (rozpočet) */
  omitted: boolean
}

/** Rozpočet pro konec dosavadního textu scény */
export const SCENE_TEXT_BUDGET_TOKENS = 1500
const PROSE_TAIL_CHARS = 5000

const LENGTH_TASK: Record<OpeningLength, string> = {
  short: 'Krátký úvod: jeden odstavec, zhruba 60–100 slov.',
  medium: 'Středně dlouhý úvod: 2–3 odstavce, zhruba 150–250 slov.',
  long: 'Delší úvod: 4–5 odstavců, zhruba 300–450 slov.',
}

/** Strop tokenů odpovědi podle délky (+ rezerva na tajné pozadí) */
export const MAX_TOKENS: Record<OpeningLength, number> = { short: 1000, medium: 1600, long: 2400 }
export const SECRET_EXTRA_TOKENS = 800

/** Oddělovač viditelného úvodu a tajného pozadí v odpovědi (`=== TAJNÉ POZADÍ ===`, tolerantní k formátování modelu) */
const SECRET_SEPARATOR = /^[ \t]*[=*#_\- \t]*TAJN[ÉE][ \t]+POZAD[ÍI][=*#_:\- \t]*$/imu
/**
 * Odpověď za oddělovačem, když AI tajné pozadí nevytvoří: `ŽÁDNÉ – důvod`. Jen velkými písmeny, aby se za ni
 * nepovažovalo pozadí, které náhodou začíná slovem „Žádné“.
 */
const NO_SECRET = /^[*_ \t]*[ŽZ][ÁA]DN[ÉE](?![\p{L}\p{N}])[*_ \t]*(?:[-–—:.][ \t]*)?([\s\S]*)$/u

function characterBlock(character: Character, scene: SceneMeta): string {
  const label = character.nickname === character.name ? character.name : `${character.nickname} (${character.name})`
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
    sections.push(`## Postavy ve scéně\n${characters.length ? characters.map(c => characterBlock(c, scene)).join('\n') : '- (žádné)'}`)
  }
  return sections.join('\n\n')
}

/** Konec přepisu hrané scény; null = scéna nemá žádnou repliku */
export function sceneTextFromEntries(entries: StoryEntry[], characters: Character[], narratorName: string, budgetTokens = SCENE_TEXT_BUDGET_TOKENS): SceneText | null {
  const story = storyEntries(entries)
  if (story.length === 0) return null
  const cutoff = transcriptCutoff(story.map(e => e.text), budgetTokens)
  return { text: formatTranscript(story.slice(cutoff), characters, narratorName), omitted: cutoff > 0 }
}

/** Konec textu prózy (obrázky vynechané); null = próza nemá text */
export function sceneTextFromProse(doc: ProseDoc | null, tailChars = PROSE_TAIL_CHARS): SceneText | null {
  if (!doc) return null
  const markdown = proseDocToMarkdown(doc, () => null).trim()
  if (!markdown) return null
  if (markdown.length <= tailChars) return { text: markdown, omitted: false }
  const tail = markdown.slice(-tailChars)
  const paragraph = tail.indexOf('\n\n')
  return { text: (paragraph >= 0 ? tail.slice(paragraph) : tail).trim(), omitted: true }
}

export interface OpeningMessagesOptions {
  length: OpeningLength
  /** Tajné pozadí: nevytvářet / nechat rozhodnout AI / vytvořit vždy */
  secret: SecretMode
  /** Hráčovy nápady pro tajné pozadí; použijí se, jen když se pozadí tvoří nebo smí tvořit */
  secretHints?: string
  sceneText: SceneText | null
  prompts: OpeningPrompts
}

export function buildOpeningMessages(material: GenerationMaterial, options: OpeningMessagesOptions): ChatMessage[] {
  const { scene } = material
  const sections = [material.briefMarkdown, material.sceneBriefMarkdown, material.contextMarkdown, material.memoryMarkdown, sceneMarkdown(material)]

  if (options.sceneText) {
    const note = options.sceneText.omitted ? '(začátek vynechán)\n\n' : ''
    sections.push(`## Dosavadní text scény (konec)\n${note}${options.sceneText.text}`)
  }
  const hints = options.secret !== 'off' ? secretHintList(options.secretHints ?? '') : []
  if (hints.length) sections.push(`## Nápady pro tajné pozadí (od hráče)\n${hints.map(h => `- ${h}`).join('\n')}`)

  const task = [
    options.sceneText ? 'Napiš úvod této scény tak, aby plynule navázal na její dosavadní text.' : 'Napiš úvod této scény.',
    LENGTH_TASK[options.length],
    scene.mode === 'play'
      ? 'Text bude replikou vypravěče na začátku hrané scény; hráč na něj odpoví jednáním svých postav.'
      : 'Scéna je psaná jako souvislá próza; text bude jejím úvodem.',
  ]
  if (options.secret === 'always' || (options.secret === 'auto' && hints.length > 0)) {
    task.push('Za oddělovač `=== TAJNÉ POZADÍ ===` připoj tajné pozadí scény.')
  } else if (options.secret === 'auto') {
    task.push('Rozhodni, jestli scéna tajné pozadí potřebuje. Za oddělovač `=== TAJNÉ POZADÍ ===` připoj buď tajné pozadí, nebo `ŽÁDNÉ – <krátký důvod>`.')
  }
  if (hints.length) task.push('Tajné pozadí postav na nápadech hráče (viz výše) a co jsi vybral, v úvodu neprozraď.')
  sections.push(`## Úkol\n${task.join('\n')}`)

  const system = [
    options.prompts.system.trim(),
    options.secret !== 'off' ? options.prompts.secret.trim() : '',
    // Nápady hráče znamenají, že tajné pozadí chce – o jeho potřebnosti se už nerozhoduje
    options.secret === 'auto' && !hints.length ? options.prompts.decide.trim() : '',
  ]
    .filter(Boolean)
    .join('\n\n')
  return [
    { role: 'system', content: system },
    { role: 'user', content: sections.filter(Boolean).join('\n\n') },
  ]
}

/**
 * Rozdělí odpověď na viditelný úvod a tajné pozadí; prázdný úvod je chyba (běh skončí jako `rejected`).
 * `ŽÁDNÉ – důvod` za oddělovačem znamená, že AI tajné pozadí vědomě nevytvořila.
 */
export function parseOpening(raw: string, wantSecret: boolean): OpeningOutput {
  const match = SECRET_SEPARATOR.exec(raw)
  const visible = (match ? raw.slice(0, match.index) : raw).trim().replace(/\n[-*_]{3,}$/, '').trim()
  if (!visible) throw new Error('AI nevrátila žádný text úvodu.')
  const secret = match ? raw.slice(match.index + match[0].length).trim() : ''
  if (!wantSecret || !secret) return { text: visible, secret: null, noSecretReason: null }
  const none = NO_SECRET.exec(secret)
  if (none) return { text: visible, secret: null, noSecretReason: none[1].trim().replace(/^[*_]+|[*_]+$/g, '').trim() }
  return { text: visible, secret, noSecretReason: null }
}

export function buildImagePromptMessages(material: GenerationMaterial, text: string, systemPrompt: string): ChatMessage[] {
  const { scene } = material
  const head = [`## Scéna: ${scene.title}`]
  if (scene.location) head.push(`Místo: ${scene.location}`)
  const sections = [material.briefMarkdown, material.sceneBriefMarkdown, head.join('\n'), `## Úvod scény\n${text.trim()}`, '## Úkol\nNapiš prompt pro Midjourney.']
  return [
    { role: 'system', content: systemPrompt.trim() },
    { role: 'user', content: sections.filter(Boolean).join('\n\n') },
  ]
}

/** Prompt obrázku bez obalu, který modely rády přidávají (blok kódu, uvozovky) */
export function parseImagePrompt(raw: string): string {
  const prompt = raw
    .trim()
    .replace(/^```[a-z]*\n?|\n?```$/g, '')
    .trim()
    .replace(/^["„“'](.*)["“”']$/s, '$1')
    .trim()
  if (!prompt) throw new Error('AI nevrátila žádný prompt obrázku.')
  return prompt
}
