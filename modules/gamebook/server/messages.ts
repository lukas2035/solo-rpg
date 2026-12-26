/**
 * Sestavení zpráv pro AI (docs/TASK_MODULE_GAMEBOOK.md §8.1) – čisté funkce bez úložiště.
 * Stálé bloky jdou první (providery umí společný začátek zprávy levněji zopakovat), proměnlivé na konec.
 * Číslo hodu, šance ani procenta se AI nikdy neposílají.
 */
import { playerCharacterTest } from '@solo-rpg/module-sdk'
import { estimateTokens, transcriptCutoff, type ChatMessage, type GenerationMaterial } from '@solo-rpg/module-sdk/server'
import { proseDocToMarkdown, remoteCharacterNote, type Character, type GraphSnapshot, type ProseDoc, type SceneMeta } from '@solo-rpg/shared'
import { DIFFICULTY_LABEL, type Choice, type ChoiceCount, type Decision, type GamebookSettings, type Length, type Risk } from '../shared/index.js'

/** Strop odpovědi; rezerva počítá s variantami a s modely, které před odpovědí uvažují */
export const MAX_TOKENS: Record<Length, number> = { short: 1200, medium: 2000, long: 3000 }
export const CHOICES_MAX_TOKENS = 1000
export const MAX_PAST_DECISIONS = 30

const LENGTH_TEXT: Record<Length, string> = {
  short: 'Text příběhu má zhruba 80–150 slov.',
  medium: 'Text příběhu má zhruba 150–300 slov.',
  long: 'Text příběhu má zhruba 300–500 slov.',
}

const RISK_TEXT: Record<Risk, string> = {
  rare: 'Riskantní varianty nabízej zřídka: většina je bez rizika, obtížnost dej nejvýš jedné, a jen když o něco jde.',
  balanced: 'Varianty bez rizika a riskantní nabízej zhruba půl na půl.',
  often: 'Riskantní varianty nabízej často: většina má mít obtížnost, i střední a těžkou.',
}

const countText = (count: ChoiceCount) => (count === 'auto' ? 'Nabídni 2–5 variant podle toho, co situace dovoluje.' : `Nabídni přesně ${count} ${count < 5 ? 'varianty' : 'variant'}.`)

export interface SceneText {
  text: string
  /** Začátek scény se do rozpočtu nevešel */
  omitted: boolean
}

const IMAGE = /!\[[^\]]*\]\([^)]*\)(?:\s*<!--[^>]*-->)?/g

/** Text scény bez obrázků; prázdný řetězec = scéna text nemá */
export function proseText(doc: ProseDoc | null): string {
  if (!doc) return ''
  return proseDocToMarkdown(doc, () => null).replace(IMAGE, '').replace(/\n[ \t]*(?:\n[ \t]*)+/g, '\n\n').trim()
}

/** Konec textu scény do rozpočtu, řez na odstavci; příliš dlouhý poslední odstavec se zkrátí zepředu */
export function sceneText(doc: ProseDoc | null, budgetTokens: number): SceneText | null {
  const full = proseText(doc)
  if (!full) return null
  const paragraphs = full.split('\n\n')
  const cutoff = transcriptCutoff(paragraphs, budgetTokens)
  if (cutoff === 0) return { text: full, omitted: false }
  if (cutoff < paragraphs.length) return { text: paragraphs.slice(cutoff).join('\n\n'), omitted: true }
  const last = paragraphs[paragraphs.length - 1]
  const chars = Math.floor(last.length * (budgetTokens / estimateTokens(last)))
  return { text: `…${last.slice(-chars)}`, omitted: true }
}

function characterBlock(character: Character, scene: SceneMeta): string {
  const label = character.nickname === character.name ? character.name : `${character.nickname} (${character.name})`
  const remote = remoteCharacterNote(scene, character.name)
  const notes = character.notes.trim()
  return notes ? `- **${label}**${remote}\n${notes.split('\n').map(l => `  ${l}`).join('\n')}` : `- **${label}**${remote}`
}

