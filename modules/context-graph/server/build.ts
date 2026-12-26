/**
 * Sestavení kontextu z grafu (docs/ARCHITECTURE_ENTITY_GRAPH.md §5) – čistá funkce nad snímkem grafu a kampaně,
 * bez úložiště a bez AI, aby šla testovat.
 */
import { graphNeighborhood, playerCharacterTest } from '@solo-rpg/module-sdk'
import { estimateTokens, type BuiltContext } from '@solo-rpg/module-sdk/server'
import { remoteCharacterNote, sceneParticipants } from '@solo-rpg/shared'
import type { ContextSection, ContextSource, GameDetail, GraphEntity, GraphLink, GraphSnapshot, SceneMeta } from '@solo-rpg/shared'
import type { ContextGraphSettings } from '../shared/index.js'

export interface GraphContextInput {
  graph: GraphSnapshot
  /** Texty tajemství (id → text); stačí entit, které mají `hasSecret` */
  secrets: Record<string, string>
  detail: GameDetail
  scene: SceneMeta
  settings: ContextGraphSettings
  budgetTokens: number
}

const KIND_LABEL: Record<GraphEntity['kind'], string> = { character: 'postava', storyline: 'dějová linka', location: 'místo', other: 'ostatní' }

/** Sekce před ořezem: úvodní text + položky; ořezává se po položkách od konce */
interface Draft {
  id: string
  title: string
  head?: string
  items: string[]
  /** Entity a scény za položkami (stejný index), pro `sources` */
  sources: ContextSource[][]
  /** Položky od tohoto indexu se vypíšou obráceně (uložené od nejnovější kvůli ořezu, čtou se v pořadí děje) */
  reverseFrom?: number
}

const oneLine = (text: string) => text.trim().replace(/\s*\n+\s*/g, ' ')
/** Víceřádkový text (shrnutí s odrážkami) pod položkou seznamu: jednořádkový za dvojtečku, delší odsazený pod ni */
const block = (text: string) => {
  const lines = text.trim().split('\n').map(l => l.trimEnd()).filter(l => l.trim())
  return lines.length <= 1 ? ` ${lines[0] ?? ''}` : `\n${lines.map(l => `  ${l}`).join('\n')}`
}
const stateOf = (e: GraphEntity) => (e.state.trim() ? ` Stav: ${oneLine(e.state)}` : '')
const entitySource = (e: GraphEntity): ContextSource => ({ kind: e.kind, entityId: e.id, label: `${KIND_LABEL[e.kind]}: ${e.name}` })
const sceneSource = (s: SceneMeta): ContextSource => ({ kind: 'scene-summary', entityId: s.id, label: `scéna: ${s.title}` })
/** Kolik dalších linek téhož případu (od naposledy hrané) se vypíše se stavem */
const CASE_LINES = 3
const plural = (n: number, one: string, few: string, many: string) => (n === 1 ? one : n >= 2 && n <= 4 ? few : many)

