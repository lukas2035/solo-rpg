/** Uzavření dějové linky (architektura grafu §6.6): zprávy a převod odpovědi – čisté funkce, testují se snapshotem */
import type { ChatMessage, GenerationMaterial } from '@solo-rpg/module-sdk/server'
import type { GraphEntity, GraphSnapshot, SceneMeta } from '@solo-rpg/shared'
import { CloseOutputSchema, type CloseOutput } from '../shared/index.js'
import { extractJson } from './messages.js'

export interface CloseMessagesInput {
  prompt: string
  graph: GraphSnapshot
  /** Tajemství linky a nadřazené linky (id → text) */
  secrets: Record<string, string>
  storyline: GraphEntity
  /** Scény linky v pořadí děje */
  scenes: SceneMeta[]
}

const quote = (text: string) => text.trim().split('\n').map(l => `  ${l}`).join('\n')

export function buildCloseMessages(material: GenerationMaterial, input: CloseMessagesInput): ChatMessage[] {
  const { graph, secrets, storyline, scenes } = input
  const parent = storyline.parentId ? graph.entities.find(e => e.id === storyline.parentId) : undefined
  const block = (title: string, entity: GraphEntity) => {
    const lines = [`## ${title}: ${entity.name}`]
    lines.push(entity.state.trim() ? `Stav:\n${quote(entity.state)}` : 'Stav: (zatím žádný)')
    const secret = secrets[entity.id]?.trim()
    if (secret) lines.push(`Tajemství:\n${quote(secret)}`)
    if (entity.notes.trim()) lines.push(`Poznámky hráče:\n${quote(entity.notes)}`)
    return lines.join('\n')
  }

  const sections = [material.briefMarkdown, material.sceneBriefMarkdown, material.memoryMarkdown]
  sections.push(block('Uzavíraná linka', storyline))
  if (parent) sections.push(block('Nadřazená linka', parent))

  const children = graph.entities.filter(e => e.kind === 'storyline' && e.parentId === storyline.id)
  const closed = children.filter(c => c.status === 'closed')
  const open = children.filter(c => c.status !== 'closed')
  if (closed.length) {
    sections.push(`## Uzavřené dílčí linky (celková shrnutí)\n${closed.map(c => `### ${c.name}\n${c.state.trim() || '(bez shrnutí)'}`).join('\n\n')}`)
  }
  if (open.length) {
    sections.push(`## Dílčí linky, které zůstaly rozehrané\n${open.map(c => `### ${c.name}\n${c.state.trim() || '(bez stavu)'}`).join('\n\n')}`)
  }

  const sceneLines = scenes.map((s, i) => `### ${i + 1}. ${s.title}\n${s.summary.trim() || '(scéna nemá shrnutí)'}`)
  sections.push(`## Scény linky v pořadí děje\n${sceneLines.length ? sceneLines.join('\n\n') : '(linka nemá žádné scény)'}`)
  sections.push(`## Úkol\nNapiš celkové shrnutí linky${parent ? ' a nový stav nadřazené linky' : ''} a vrať JSON podle pokynů.`)

  return [
    { role: 'system', content: input.prompt },
    { role: 'user', content: sections.filter(s => s.trim()).join('\n\n') },
  ]
}

/** Odpověď AI → shrnutí linky; bez JSON nebo bez shrnutí vyhodí (běh je pak `rejected`) */
export function parseCloseResponse(content: string): CloseOutput {
  const parsed = CloseOutputSchema.safeParse(extractJson(content))
  if (!parsed.success) throw new Error('Odpověď AI neobsahuje celkové shrnutí linky („summary“).')
  return parsed.data
}
