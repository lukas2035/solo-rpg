import { useMemo, useState } from 'react'
import type { GraphEntity, GraphEntityKind, GraphSnapshot, SceneMeta } from '@solo-rpg/shared'
import { inputClass } from '../../utils/forms'
import { byName, entityTree, firstLine, GRAPH_KIND_META, matchesQuery, scenesOf, type TreeRow } from '../../utils/graph'

interface GraphPanelProps {
  kind: GraphEntityKind
  graph: GraphSnapshot
  scenes: SceneMeta[]
  currentStorylineId: string | null
  /** URL obrázku entity (portrét postavy, obrázek místa…) */
  imageUrl: (entity: GraphEntity) => string | null
  onOpen: (entity: GraphEntity) => void
  onCreate: (kind: GraphEntityKind) => void
  /** Otevře historii změn celé kampaně */
  onHistory: () => void
  /** Otevře vizuální mapu grafu */
  onMap: () => void
}

const EMPTY_TEXT: Record<GraphEntityKind, string> = {
  storyline: 'Zatím žádné dějové linky. Linka je jeden příběh kampaně („Práce od Vectra Logistics“); scény do ní patří a AI z ní bere souvislosti.',
  character: 'Zatím žádné postavy.',
  location: 'Zatím žádná místa. Zapiš si místa, kde se kampaň odehrává – od města po jednotlivé budovy.',
  other: 'Zatím nic. Sem patří firmy, frakce, předměty a další věci, které nejsou postava ani místo.',
}

/** Obsah záložky prohlížeče grafu: linky a místa jako strom, postavy a ostatní podle jména; hledání i v dalších jménech */
export default function GraphPanel({ kind, graph, scenes, currentStorylineId, imageUrl, onOpen, onCreate, onHistory, onMap }: GraphPanelProps) {
  const [query, setQuery] = useState('')
  const meta = GRAPH_KIND_META[kind]
  const ofKind = useMemo(() => graph.entities.filter(e => e.kind === kind), [graph, kind])
  const linkCount = useMemo(() => {
    const counts = new Map<string, number>()
    for (const l of graph.links) for (const id of [l.fromId, l.toId]) counts.set(id, (counts.get(id) ?? 0) + 1)
    return counts
  }, [graph])

  const rows = useMemo<TreeRow[]>(() => {
    if (query.trim()) return ofKind.filter(e => matchesQuery(e, query)).sort(byName).map(entity => ({ entity, depth: 0 }))
    if (kind === 'storyline' || kind === 'location') return entityTree(ofKind)
    return [...ofKind].sort(byName).map(entity => ({ entity, depth: 0 }))
  }, [ofKind, kind, query])

  return (
    <>
      <div className="px-4 py-3 flex gap-2 border-b border-[var(--accent)]/20">
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Hledat podle jména…" className={`${inputClass} py-1.5 text-sm flex-1`} />
        <button type="button" onClick={() => onCreate(kind)} title={meta.newLabel} className="px-3 py-1 rounded-lg bg-[var(--accent)] text-white text-sm font-semibold hover:opacity-80 transition-opacity whitespace-nowrap">
          + Nová
        </button>
        <button type="button" onClick={onMap} title="Mapa – dějové linky jako strom s jejich postavami, místy a scénami" className="px-2 rounded-lg border border-[var(--accent)]/40 text-sm hover:border-[var(--accent)] transition-colors">
          🗺️
        </button>
        <button type="button" onClick={onHistory} title="Historie změn grafu za celou kampaň – běhy AI i ruční úpravy, vrácení" className="px-2 rounded-lg border border-[var(--accent)]/40 text-sm hover:border-[var(--accent)] transition-colors">
          🕘
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-3">
        {ofKind.length === 0 ? (
          <p className="text-sm opacity-70 text-center py-6">{EMPTY_TEXT[kind]}</p>
        ) : rows.length === 0 ? (
          <p className="text-sm opacity-70 text-center py-6">Hledání neodpovídá žádná položka.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {rows.map(({ entity, depth }) => (
              <EntityRow
                key={entity.id}
                entity={entity}
                depth={depth}
                imageUrl={imageUrl(entity)}
                links={linkCount.get(entity.id) ?? 0}
                sceneCount={kind === 'storyline' ? scenesOf(entity, scenes).length : null}
                current={entity.id === currentStorylineId}
                onOpen={() => onOpen(entity)}
              />
            ))}
          </ul>
        )}
      </div>
    </>
  )
}

function EntityRow({ entity, depth, imageUrl, links, sceneCount, current, onOpen }: {
  entity: GraphEntity
  depth: number
  imageUrl: string | null
  links: number
  /** Jen u linky: počet scén */
  sceneCount: number | null
  current: boolean
  onOpen: () => void
}) {
  const closed = entity.status === 'closed'
  const stateLine = firstLine(entity.state)
  return (
    <li
      className={`rounded-lg border p-2.5 flex gap-2.5 bg-black/40 ${current ? 'border-[var(--accent)]' : 'border-[var(--accent)]/30'} ${closed ? 'opacity-55' : ''}`}
      style={depth > 0 ? { marginLeft: `${Math.min(depth, 4) * 14}px` } : undefined}
    >
      <button type="button" onClick={onOpen} title="Otevřít detail" className="w-11 h-11 rounded-lg overflow-hidden bg-gray-800 flex-shrink-0 flex items-center justify-center text-xl border border-[var(--accent)]/30 hover:border-[var(--accent)]">
        {imageUrl ? <img src={imageUrl} alt="" className="w-full h-full object-cover" /> : GRAPH_KIND_META[entity.kind].icon}
      </button>
      <div className="flex-1 min-w-0 flex flex-col gap-1">
        <button type="button" onClick={onOpen} className="text-left font-semibold text-[var(--text)] hover:text-[var(--accent)] transition-colors leading-5 truncate" title={[entity.name, ...entity.aliases].join(' · ')}>
          {entity.name}
          {current && <span className="ml-2 text-[10px] uppercase tracking-wide text-[var(--accent)]">aktuální</span>}
          {closed && <span className="ml-2 text-[10px] uppercase tracking-wide opacity-80">uzavřená</span>}
        </button>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-left text-[var(--text)] opacity-80">
          {entity.aliases.length > 0 && <span className="truncate max-w-[10rem]" title={entity.aliases.join(', ')}>aka {entity.aliases.join(', ')}</span>}
          {sceneCount !== null && <span title="Scény linky">🎬 {sceneCount}</span>}
          {links > 0 && <span title="Vazby">🔗 {links}</span>}
          {entity.hasSecret && <span title="Má tajemství">🔒</span>}
          {stateLine && <span className="truncate min-w-0 flex-1" title={entity.state.trim()}>{stateLine}</span>}
        </div>
      </div>
    </li>
  )
}