export function buildGraphContext(input: GraphContextInput): BuiltContext {
  const { graph, secrets, detail, scene, settings } = input
  const byId = new Map(graph.entities.map(e => [e.id, e]))
  const byKindName = (kind: GraphEntity['kind'], name: string) =>
    graph.entities.find(e => e.kind === kind && e.name.toLowerCase() === name.toLowerCase())
  const warnings: string[] = []
  const otherEnd = (link: GraphLink, id: string) => (link.fromId === id ? link.toId : link.fromId)
  const linkBetween = (a: string, b: string) => graph.links.find(l => (l.fromId === a && l.toId === b) || (l.fromId === b && l.toId === a))
  const ancestorsOf = (e: GraphEntity) => {
    const chain: GraphEntity[] = []
    const seen = new Set([e.id])
    let parent = e.parentId ? byId.get(e.parentId) : undefined
    while (parent && !seen.has(parent.id)) {
      chain.push(parent)
      seen.add(parent.id)
      parent = parent.parentId ? byId.get(parent.parentId) : undefined
    }
    return chain
  }

  // ---------- výchozí body (§5.1) ----------
  const storyline = scene.storylineId ? byId.get(scene.storylineId) : undefined
  const parents = storyline ? ancestorsOf(storyline) : []
  // Případ = celý strom linek od nejvyšší nadřazené: nová linka („druhý den“) tak zná děj sousedních linek téhož
  // případu, kdežto linka jiného příběhu ani scéna bez linky z něj nic nedostane
  const root = parents[parents.length - 1] ?? storyline
  const caseIds = new Set(root ? graph.entities.filter(e => e.kind === 'storyline' && (e.id === root.id || ancestorsOf(e).some(a => a.id === root.id))).map(e => e.id) : [])
  const earlierCaseScenes = detail.scenes
    .filter(s => s.storylineId && caseIds.has(s.storylineId) && s.order < scene.order && !s.offStory)
    .sort((a, b) => b.order - a.order)
  const isPlayer = playerCharacterTest(graph, scene.aiCharacters)
  const cast = scene.characters.map(name => {
    const entity = byKindName('character', name)
    return { name, entity, player: entity ? isPlayer(entity) : false }
  })
  const players = cast.filter(c => c.player && c.entity).map(c => c.entity!.id)
  const location = scene.location ? byKindName('location', scene.location) : undefined
  const locationChain = location ? [location, ...ancestorsOf(location)] : []

  // ---------- rozbalení (§5.2) ----------
  const hood = storyline
    ? graphNeighborhood(graph, [storyline.id], { depth: 2, hubThreshold: settings.hubThreshold, noExpandIds: players })
    : { entries: [], links: [] }
  const excluded = new Set([storyline?.id, ...parents.map(p => p.id)].filter((id): id is string => !!id))
  const step1 = hood.entries.filter(e => e.step === 1 && !excluded.has(e.entity.id))
  const step1Ids = new Set(step1.map(e => e.entity.id))
  // Krok 2 od nejnovější vazby (vyšší id vazby = novější)
  const step2 = hood.entries
    .filter(e => e.step === 2 && !excluded.has(e.entity.id))
    .sort((a, b) => Math.max(...b.via.map(l => l.id)) - Math.max(...a.via.map(l => l.id)))

  const drafts: Draft[] = []

  /** Jiná linka než linka scény: jméno, stav a entity zkráceně */
  const describeLine = (line: GraphEntity): { item: string; sources: ContextSource[] } => {
    const lines = [`- **${line.name}**.${stateOf(line)}`]
    const used = [entitySource(line)]
    const near = graphNeighborhood(graph, [line.id], { depth: 1, noExpandIds: players }).entries.filter(e => e.step === 1 && !excluded.has(e.entity.id))
    for (const { entity } of near) {
      const note = linkBetween(line.id, entity.id)?.note.trim()
      lines.push(`  - ${entity.name} (${KIND_LABEL[entity.kind]})${note ? ` – ${note}` : ''}`)
      used.push(entitySource(entity))
    }
    return { item: lines.join('\n'), sources: used }
  }

  // 1. Linka
  if (storyline) {
    drafts.push({
      id: 'storyline',
      title: `Dějová linka: ${storyline.name}`,
      items: [storyline.state.trim() || '(Linka zatím nemá popsaný stav.)'],
      sources: [[entitySource(storyline)]],
    })
  } else {
    warnings.push('Scéna nepatří do žádné dějové linky – kontext obsahuje jen postavy a místo scény.')
  }

  // 2. Co s linkou souvisí (krok 1)
  if (storyline && step1.length) {
    const items: string[] = []
    const sources: ContextSource[][] = []
    for (const { entity } of step1) {
      const note = linkBetween(storyline.id, entity.id)?.note.trim()
      const lines = [`- **${entity.name}** (${KIND_LABEL[entity.kind]})${note ? ` – ${note}` : ''}.${stateOf(entity)}`]
      const used = [entitySource(entity)]
      if (entity.kind === 'location') {
        for (const parent of ancestorsOf(entity)) {
          lines.push(`  - Je součástí: **${parent.name}**.${stateOf(parent)}`)
          used.push(entitySource(parent))
        }
      }
      const among = graph.links.filter(l => (l.fromId === entity.id || l.toId === entity.id) && step1Ids.has(otherEnd(l, entity.id)) && l.fromId === entity.id)
      for (const l of among) lines.push(`  - ${byId.get(l.toId)?.name}: ${l.note.trim() || '(bez věty)'}`)
      items.push(lines.join('\n'))
      sources.push(used)
    }
    drafts.push({ id: 'related', title: 'Co s linkou souvisí', items, sources })
  }

  // 3. Postavy a místo scény
  {
    const items: string[] = []
    const sources: ContextSource[][] = []
    if (location) {
      const lines = [`- Místo scény: **${location.name}**.${stateOf(location)}`]
      for (const parent of locationChain.slice(1)) lines.push(`  - Je součástí: **${parent.name}**.${stateOf(parent)}`)
      items.push(lines.join('\n'))
      sources.push(locationChain.map(entitySource))
    } else if (scene.location) {
      items.push(`- Místo scény: ${scene.location}.`)
      sources.push([])
    }
    for (const c of cast) {
      const role = `${c.player ? 'postava hráče' : 'postava'}${remoteCharacterNote(scene, c.name)}`
      items.push(c.entity ? `- **${c.entity.name}** (${role}).${stateOf(c.entity)}` : `- **${c.name}** (${role}).`)
      sources.push(c.entity ? [entitySource(c.entity)] : [])
    }
    // Kdo se na místě vyskytuje (§5.3a): postavy linky, spočítáno ze scén před touto
    if (storyline && scene.location) {
      const story = detail.scenes.filter(s => !s.offStory || s.id === scene.id).sort((a, b) => a.order - b.order)
      const index = story.findIndex(s => s.id === scene.id)
      const before = index < 0 ? story.filter(s => s.order < scene.order) : story.slice(0, index)
      const here = before.filter(s => s.location?.toLowerCase() === scene.location!.toLowerCase())
      const inCast = new Set(cast.map(c => c.name.toLowerCase()))
      // Postavy linky i nadřazených linek (zadavatel z nadřazené linky sedí v kanceláři)
      const candidates = new Map<string, GraphEntity>()
      for (const root of [storyline, ...parents]) {
        for (const l of graph.links) {
          if (l.fromId !== root.id && l.toId !== root.id) continue
          const other = byId.get(otherEnd(l, root.id))
          if (other?.kind === 'character' && !inCast.has(other.name.toLowerCase())) candidates.set(other.id, other)
        }
      }
      const presence = [...candidates.values()]
        .map(entity => {
          const key = entity.name.toLowerCase()
          // Kdo byl ve scéně jen na dálku, na jejím místě nebyl
          const at = here.filter(s => sceneParticipants(s).some(n => n.toLowerCase() === key) && !s.remoteCharacters.some(n => n.toLowerCase() === key))
          const last = at.length ? before.length - before.indexOf(at[at.length - 1]) : 0
          return { entity, count: at.length, last }
        })
        .filter(p => p.count > 0)
        .sort((a, b) => a.last - b.last || b.count - a.count)
      for (const p of presence) {
        items.push(`- ${p.entity.name} – ${p.count} ${plural(p.count, 'scéna', 'scény', 'scén')} na tomto místě, naposledy před ${p.last} ${plural(p.last, 'scénou', 'scénami', 'scénami')}.`)
        sources.push([entitySource(p.entity)])
      }
    }
    if (items.length) drafts.push({ id: 'scene-cast', title: 'Postavy a místo scény', items, sources })
  }

  // 3b. Další linky téhož případu (od naposledy hrané); jejich entity nesou i tajemství, proto jsou před nimi
  if (storyline) {
    const closedOwn = (e: GraphEntity) => e.parentId === storyline.id && e.status === 'closed'
    const lineIds = [...new Set(earlierCaseScenes.map(s => s.storylineId!))]
    const others = lineIds.map(id => byId.get(id)!).filter(e => !excluded.has(e.id) && !closedOwn(e)).slice(0, CASE_LINES)
    if (others.length) {
      const described = others.map(describeLine)
      drafts.push({ id: 'case-lines', title: 'Další linky téhož případu', items: described.map(d => d.item), sources: described.map(d => d.sources) })
    }
  }

  // 4. Tajemství entit z předchozích sekcí (doplní se po ořezu – jen zahrnutých)
  const secretsIndex = drafts.length

  // 5. Poslední scény a uzavřené dílčí linky
  if (storyline) {
    // Přednost mají scény linky; volná místa doplní poslední scény zbytku případu (uzavřenou linku zastupuje její stav)
    const own = earlierCaseScenes.filter(s => s.storylineId === storyline.id)
    const rest = earlierCaseScenes.filter(s => s.storylineId !== storyline.id && byId.get(s.storylineId!)?.status !== 'closed')
    const recent = [...own, ...rest].slice(0, settings.sceneSummaries).sort((a, b) => b.order - a.order)
    const missing = recent.filter(s => !s.summary.trim())
    const stale = recent.filter(s => s.summary.trim() && s.summaryStale)
    if (!earlierCaseScenes.length && !storyline.state.trim() && detail.scenes.some(s => s.order < scene.order && !s.offStory)) {
      warnings.push(`Linka „${storyline.name}“ na nic nenavazuje a nemá stav – AI z předchozího děje nic neví. Pokud patří k rozehranému příběhu, nastav jí nadřazenou linku.`)
    }
    if (missing.length) warnings.push(`${missing.length} ${plural(missing.length, 'scéna linky nemá', 'scény linky nemají', 'scén linky nemá')} shrnutí: ${missing.map(s => s.title).join(', ')}.`)
    if (stale.length) warnings.push(`Zastaralé shrnutí (scéna se od shrnutí změnila): ${stale.map(s => s.title).join(', ')}.`)
    const withSummary = recent.filter(s => s.summary.trim())
    const closedChildren = graph.entities.filter(e => e.kind === 'storyline' && e.parentId === storyline.id && e.status === 'closed')
    // Uzavřené dílčí linky napřed, pak scény od nejnovější – ořez bere od konce, tedy nejstarší scény
    const items = [
      ...closedChildren.map(c => `- Uzavřená dílčí linka **${c.name}**:${c.state.trim() ? block(c.state) : ' (bez shrnutí)'}`),
      ...withSummary.map(s => {
        const line = s.storylineId === storyline.id ? undefined : byId.get(s.storylineId!)
        return `- **${s.title}**${line ? ` (linka ${line.name})` : ''}:${block(s.summary)}`
      }),
    ]
    const sources = [...closedChildren.map(c => [entitySource(c)]), ...withSummary.map(s => [sceneSource(s)])]
    if (items.length) drafts.push({ id: 'recent-scenes', title: 'Poslední scény', items, sources, reverseFrom: closedChildren.length })
  }

  // 6. Nadřazené linky: jméno, stav, entity zkráceně
  if (parents.length) {
    const described = parents.map(describeLine)
    drafts.push({ id: 'parents', title: 'Nadřazené linky', items: described.map(d => d.item), sources: described.map(d => d.sources) })
  }

  // 7. Širší okolí (krok 2)
  if (step2.length) {
    const items = step2.map(({ entity, via }) => {
      const link = via[via.length - 1]
      const from = byId.get(otherEnd(link, entity.id))
      return `- **${entity.name}** (${KIND_LABEL[entity.kind]}) – přes ${from?.name ?? '?'}: ${link.note.trim() || '(bez věty)'}.${stateOf(entity)}`
    })
    drafts.push({ id: 'wider', title: 'Širší okolí', items, sources: step2.map(e => [entitySource(e.entity)]) })
  }

  return fit(drafts, secretsIndex, { secrets, byId, settings, budget: input.budgetTokens, warnings })
}

