import { useEscapeKey } from '@solo-rpg/module-sdk/ui'
import type { GraphEntity, GraphSnapshot, SceneMeta } from '@solo-rpg/shared'
import { useEffect, useMemo, useRef, useState, type DragEvent as ReactDragEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import * as api from '../../utils/api'
import { byName, firstLine, GRAPH_KIND_META, linksOf, scenesOf } from '../../utils/graph'

interface GraphMapModalProps {
  game: string
  graph: GraphSnapshot
  scenes: SceneMeta[]
  currentStorylineId: string | null
  currentSceneId: string | null
  imageUrl: (entity: GraphEntity) => string | null
  sceneImageUrl: (scene: SceneMeta) => string | null
  /** Otevře detail entity (dialog nad mapou) */
  onOpenEntity: (entity: GraphEntity) => void
  /** Přepne editor na scénu (mapa se zavře) */
  onOpenScene: (scene: SceneMeta) => void
  /** Po změně grafu z mapy (nová linka, vazba, linka scény) – znovu načíst graf a scény */
  onChanged: () => Promise<void>
  /** false = nad mapou je jiný dialog, Esc patří jemu */
  escapeActive: boolean
  onClose: () => void
}

/** Co se právě táhne myší: entita (vazba na linku) nebo scéna (linka scény) */
type DragItem = { type: 'entity'; id: string } | { type: 'scene'; id: string }
/** Kam se pouští: linka, nebo „mimo linky“ (jen scény – zruší jejich linku) */
type DropTarget = string | 'none'
/** Rozepsaná nová linka po dvojkliku – pozice v souřadnicích plochy */
interface DraftLine { x: number; y: number; name: string }

/** Entity patřící k lince (vazbou s ní); místa jako strom včetně vnořených míst */
interface Members {
  characters: GraphEntity[]
  locations: LocationNode[]
  others: GraphEntity[]
  count: number
}
interface LocationNode {
  entity: GraphEntity
  children: LocationNode[]
}

const ZOOM_MIN = 0.25
const ZOOM_MAX = 2.5
const clampZoom = (z: number) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z))
/** Aktivní linky dřív než uzavřené, jinak podle jména */
const storylineOrder = (a: GraphEntity, b: GraphEntity) =>
  Number(a.status === 'closed') - Number(b.status === 'closed') || byName(a, b)

/**
 * Vizuální prohlížeč grafu (docs/ARCHITECTURE_ENTITY_GRAPH.md §7.1): strom dějových linek, u každé její entity
 * a scény, dole entity a scény mimo linky. Klik na entitu ji zvýrazní všude, kde je, i s entitami ve vazbě a scénami.
 * Plocha jde posouvat (tažení) a zoomovat (kolečko). Úpravy přímo v mapě: dvojklik do prázdna založí linku,
 * přetažení entity na linku je propojí, přetažení scény na linku (nebo mezi scény mimo linky) změní linku scény.
 */
