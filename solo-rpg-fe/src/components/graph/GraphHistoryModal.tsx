import { useEffect, useMemo, useState } from 'react'
import type { GraphSnapshot, SceneMeta } from '@solo-rpg/shared'
import { inputClass } from '../../utils/forms'
import { GRAPH_KIND_META, GRAPH_TABS, byName } from '../../utils/graph'
import GraphHistory from './GraphHistory'

interface GraphHistoryModalProps {
  game: string
  graph: GraphSnapshot
  scenes: SceneMeta[]
  /** Po vrácení nebo obnovení – graf se změnil */
  onChanged: () => Promise<void>
  onClose: () => void
}

/** Historie změn grafu za celou kampaň: běhy AI i ruční úpravy, filtr podle scény a entity */
export default function GraphHistoryModal({ game, graph, scenes, onChanged, onClose }: GraphHistoryModalProps) {
  const [sceneId, setSceneId] = useState('')
  const [entityId, setEntityId] = useState('')

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const names = useMemo(() => new Map([...graph.entities.map(e => [e.id, e.name] as const), ...scenes.map(s => [s.id, s.title] as const)]), [graph, scenes])
  const sortedScenes = useMemo(() => [...scenes].sort((a, b) => a.order - b.order), [scenes])
  const query = useMemo(() => ({ sceneId: sceneId || undefined, entityId: entityId || undefined }), [sceneId, entityId])

  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-label="Historie změn kampaně"
        className="bg-[#111] border-2 border-[var(--accent)]/60 rounded-xl p-6 w-[820px] max-w-full h-[90vh] max-h-full flex flex-col gap-3 text-left text-sm text-[var(--text)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3">
          <h2 className="text-xl font-bold text-[var(--accent)] whitespace-nowrap">🕘 Historie změn kampaně</h2>
          <button
            type="button"
            onClick={onClose}
            title="Zavřít (Esc)"
            className="ml-auto w-8 h-8 rounded-md border border-[var(--accent)]/40 text-[var(--accent)] hover:border-[var(--accent)] transition-colors flex-shrink-0"
          >
            ✕
          </button>
        </div>
        <div className="flex gap-2 flex-col sm:flex-row">
          <select value={sceneId} onChange={(e) => setSceneId(e.target.value)} title="Jen změny z dané scény" className={`${inputClass} flex-1 min-w-0 py-1`}>
            <option value="">🎬 Všechny scény</option>
            {sortedScenes.map(s => (
              <option key={s.id} value={s.id}>{String(s.order).padStart(2, '0')} · {s.title}</option>
            ))}
          </select>
          <select value={entityId} onChange={(e) => setEntityId(e.target.value)} title="Jen změny dané entity" className={`${inputClass} flex-1 min-w-0 py-1`}>
            <option value="">🧩 Všechny entity</option>
            {GRAPH_TABS.map(kind => {
              const ofKind = graph.entities.filter(e => e.kind === kind).sort(byName)
              if (ofKind.length === 0) return null
              return (
                <optgroup key={kind} label={`${GRAPH_KIND_META[kind].icon} ${GRAPH_KIND_META[kind].plural}`}>
                  {ofKind.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
                </optgroup>
              )
            })}
          </select>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto pr-1">
          <GraphHistory game={game} query={query} names={names} scenes={scenes} onChanged={onChanged} />
        </div>
      </div>
    </div>
  )
}