/** Ořez podle rozpočtu v pořadí důležitosti (§5.4); tajemství se počítají až ze zahrnutých entit */
function fit(
  drafts: Draft[],
  secretsIndex: number,
  opts: { secrets: Record<string, string>; byId: Map<string, GraphEntity>; settings: ContextGraphSettings; budget: number; warnings: string[] },
): BuiltContext {
  const { secrets, byId, settings, warnings } = opts
  let remaining = opts.budget
  const kept = new Map<string, { draft: Draft; count: number }>()
  const left: string[] = []

  const take = (draft: Draft) => {
    let cost = estimateTokens(draft.title) + estimateTokens(draft.head ?? '')
    let count = 0
    for (const item of draft.items) {
      const next = cost + estimateTokens(item) + 1
      if (next > remaining) break
      cost = next
      count++
    }
    if (count === 0) {
      left.push(draft.title)
      return
    }
    if (count < draft.items.length) left.push(`${draft.title} (${draft.items.length - count} z ${draft.items.length})`)
    remaining -= cost
    kept.set(draft.id, { draft, count })
  }

  drafts.slice(0, secretsIndex).forEach(take)
  let hasSecret = false
  if (settings.includeSecrets) {
    const ids = new Set<string>()
    for (const { draft, count } of kept.values()) for (const group of draft.sources.slice(0, count)) for (const s of group) if (s.entityId) ids.add(s.entityId)
    const items: string[] = []
    const sources: ContextSource[][] = []
    for (const id of ids) {
      const text = secrets[id]?.trim()
      const entity = byId.get(id)
      if (!text || !entity) continue
      items.push(`- **${entity.name}**: ${oneLine(text)}`)
      sources.push([{ kind: 'secret', entityId: id, label: `tajemství: ${entity.name}` }])
    }
    if (items.length) {
      const draft: Draft = { id: 'secrets', title: 'Co ví jen vypravěč (tajemství z grafu)', items, sources }
      take(draft)
      hasSecret = kept.has('secrets')
    }
  }
  drafts.slice(secretsIndex).forEach(take)
  if (left.length) warnings.push(`Do rozpočtu kontextu se nevešlo: ${left.join(', ')}.`)

  // Výstup v pořadí čtení, ne důležitosti
  const ORDER = ['storyline', 'parents', 'case-lines', 'related', 'wider', 'scene-cast', 'recent-scenes', 'secrets']
  const sections: ContextSection[] = []
  const sources: ContextSource[] = []
  const seen = new Set<string>()
  for (const id of ORDER) {
    const entry = kept.get(id)
    if (!entry) continue
    const from = entry.draft.reverseFrom ?? entry.count
    const reorder = <T,>(list: T[]) => [...list.slice(0, from), ...list.slice(from).reverse()]
    const items = reorder(entry.draft.items.slice(0, entry.count))
    const used = reorder(entry.draft.sources.slice(0, entry.count))
    sections.push({ id, title: entry.draft.title, markdown: [entry.draft.head, ...items].filter(Boolean).join('\n') })
    for (const s of used.flat()) {
      const key = `${s.kind}:${s.entityId ?? s.label}`
      if (seen.has(key)) continue
      seen.add(key)
      sources.push(s)
    }
  }
  return { sections, sources, warnings, ...(hasSecret ? { secret: true } : {}) }
}
