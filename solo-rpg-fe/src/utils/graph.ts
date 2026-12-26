import { sceneParticipants } from '@solo-rpg/shared'
import type { GraphChange, GraphEntity, GraphEntityKind, GraphLink, GraphSnapshot, SceneMeta } from '@solo-rpg/shared'

/** Popisky druhů entit grafu v UI */
export const GRAPH_KIND_META: Record<GraphEntityKind, { icon: string; label: string; plural: string; newLabel: string }> = {
  storyline: { icon: '📖', label: 'Dějová linka', plural: 'Dějové linky', newLabel: 'Nová dějová linka' },
  character: { icon: '👤', label: 'Postava', plural: 'Postavy', newLabel: 'Nová postava' },
  location: { icon: '📍', label: 'Místo', plural: 'Místa', newLabel: 'Nové místo' },
  other: { icon: '🔹', label: 'Ostatní', plural: 'Ostatní', newLabel: 'Nová entita' },
}

export const GRAPH_TABS: readonly GraphEntityKind[] = ['storyline', 'character', 'location', 'other']

/** Hledání podle jména a dalších jmen (bez ohledu na velikost písmen a diakritiku) */
const fold = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
export function matchesQuery(entity: GraphEntity, query: string): boolean {
  const q = fold(query.trim())
  if (!q) return true
  return [entity.name, ...entity.aliases].some(n => fold(n).includes(q))
}

export const byName = (a: GraphEntity, b: GraphEntity) => a.name.localeCompare(b.name, 'cs')

/** Řádek stromu: entita s hloubkou (dílčí linky / podřízená místa pod nadřazenými) */
export interface TreeRow {
  entity: GraphEntity
  depth: number
}

/** Strom podle `parentId` (sourozenci podle jména); entita s neexistujícím rodičem je na nejvyšší úrovni */
export function entityTree(entities: GraphEntity[]): TreeRow[] {
  const ids = new Set(entities.map(e => e.id))
  const children = new Map<string | null, GraphEntity[]>()
  for (const e of entities) {
    const parent = e.parentId && ids.has(e.parentId) ? e.parentId : null
    children.set(parent, [...(children.get(parent) ?? []), e])
  }
  const rows: TreeRow[] = []
  const seen = new Set<string>()
  const visit = (parent: string | null, depth: number) => {
    for (const e of [...(children.get(parent) ?? [])].sort(byName)) {
      if (seen.has(e.id)) continue
      seen.add(e.id)
      rows.push({ entity: e, depth })
      visit(e.id, depth + 1)
    }
  }
  visit(null, 0)
  return rows
}

/** Řetězec nadřazených entit od kořene (bez entity samotné) */
export function ancestors(entity: GraphEntity, byId: Map<string, GraphEntity>): GraphEntity[] {
  const path: GraphEntity[] = []
  const seen = new Set([entity.id])
  let cursor = entity.parentId ? byId.get(entity.parentId) : undefined
  while (cursor && !seen.has(cursor.id)) {
    seen.add(cursor.id)
    path.unshift(cursor)
    cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined
  }
  return path
}

/** Id entity a všech jejích potomků (pro odmítnutí cyklu při výběru rodiče) */
export function descendantIds(entity: GraphEntity, entities: GraphEntity[]): Set<string> {
  const result = new Set([entity.id])
  let added = true
  while (added) {
    added = false
    for (const e of entities) {
      if (e.parentId && result.has(e.parentId) && !result.has(e.id)) {
        result.add(e.id)
        added = true
      }
    }
  }
  return result
}

/** Vazby entity s druhým koncem */
export function linksOf(graph: GraphSnapshot, entityId: string): { link: GraphLink; other: GraphEntity }[] {
  const byId = new Map(graph.entities.map(e => [e.id, e]))
  return graph.links
    .filter(l => l.fromId === entityId || l.toId === entityId)
    .flatMap(link => {
      const other = byId.get(link.fromId === entityId ? link.toId : link.fromId)
      return other ? [{ link, other }] : []
    })
    .sort((a, b) => byName(a.other, b.other))
}

/**
 * Jména postav připojených vazbou k lince a jejím nadřazeným linkám (nejdřív linka sama, pak nadřazené) – výběr
 * postav do scény je nabízí přednostně.
 */
export function storylineCharacterNames(graph: GraphSnapshot, storylineId: string | null | undefined): string[] {
  if (!storylineId) return []
  const byId = new Map(graph.entities.map(e => [e.id, e]))
  const storyline = byId.get(storylineId)
  if (!storyline) return []
  const names: string[] = []
  for (const line of [storyline, ...ancestors(storyline, byId).reverse()]) {
    for (const { other } of linksOf(graph, line.id)) {
      if (other.kind === 'character' && !names.includes(other.name)) names.push(other.name)
    }
  }
  return names
}

/** Scény entity: u linky její scény, u místa scény na něm, u postavy scény, kterých se účastnila (`sceneParticipants`) */
export function scenesOf(entity: GraphEntity, scenes: SceneMeta[]): SceneMeta[] {
  switch (entity.kind) {
    case 'storyline':
      return scenes.filter(s => s.storylineId === entity.id)
    case 'location':
      return scenes.filter(s => s.location === entity.name)
    case 'character':
      return scenes.filter(s => sceneParticipants(s).includes(entity.name))
    default:
      return []
  }
}

/** První neprázdný řádek textu (náhled stavu v seznamu) */
export const firstLine = (text: string) => text.trim().split('\n').find(l => l.trim())?.trim() ?? ''

const FIELD_LABEL: Record<string, string> = {
  name: 'jméno',
  aliases: 'další jména',
  state: 'stav',
  secret: 'tajemství',
  notes: 'poznámky',
  status: 'stav linky',
  parent: 'nadřazená',
  image: 'obrázek',
}

/** Hodnota změny jako krátký text */
export function changeValue(value: unknown, names: Map<string, string>): string {
  if (value === null || value === undefined || value === '') return '—'
  if (Array.isArray(value)) return value.length ? value.join(', ') : '—'
  if (typeof value === 'string') {
    if (value === 'active') return 'rozehraná'
    if (value === 'closed') return 'uzavřená'
    return names.get(value) ?? value
  }
  if (typeof value === 'object') {
    const v = value as { name?: unknown; note?: unknown }
    if (typeof v.note === 'string') return v.note || '(bez věty)'
    if (typeof v.name === 'string') return v.name
  }
  return JSON.stringify(value)
}

/**
 * Popis změny pro historii („stav“, „vazba s Firma“…). `selfId` = entita, jejíž historie se ukazuje – u vazby se
 * pojmenuje druhý konec z jejího pohledu.
 */
export function changeTitle(change: GraphChange, names: Map<string, string>, selfId?: string): string {
  const otherId = selfId && change.otherEntityId === selfId ? change.entityId : change.otherEntityId
  const other = otherId ? names.get(otherId) ?? 'smazanou entitou' : ''
  const scene = change.entityId ? names.get(change.entityId) ?? 'smazané scény' : ''
  switch (change.op) {
    case 'entity.create':
      return 'založení'
    case 'entity.delete':
      return 'smazání'
    case 'entity.merge':
      return `sloučení s „${other}“`
    case 'entity.update':
      return FIELD_LABEL[change.field ?? ''] ?? change.field ?? 'úprava'
    case 'link.set':
      return `vazba s „${other}“`
    case 'link.remove':
      return `odebrání vazby s „${other}“`
    case 'scene.storyline':
      return `dějová linka scény „${scene}“`
    case 'scene.location':
      return `místo scény „${scene}“`
  }
}