function sceneSections(material: GenerationMaterial, graph: GraphSnapshot): string[] {
  const { scene, detail } = material
  const lines = [`## Scéna: ${scene.title}`]
  if (scene.location) {
    lines.push(`Místo: ${scene.location}`)
    const state = detail.locations.find(l => l.title === scene.location)?.state.trim()
    if (state) lines.push(`Stav místa:\n${state}`)
  }
  if (scene.description.trim()) lines.push(`Popis scény:\n${scene.description.trim()}`)
  const sections = [lines.join('\n')]

  const characters = scene.characters.map(name => detail.setup.characters.find(c => c.name === name)).filter((c): c is Character => c !== undefined)
  const isPlayer = playerCharacterTest(graph, scene.aiCharacters)
  const players = characters.filter(c => {
    const entity = graph.entities.find(e => e.kind === 'character' && e.name.toLocaleLowerCase('cs') === c.name.toLocaleLowerCase('cs'))
    return entity ? isPlayer(entity) : c.player
  })
  const others = characters.filter(c => !players.includes(c))
  if (players.length) sections.push(`## Postava hráče (o jejích činech rozhoduje hráč)\n${players.map(c => characterBlock(c, scene)).join('\n')}`)
  if (others.length) sections.push(`## Další postavy ve scéně\n${others.map(c => characterBlock(c, scene)).join('\n')}`)
  return sections
}

const resultText = (decision: Decision) => (decision.success === null ? 'bez hodu' : decision.success ? 'ÚSPĚCH' : 'NEÚSPĚCH')

export interface TurnMessagesInput {
  /** Obsah `prompts/turn.md` */
  system: string
  settings: GamebookSettings
  graph: GraphSnapshot
  sceneText: SceneText | null
  /** Volby předchozích tahů od nejstarší (bez té, na kterou se navazuje) */
  pastDecisions: Decision[]
  task:
    | { kind: 'opening'; instruction: string }
    | { kind: 'continue'; decision: Decision; instruction: string }
    /** `replaced` = varianty, místo kterých chce hráč jiné */
    | { kind: 'choices'; replaced: Choice[] }
}

export function buildTurnMessages(material: GenerationMaterial, input: TurnMessagesInput): ChatMessage[] {
  const { settings, task } = input
  const sections = [material.briefMarkdown, material.sceneBriefMarkdown, material.contextMarkdown, material.memoryMarkdown, ...sceneSections(material, input.graph)]

  if (input.sceneText) {
    if (input.sceneText.omitted && input.pastDecisions.length) {
      const past = input.pastDecisions.slice(-MAX_PAST_DECISIONS)
      sections.push(`## Dřívější volby hráče\n${past.map(d => `- ${d.text}${d.success === null ? '' : ` → ${d.success ? 'úspěch' : 'neúspěch'}`}`).join('\n')}`)
    }
    sections.push(`## Dosavadní text scény\n${input.sceneText.omitted ? '(začátek vynechán)\n\n' : ''}${input.sceneText.text}`)
  }

  const todo: string[] = []
  if (task.kind === 'opening') {
    todo.push(
      input.sceneText
        ? 'Scéna začíná. Navaž na dosavadní text, uveď situaci podle zadání scény a skonči první volbou hráče.'
        : 'Scéna začíná. Napiš její úvod podle zadání scény: kde jsme, co se děje a o co jde. Skonči první volbou hráče.',
    )
  } else if (task.kind === 'continue') {
    sections.push(`## Volba hráče\nHráč zvolil: ${task.decision.text}\nVýsledek: ${resultText(task.decision)}`)
    todo.push('Napiš pokračování: co se stalo po této volbě s tímto výsledkem. Potom nabídni nové varianty.')
  } else {
    todo.push('Text příběhu tentokrát nepiš. Vrať jen oddělovač a varianty, jak může hráč pokračovat z místa, kde dosavadní text končí.')
    if (task.replaced.length) todo.push(`Hráč chce jiné varianty než tyto:\n${task.replaced.map(c => `- [${DIFFICULTY_LABEL[c.difficulty]}] ${c.text}`).join('\n')}`)
  }
  if (task.kind !== 'choices' && task.instruction.trim()) todo.push(`Pokyn hráče pro tento krok (má přednost):\n${task.instruction.trim()}`)
  sections.push(`## Úkol\n${todo.join('\n\n')}`)

  const system = [
    input.system.trim(),
    `## Nastavení hráče\n- ${LENGTH_TEXT[settings.length]}\n- ${countText(settings.choiceCount)}\n- ${RISK_TEXT[settings.risk]}`,
    settings.extraPrompt.trim() ? `## Doplněk promptu\n${settings.extraPrompt.trim()}` : '',
    material.scene.adult && settings.adultPrompt.trim() ? `## Doplněk pro scény 🔞\n${settings.adultPrompt.trim()}` : '',
  ]
  return [
    { role: 'system', content: system.filter(Boolean).join('\n\n') },
    { role: 'user', content: sections.filter(Boolean).join('\n\n') },
  ]
}