export default function GraphMapModal({ game, graph, scenes, currentStorylineId, currentSceneId, imageUrl, sceneImageUrl, onOpenEntity, onOpenScene, onChanged, escapeActive, onClose }: GraphMapModalProps) {
  const [draft, setDraft] = useState<DraftLine | null>(null)
  // Esc s rozepsanou linkou ruší jen ji
  useEscapeKey(() => (draft ? setDraft(null) : onClose()), escapeActive)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const act = async (work: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    try {
      await work()
      await onChanged()
      return true
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Změna grafu selhala.')
      return false
    } finally {
      setBusy(false)
    }
  }

  const byId = useMemo(() => new Map(graph.entities.map(e => [e.id, e])), [graph])
  const storylines = useMemo(() => graph.entities.filter(e => e.kind === 'storyline'), [graph])
  const childLines = useMemo(() => {
    const ids = new Set(storylines.map(s => s.id))
    const map = new Map<string | null, GraphEntity[]>()
    for (const s of storylines) {
      const parent = s.parentId && ids.has(s.parentId) && s.parentId !== s.id ? s.parentId : null
      map.set(parent, [...(map.get(parent) ?? []), s])
    }
    for (const list of map.values()) list.sort(storylineOrder)
    return map
  }, [storylines])

  const { members, unattached } = useMemo(() => {
    const locationChildren = new Map<string, GraphEntity[]>()
    for (const e of graph.entities) {
      if (e.kind === 'location' && e.parentId) locationChildren.set(e.parentId, [...(locationChildren.get(e.parentId) ?? []), e])
    }
    const attached = new Set<string>()
    const locationTree = (entity: GraphEntity, seen: Set<string>): LocationNode => {
      seen.add(entity.id)
      attached.add(entity.id)
      const children = (locationChildren.get(entity.id) ?? []).filter(c => !seen.has(c.id)).sort(byName)
      return { entity, children: children.map(c => locationTree(c, seen)) }
    }
    const result = new Map<string, Members>()
    for (const line of storylines) {
      const linked = linksOf(graph, line.id).map(l => l.other).filter(o => o.kind !== 'storyline')
      for (const e of linked) attached.add(e.id)
      const linkedLocations = new Set(linked.filter(e => e.kind === 'location').map(e => e.id))
      // Kořen = propojené místo, jehož nadřazené místo propojené není (jinak se kreslí vnořené pod ním)
      const coveredByParent = (e: GraphEntity) => {
        const seen = new Set<string>()
        let parent = e.parentId ? byId.get(e.parentId) : undefined
        while (parent && !seen.has(parent.id)) {
          if (linkedLocations.has(parent.id)) return true
          seen.add(parent.id)
          parent = parent.parentId ? byId.get(parent.parentId) : undefined
        }
        return false
      }
      const seen = new Set<string>()
      const locations = linked
        .filter(e => e.kind === 'location' && !coveredByParent(e))
        .sort(byName)
        .map(e => locationTree(e, seen))
      const characters = linked.filter(e => e.kind === 'character').sort(byName)
      const others = linked.filter(e => e.kind === 'other').sort(byName)
      result.set(line.id, { characters, locations, others, count: characters.length + seen.size + others.length })
    }
    const rest = graph.entities.filter(e => e.kind !== 'storyline' && !attached.has(e.id)).sort(byName)
    return { members: result, unattached: rest }
  }, [graph, storylines, byId])

  // Scény mimo příběh nepatří do děje – jen pro info ve vlastní sekci na konci, i když mají linku
  const { scenesByLine, looseScenes, offStoryScenes } = useMemo(() => {
    const map = new Map<string, SceneMeta[]>()
    const loose: SceneMeta[] = []
    const off: SceneMeta[] = []
    for (const s of [...scenes].sort((a, b) => a.order - b.order)) {
      if (s.offStory) off.push(s)
      else if (s.storylineId && byId.has(s.storylineId)) map.set(s.storylineId, [...(map.get(s.storylineId) ?? []), s])
      else loose.push(s)
    }
    return { scenesByLine: map, looseScenes: loose, offStoryScenes: off }
  }, [scenes, byId])
  const [offStoryOpen, setOffStoryOpen] = useState(false)

  // Přetahování entit a scén na linky
  const [dragItem, setDragItem] = useState<DragItem | null>(null)
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null)
  /** Pustit jde jen tam, kde to něco změní (entita ještě není ve vazbě s linkou, scéna v ní ještě není) */
  const canDrop = (item: DragItem | null, target: DropTarget): item is DragItem => {
    if (!item || busy) return false
    if (item.type === 'scene') {
      const scene = scenes.find(s => s.id === item.id)
      return !!scene && (target === 'none' ? !!scene.storylineId && byId.has(scene.storylineId) : scene.storylineId !== target)
    }
    return target !== 'none' && item.id !== target && !linksOf(graph, target).some(l => l.other.id === item.id)
  }
  const startDrag = (item: DragItem) => (e: ReactDragEvent) => {
    e.dataTransfer.effectAllowed = 'link'
    e.dataTransfer.setData('text/plain', item.id)
    setDragItem(item)
  }
  const endDrag = () => { setDragItem(null); setDropTarget(null) }
  const dropProps = (target: DropTarget) => ({
    onDragOver: (e: ReactDragEvent) => {
      if (!canDrop(dragItem, target)) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'link'
      if (dropTarget !== target) setDropTarget(target)
    },
    onDragLeave: (e: ReactDragEvent) => {
      if (dropTarget === target && !e.currentTarget.contains(e.relatedTarget as Node | null)) setDropTarget(null)
    },
    onDrop: (e: ReactDragEvent) => {
      const item = dragItem
      endDrag()
      if (!canDrop(item, target)) return
      e.preventDefault()
      void act(() => item.type === 'scene'
        ? api.setScenesStoryline(game, [item.id], target === 'none' ? null : target)
        : api.setGraphLink(game, target, item.id, ''))
    },
  })
  const dropClass = (target: DropTarget) =>
    dropTarget === target ? 'ring-2 ring-emerald-400 bg-emerald-500/10' : canDrop(dragItem, target) ? 'ring-1 ring-emerald-400/40' : ''

  // Uzavřené linky jsou ve výchozím stavu sbalené
  const [collapsed, setCollapsed] = useState(() => new Set(storylines.filter(s => s.status === 'closed').map(s => s.id)))
  const [openScenes, setOpenScenes] = useState<Set<string>>(() => new Set())
  const toggle = (set: Set<string>, id: string) => {
    const next = new Set(set)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  }

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const selected = selectedId ? byId.get(selectedId) ?? null : null
  const highlight = useMemo(() => {
    if (!selected) return null
    return {
      related: new Set(linksOf(graph, selected.id).map(l => l.other.id)),
      scenes: new Set(scenesOf(selected, scenes).map(s => s.id)),
    }
  }, [selected, graph, scenes])
  const tone = (id: string): 'selected' | 'related' | 'dim' | 'normal' =>
    !highlight ? 'normal' : id === selectedId ? 'selected' : highlight.related.has(id) ? 'related' : 'dim'

  // Posun a zoom
  const viewportRef = useRef<HTMLDivElement>(null)
  const [view, setView] = useState({ x: 32, y: 32, z: 1 })
  const drag = useRef<{ x: number; y: number; startX: number; startY: number; moved: boolean } | null>(null)
  useEffect(() => {
    const el = viewportRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const rect = el.getBoundingClientRect()
      const cx = e.clientX - rect.left
      const cy = e.clientY - rect.top
      setView(v => {
        const z = clampZoom(v.z * Math.exp(-e.deltaY * 0.0015))
        const k = z / v.z
        return { z, x: cx - (cx - v.x) * k, y: cy - (cy - v.y) * k }
      })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])
  const zoomBy = (factor: number) => {
    const el = viewportRef.current
    const cx = (el?.clientWidth ?? 0) / 2
    const cy = (el?.clientHeight ?? 0) / 2
    setView(v => {
      const z = clampZoom(v.z * factor)
      const k = z / v.z
      return { z, x: cx - (cx - v.x) * k, y: cy - (cy - v.y) * k }
    })
  }
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button, input')) return
    drag.current = { x: view.x, y: view.y, startX: e.clientX, startY: e.clientY, moved: false }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d) return
    const dx = e.clientX - d.startX
    const dy = e.clientY - d.startY
    if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true
    if (d.moved) setView(v => ({ ...v, x: d.x + dx, y: d.y + dy }))
  }
  const onPointerUp = () => {
    // Klik do prázdné plochy (bez tažení) zruší výběr
    if (drag.current && !drag.current.moved) setSelectedId(null)
    drag.current = null
  }

  /** Dvojklik do prázdné plochy (ne na kartu, entitu ani skupinu) → rozepsaná nová linka na tom místě */
  const onDoubleClick = (e: ReactMouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button, input, [data-map-item]') || busy) return
    const rect = e.currentTarget.getBoundingClientRect()
    setDraft({ x: (e.clientX - rect.left - view.x) / view.z, y: (e.clientY - rect.top - view.y) / view.z, name: '' })
    setError(null)
  }
  const createDraft = async () => {
    const name = draft?.name.trim()
    if (!name || busy) return
    let created: string | undefined
    const ok = await act(async () => { created = (await api.createGraphEntity(game, { kind: 'storyline', name })).entityId })
    if (!ok) return
    setDraft(null)
    if (created) setSelectedId(created)
  }

  const select = (entity: GraphEntity) => setSelectedId(id => (id === entity.id ? null : entity.id))

  const node = (entity: GraphEntity) => (
    <EntityNode
      key={entity.id}
      entity={entity}
      imageUrl={imageUrl(entity)}
      tone={tone(entity.id)}
      onClick={() => select(entity)}
      onDragStart={startDrag({ type: 'entity', id: entity.id })}
      onDragEnd={endDrag}
    />
  )
  const sceneTile = (s: SceneMeta) => (
    <SceneTile
      key={s.id}
      scene={s}
      imageUrl={sceneImageUrl(s)}
      current={s.id === currentSceneId}
      tone={!highlight ? 'normal' : highlight.scenes.has(s.id) ? 'selected' : 'dim'}
      onOpen={() => onOpenScene(s)}
      {...(s.offStory ? {} : { onDragStart: startDrag({ type: 'scene', id: s.id }), onDragEnd: endDrag })}
    />
  )
  const locationNode = (n: LocationNode): ReactNode => (
    <div key={n.entity.id} className="flex flex-col gap-1">
      {node(n.entity)}
      {n.children.length > 0 && <div className="ml-3 pl-3 border-l border-[var(--accent)]/30 flex flex-col gap-1">{n.children.map(locationNode)}</div>}
    </div>
  )

  const renderLine = (line: GraphEntity, depth: number, seen: Set<string>): ReactNode => {
    if (seen.has(line.id)) return null
    seen.add(line.id)
    const isCollapsed = collapsed.has(line.id)
    const m = members.get(line.id)!
    const lineScenes = scenesByLine.get(line.id) ?? []
    const children = childLines.get(line.id) ?? []
    const scenesOpen = openScenes.has(line.id) && !isCollapsed
    const marked = highlight ? lineScenes.filter(s => highlight.scenes.has(s.id)).length : 0
    return (
      <div key={line.id} className="relative flex flex-col gap-3">
        {depth > 0 && <span className="absolute -left-6 top-7 w-6 h-px bg-[var(--accent)]/40" />}
        <div data-map-item className={`flex items-start self-start rounded-xl transition-shadow ${dropClass(line.id)}`} {...dropProps(line.id)}>
          <StorylineCard
            entity={line}
            imageUrl={imageUrl(line)}
            tone={tone(line.id)}
            current={line.id === currentStorylineId}
            collapsed={isCollapsed}
            hiddenSummary={isCollapsed ? [m.count > 0 && `${m.count} entit`, children.length > 0 && `${children.length} dílčích linek`].filter(Boolean).join(', ') : ''}
            sceneCount={lineScenes.length}
            markedScenes={marked}
            scenesOpen={scenesOpen}
            onSelect={() => select(line)}
            onToggle={() => setCollapsed(c => toggle(c, line.id))}
            onToggleScenes={() => setOpenScenes(s => toggle(s, line.id))}
          />
          {!isCollapsed && m.count > 0 && (
            <>
              <span className="w-8 h-px mt-7 bg-[var(--accent)]/40 flex-shrink-0" />
              <div className="flex gap-4 rounded-xl border border-[var(--accent)]/25 bg-black/30 p-2.5">
                {m.characters.length > 0 && <Group icon={GRAPH_KIND_META.character.icon} label={GRAPH_KIND_META.character.plural}>{m.characters.map(node)}</Group>}
                {m.locations.length > 0 && <Group icon={GRAPH_KIND_META.location.icon} label={GRAPH_KIND_META.location.plural}>{m.locations.map(locationNode)}</Group>}
                {m.others.length > 0 && <Group icon={GRAPH_KIND_META.other.icon} label={GRAPH_KIND_META.other.plural}>{m.others.map(node)}</Group>}
              </div>
            </>
          )}
        </div>
        {scenesOpen && (
          <div data-map-item className="flex flex-wrap gap-2 max-w-[56rem] pl-2">
            {lineScenes.length === 0 && <span className="text-xs opacity-70">Linka zatím nemá scény.</span>}
            {lineScenes.map(sceneTile)}
          </div>
        )}
        {!isCollapsed && children.length > 0 && (
          <div className="ml-6 pl-6 border-l border-[var(--accent)]/40 flex flex-col gap-6">
            {children.map(c => renderLine(c, depth + 1, seen))}
          </div>
        )}
      </div>
    )
  }

  const roots = childLines.get(null) ?? []
  const allCollapsed = storylines.length > 0 && storylines.every(s => collapsed.has(s.id))
  const seen = new Set<string>()

  return (
    <div className="fixed inset-0 z-40 bg-black/85 flex items-center justify-center p-4" onClick={onClose}>
      <div
        className="relative w-full h-full bg-[#0b0b0f] border-2 border-[var(--accent)]/60 rounded-xl overflow-hidden flex flex-col text-left text-sm text-[var(--text)]"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 px-4 py-2 border-b border-[var(--accent)]/30 flex-wrap">
          <div className="text-lg font-semibold text-[var(--accent)]">🗺️ Mapa grafu</div>
          <div className="text-xs opacity-70 flex-1 min-w-[12rem]">
            Tažením plochy posouváš, kolečkem zoomuješ. Klik na entitu ukáže, kde všude je a s čím souvisí.
            Dvojklik do prázdna založí linku; entitu nebo scénu přetáhni na linku a propojíš je.
          </div>
          {busy && <span className="text-xs text-[var(--accent)] animate-pulse">Ukládám…</span>}
          <button type="button" onClick={() => setCollapsed(allCollapsed ? new Set() : new Set(storylines.map(s => s.id)))} className={toolButton}>
            {allCollapsed ? 'Rozbalit vše' : 'Sbalit vše'}
          </button>
          <div className="flex items-center gap-1">
            <button type="button" onClick={() => zoomBy(1 / 1.25)} title="Oddálit" className={toolButton}>−</button>
            <button type="button" onClick={() => setView({ x: 32, y: 32, z: 1 })} title="Výchozí pohled" className={`${toolButton} w-14`}>{Math.round(view.z * 100)} %</button>
            <button type="button" onClick={() => zoomBy(1.25)} title="Přiblížit" className={toolButton}>+</button>
          </div>
          <button type="button" onClick={onClose} title="Zavřít" className="text-lg opacity-70 hover:opacity-100 cursor-pointer">✕</button>
        </div>

        <div
          ref={viewportRef}
          className="relative flex-1 overflow-hidden cursor-grab active:cursor-grabbing select-none touch-none"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={() => { drag.current = null }}
          onDoubleClick={onDoubleClick}
        >
          <div className="absolute left-0 top-0 origin-top-left w-max flex flex-col gap-8" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.z})` }}>
            {storylines.length === 0 && unattached.length === 0 && looseScenes.length === 0 && offStoryScenes.length === 0 && <p className="opacity-70">Graf je zatím prázdný – dvojklikem založíš první dějovou linku.</p>}
            {roots.map(r => renderLine(r, 0, seen))}
            {unattached.length > 0 && (
              <div className="flex flex-col gap-2">
                <div className="text-xs uppercase tracking-wide opacity-70" title="Entity bez vazby na dějovou linku">Mimo linky ({unattached.length})</div>
                <div data-map-item className="self-start flex flex-wrap gap-1.5 max-w-[56rem] rounded-xl border border-dashed border-[var(--accent)]/30 p-2.5">{unattached.map(node)}</div>
              </div>
            )}
            {(looseScenes.length > 0 || dragItem?.type === 'scene') && (
              <div className="flex flex-col gap-2">
                <div className="text-xs uppercase tracking-wide opacity-70" title="Scény bez dějové linky; scénu sem přetáhneš a linku jí zrušíš">🎬 Scény mimo linky ({looseScenes.length})</div>
                <div
                  data-map-item
                  className={`self-start flex flex-wrap gap-2 min-w-[16rem] min-h-[5.5rem] max-w-[56rem] rounded-xl border border-dashed border-[var(--accent)]/30 p-2.5 transition-shadow ${dropClass('none')}`}
                  {...dropProps('none')}
                >
                  {looseScenes.map(sceneTile)}
                </div>
              </div>
            )}
            {offStoryScenes.length > 0 && (
              <div className="flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => setOffStoryOpen(o => !o)}
                  title="Scény označené 🚫 Mimo příběh – nepatří do děje, grafu ani kontextu pro AI; jen pro info"
                  className="self-start flex items-center gap-1.5 text-xs uppercase tracking-wide opacity-60 hover:opacity-100 cursor-pointer"
                >
                  <span className="w-3">{offStoryOpen ? '▾' : '▸'}</span>🚫 Scény mimo příběh ({offStoryScenes.length})
                </button>
                {offStoryOpen && (
                  <div data-map-item className="self-start flex flex-wrap gap-2 max-w-[56rem] rounded-xl border border-dashed border-white/15 p-2.5 opacity-75">
                    {offStoryScenes.map(sceneTile)}
                  </div>
                )}
              </div>
            )}
            {draft && (
              <div data-map-item className="absolute w-72 rounded-xl border-2 border-dashed border-[var(--accent)] bg-black/85 p-2 flex flex-col gap-1.5 shadow-lg" style={{ left: draft.x, top: draft.y }}>
                <div className="text-[10px] uppercase tracking-wide opacity-75">{GRAPH_KIND_META.storyline.icon} Nová dějová linka</div>
                <input
                  type="text"
                  autoFocus
                  value={draft.name}
                  maxLength={100}
                  disabled={busy}
                  onChange={e => setDraft(d => (d ? { ...d, name: e.target.value } : d))}
                  onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void createDraft() } }}
                  onBlur={() => { if (!draft.name.trim() && !busy) setDraft(null) }}
                  placeholder="Zadej jméno dějové linky"
                  className="w-full px-2 py-1 rounded-md bg-black/60 border border-[var(--accent)]/50 focus:border-[var(--accent)] outline-none select-text text-sm"
                />
                <div className="text-[10px] opacity-60">Enter založí, Esc zruší.</div>
              </div>
            )}
          </div>
        </div>
        {error && (
          <div className="absolute left-3 bottom-3 max-w-md px-3 py-2 rounded-lg bg-red-900/80 border border-red-500 text-sm text-red-100 flex items-start gap-2">
            <span className="flex-1">{error}</span>
            <button type="button" onClick={() => setError(null)} title="Zavřít" className="opacity-70 hover:opacity-100 cursor-pointer">✕</button>
          </div>
        )}

        {selected && (
          <EntitySide
            entity={selected}
            graph={graph}
            imageUrl={imageUrl(selected)}
            sceneCount={highlight?.scenes.size ?? 0}
            onSelect={select}
            onOpen={() => onOpenEntity(selected)}
            onClose={() => setSelectedId(null)}
          />
        )}
      </div>
    </div>
  )
}

const toolButton = 'px-2 py-0.5 rounded-md text-[var(--text)] border border-[var(--accent)]/40 hover:border-[var(--accent)] transition-colors cursor-pointer text-xs'

const TONE_CLASS = {
  selected: 'border-[var(--accent)] ring-2 ring-[var(--accent)] bg-[var(--accent)]/20',
  related: 'border-amber-300 ring-1 ring-amber-300/70',
  dim: 'border-[var(--accent)]/20 opacity-35',
  normal: 'border-[var(--accent)]/35',
} as const

function Group({ icon, label, children }: { icon: string; label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 min-w-[9rem]">
      <div className="text-[10px] uppercase tracking-wide opacity-60">{icon} {label}</div>
      {children}
    </div>
  )
}

function Avatar({ entity, imageUrl, size }: { entity: GraphEntity; imageUrl: string | null; size: string }) {
  return (
    <span className={`${size} rounded-md overflow-hidden bg-gray-800 flex-shrink-0 flex items-center justify-center`}>
      {imageUrl ? <img src={imageUrl} alt="" draggable={false} className="w-full h-full object-cover" /> : GRAPH_KIND_META[entity.kind].icon}
    </span>
  )
}

interface DragHandlers {
  onDragStart: (e: ReactDragEvent) => void
  onDragEnd: () => void
}

function EntityNode({ entity, imageUrl, tone, onClick, onDragStart, onDragEnd }: { entity: GraphEntity; imageUrl: string | null; tone: keyof typeof TONE_CLASS; onClick: () => void } & DragHandlers) {
  return (
    <button
      type="button"
      draggable
      onClick={onClick}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      title={`${[entity.name, ...entity.aliases].join(' · ')}\nPřetáhni na dějovou linku a propojíš je.`}
      className={`flex items-center gap-2 pl-1 pr-2 py-1 rounded-lg border bg-black/60 hover:border-[var(--accent)] transition-colors cursor-pointer text-left ${TONE_CLASS[tone]}`}
    >
      <Avatar entity={entity} imageUrl={imageUrl} size="w-7 h-7" />
      <span className="max-w-[11rem] truncate">{entity.name}</span>
      {entity.hasSecret && <span className="text-xs" title="Má tajemství">🔒</span>}
    </button>
  )
}

function StorylineCard({ entity, imageUrl, tone, current, collapsed, hiddenSummary, sceneCount, markedScenes, scenesOpen, onSelect, onToggle, onToggleScenes }: {
  entity: GraphEntity
  imageUrl: string | null
  tone: keyof typeof TONE_CLASS
  current: boolean
  collapsed: boolean
  /** U sbalené linky: co je skryté */
  hiddenSummary: string
  sceneCount: number
  /** Kolik scén linky patří k vybrané entitě */
  markedScenes: number
  scenesOpen: boolean
  onSelect: () => void
  onToggle: () => void
  onToggleScenes: () => void
}) {
  const closed = entity.status === 'closed'
  return (
    <div className={`w-72 flex-shrink-0 rounded-xl border-2 bg-black/70 p-2 flex flex-col gap-1.5 ${TONE_CLASS[tone]} ${current ? 'shadow-[0_0_0_1px_var(--accent)]' : ''}`}>
      <div className="flex items-center gap-2">
        <button type="button" onClick={onToggle} title={collapsed ? 'Rozbalit linku' : 'Sbalit linku'} className="w-5 text-xs opacity-80 hover:opacity-100 cursor-pointer">{collapsed ? '▸' : '▾'}</button>
        <button type="button" onClick={onSelect} className="flex-1 min-w-0 flex items-center gap-2 text-left cursor-pointer">
          <Avatar entity={entity} imageUrl={imageUrl} size="w-9 h-9" />
          <span className="min-w-0 flex flex-col">
            <span className="font-semibold truncate" title={entity.name}>{entity.name}</span>
            <span className="text-[10px] uppercase tracking-wide opacity-75">
              {closed ? 'uzavřená' : 'aktivní'}{current && <span className="ml-1.5 text-[var(--accent)]">aktuální</span>}
            </span>
          </span>
        </button>
      </div>
      {firstLine(entity.state) && <div className="text-xs opacity-75 line-clamp-2" title={entity.state.trim()}>{firstLine(entity.state)}</div>}
      <div className="flex items-center gap-2 text-xs">
        <button
          type="button"
          onClick={onToggleScenes}
          disabled={collapsed}
          title={scenesOpen ? 'Skrýt scény' : 'Ukázat scény linky'}
          className={`px-1.5 py-0.5 rounded-md border transition-colors cursor-pointer disabled:cursor-default disabled:opacity-60 ${markedScenes > 0 ? 'border-[var(--accent)] text-[var(--accent)]' : 'border-[var(--accent)]/30 hover:border-[var(--accent)]'}`}
        >
          🎬 {markedScenes > 0 ? `${markedScenes} z ${sceneCount}` : sceneCount} {scenesOpen ? '▾' : '▸'}
        </button>
        {hiddenSummary && <span className="opacity-60 truncate">sbaleno: {hiddenSummary}</span>}
      </div>
    </div>
  )
}

/** Bez `onDragStart` dlaždice nejde táhnout (scéna mimo příběh) */
function SceneTile({ scene, imageUrl, current, tone, onOpen, onDragStart, onDragEnd }: { scene: SceneMeta; imageUrl: string | null; current: boolean; tone: 'selected' | 'dim' | 'normal'; onOpen: () => void } & Partial<DragHandlers>) {
  return (
    <button
      type="button"
      draggable={!!onDragStart}
      onClick={onOpen}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      title={`${scene.order} · ${scene.title}${scene.offStory ? ' (mimo příběh)' : ''} – otevřít scénu${onDragStart ? '\nPřetáhni na dějovou linku a přiřadíš ji scéně.' : ''}`}
      className={`relative w-28 h-[4.5rem] rounded-lg overflow-hidden border-2 bg-gray-900 cursor-pointer text-left hover:border-[var(--accent)] transition-colors ${TONE_CLASS[tone]} ${current ? 'outline outline-2 outline-white/70' : ''}`}
    >
      {imageUrl
        ? <img src={imageUrl} alt="" draggable={false} className="absolute inset-0 w-full h-full object-cover" />
        : <span className="absolute inset-0 flex items-center justify-center text-2xl opacity-40">🎬</span>}
      <span className="absolute inset-x-0 bottom-0 bg-black/70 px-1 py-0.5 text-[10px] leading-tight truncate">{scene.order} · {scene.title}</span>
    </button>
  )
}

function EntitySide({ entity, graph, imageUrl, sceneCount, onSelect, onOpen, onClose }: {
  entity: GraphEntity
  graph: GraphSnapshot
  imageUrl: string | null
  sceneCount: number
  onSelect: (entity: GraphEntity) => void
  onOpen: () => void
  onClose: () => void
}) {
  const links = linksOf(graph, entity.id)
  const meta = GRAPH_KIND_META[entity.kind]
  return (
    <aside className="absolute right-3 top-14 bottom-3 w-80 rounded-xl border border-[var(--accent)]/50 bg-[#111]/95 p-3 flex flex-col gap-2 overflow-y-auto">
      <div className="flex items-start gap-2">
        <Avatar entity={entity} imageUrl={imageUrl} size="w-14 h-14" />
        <div className="flex-1 min-w-0">
          <div className="text-[10px] uppercase tracking-wide opacity-70">{meta.icon} {meta.label}{entity.status === 'closed' ? ' · uzavřená' : ''}</div>
          <div className="font-semibold text-[var(--accent)] break-words">{entity.name}</div>
          {entity.aliases.length > 0 && <div className="text-xs opacity-75">aka {entity.aliases.join(', ')}</div>}
        </div>
        <button type="button" onClick={onClose} title="Zrušit výběr" className="opacity-70 hover:opacity-100 cursor-pointer">✕</button>
      </div>
      <button type="button" onClick={onOpen} className="self-start px-3 py-1 rounded-lg bg-[var(--accent)] text-white text-xs font-semibold hover:opacity-80 transition-opacity cursor-pointer">
        Otevřít detail
      </button>
      <div className="text-xs opacity-80">
        🎬 {sceneCount} {sceneCount === 1 ? 'scéna' : sceneCount >= 2 && sceneCount <= 4 ? 'scény' : 'scén'}
        {entity.hasSecret && <span className="ml-2" title="Tajemství uvidíš v detailu po odkrytí">🔒 má tajemství</span>}
      </div>
      <div>
        <div className="text-[10px] uppercase tracking-wide opacity-60 mb-0.5">Stav</div>
        <div className="whitespace-pre-wrap text-xs">{entity.state.trim() || <span className="opacity-60">(bez popsaného stavu)</span>}</div>
      </div>
      <div>
        <div className="text-[10px] uppercase tracking-wide opacity-60 mb-0.5">Vazby ({links.length})</div>
        {links.length === 0 && <div className="text-xs opacity-60">Žádné.</div>}
        <ul className="flex flex-col gap-1">
          {links.map(({ link, other }) => (
            <li key={link.id} className="text-xs">
              <button type="button" onClick={() => onSelect(other)} className="font-semibold text-amber-200 hover:underline cursor-pointer">
                {GRAPH_KIND_META[other.kind].icon} {other.name}
              </button>
              {link.note.trim() && <span className="opacity-80"> – {link.note.trim()}</span>}
            </li>
          ))}
        </ul>
      </div>
    </aside>
  )
}
