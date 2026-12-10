import type { GraphChange, GraphSnapshot, SceneMeta } from '@solo-rpg/shared'
import type { CreateMode, SceneUpdateState } from '../shared/index.js'

export const buttonClass =
  'px-2 py-0.5 rounded-md border border-[var(--accent)]/50 bg-black/60 text-xs text-[var(--text)] hover:border-[var(--accent)] cursor-pointer disabled:opacity-50 disabled:cursor-default'
export const primaryButtonClass =
  'px-3 py-1 rounded-md border border-[var(--accent)] bg-[var(--accent)]/20 text-sm text-[var(--text)] hover:bg-[var(--accent)]/30 cursor-pointer disabled:opacity-50 disabled:cursor-default'

export const errorMessage = (error: unknown, fallback: string) => (error instanceof Error && error.message ? error.message : fallback)

export const KIND_LABEL: Record<string, string> = {
  character: 'postava',
  location: 'místo',
  other: 'ostatní',
  storyline: 'dějová linka',
}

export const STATE_LABEL: Record<SceneUpdateState, string> = {
  never: 'zatím nezpracovaná',
  processed: 'zpracovaná',
  changed: 'od zpracování se změnila',
  empty: 'prázdná',
  offStory: 'mimo příběh – do grafu se nezapisuje',
}

export const CREATE_MODE_OPTIONS: CreateMode[] = ['auto', 'ask', 'never']
export const CREATE_MODE_LABEL: Record<CreateMode, string> = { auto: 'Zakládat', ask: 'Zeptat se', never: 'Nezakládat' }
export const CREATE_MODE_HINT: Record<CreateMode, string> = {
  auto: 'AI entitu rovnou založí (jde vrátit v seznamu změn)',
  ask: 'AI entitu navrhne, založí se až po potvrzení',
  never: 'Nové entity tohoto druhu AI nezakládá',
}

const FIELD_LABEL: Record<string, string> = {
  name: 'jméno',
  aliases: 'další jména',
  state: 'stav',
  secret: 'tajemství',
  notes: 'poznámky',
  status: 'stav linky',
  parent: 'nadřazené',
  image: 'obrázek',
}

const SKIP_LABEL: Record<string, string> = {
  newer: 'stav pochází z pozdější scény',
  player: 'větu vazby napsal hráč',
}

/** Jména entit a scén podle id */
export function nameMap(graph: GraphSnapshot, scenes: SceneMeta[]): Map<string, string> {
  const names = new Map<string, string>()
  for (const e of graph.entities) names.set(e.id, e.name)
  for (const s of scenes) names.set(s.id, s.title)
  return names
}

const short = (text: string, max = 160) => (text.length > max ? `${text.slice(0, max - 1)}…` : text)

function value(v: unknown, names: Map<string, string>): string {
  if (v === null || v === undefined || v === '') return '—'
  if (Array.isArray(v)) return v.length ? v.join(', ') : '—'
  if (typeof v === 'string') return short(names.get(v) ?? v)
  if (typeof v === 'object') {
    const o = v as { name?: unknown; note?: unknown }
    if (typeof o.note === 'string') return short(o.note || '(bez věty)')
    if (typeof o.name === 'string') return o.name
  }
  return short(JSON.stringify(v))
}

/** Popis změny grafu do seznamu: kterých entit se týká a co se změnilo */
export function describeChange(change: GraphChange, names: Map<string, string>): { subject: string; text: string } {
  const name = (id: string | undefined) => (id ? names.get(id) ?? 'smazaná entita' : '')
  // Smazaná entita už v grafu není – jméno z jejího založení
  const created = change.op === 'entity.create' && typeof (change.after as { name?: unknown } | null)?.name === 'string' ? (change.after as { name: string }).name : null
  const subject = change.entityId && !names.has(change.entityId) && created ? created : name(change.entityId)
  switch (change.op) {
    case 'entity.create':
      return { subject, text: 'nová entita' }
    case 'entity.update': {
      const field = FIELD_LABEL[change.field ?? ''] ?? change.field ?? 'úprava'
      return { subject, text: change.hidden ? `${field} (skryté)` : `${field}: ${value(change.after, names)}` }
    }
    case 'link.set':
      return { subject: `${subject} – ${name(change.otherEntityId)}`, text: `vazba: ${value(change.after, names)}` }
    case 'scene.location':
      return { subject: `scéna ${subject}`, text: `místo: ${value(change.after, names)}` }
    case 'scene.storyline':
      return { subject: `scéna ${subject}`, text: `dějová linka: ${value(change.after, names)}` }
    default:
      return { subject, text: change.op }
  }
}

export const skipReason = (change: GraphChange) => SKIP_LABEL[change.skipped ?? ''] ?? 'přeskočeno'

export function formatTime(at: number): string {
  return new Date(at).toLocaleString('cs-CZ', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })
}
