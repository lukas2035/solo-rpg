import { useCallback, useEffect, useState } from 'react'
import type { GraphChange, GraphChangesQuery, SceneMeta } from '@solo-rpg/shared'
import * as api from '../../utils/api'
import { changeTitle, changeValue } from '../../utils/graph'

interface GraphHistoryProps {
  game: string
  query: GraphChangesQuery
  /** Jména entit podle id (i pro popis vazeb) */
  names: Map<string, string>
  scenes: SceneMeta[]
  /** Po vrácení nebo obnovení – graf se změnil */
  onChanged: () => Promise<void>
}

const PAGE = 50
/** Pole, u kterých má smysl „obnovit tuto verzi“ */
const RESTORABLE = new Set(['name', 'aliases', 'state', 'secret', 'notes', 'status', 'parent', 'image'])

const formatTime = (ms: number) => new Date(ms).toLocaleString('cs-CZ', { day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' })

/** Po sobě jdoucí změny jednoho běhu (AI) jako skupina; ruční změny každá zvlášť */
interface ChangeGroup {
  runId?: string
  items: GraphChange[]
}

function groupByRun(changes: GraphChange[]): ChangeGroup[] {
  const groups: ChangeGroup[] = []
  for (const change of changes) {
    const last = groups[groups.length - 1]
    if (change.runId && last?.runId === change.runId) last.items.push(change)
    else groups.push({ runId: change.runId, items: [change] })
  }
  return groups
}

/**
 * Seznam změn grafu od nejnovější: před a po, kdo a ze které scény; vrátit / obnovit tuto verzi. Změny jednoho běhu
 * AI jsou pohromadě s „vrátit celý běh“. Bez `query.entityId` (historie kampaně) se u změny ukazuje i entita.
 */
export default function GraphHistory({ game, query, names, scenes, onChanged }: GraphHistoryProps) {
  const [changes, setChanges] = useState<GraphChange[] | null>(null)
  const [reveal, setReveal] = useState(false)
  const [hasMore, setHasMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const queryKey = JSON.stringify(query)

  const load = useCallback(async () => {
    try {
      const list = await api.listGraphChanges(game, { ...(JSON.parse(queryKey) as GraphChangesQuery), limit: PAGE }, reveal)
      setChanges(list)
      setHasMore(list.length === PAGE)
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Historii se nepodařilo načíst.')
    }
  }, [game, queryKey, reveal])
  useEffect(() => { void load() }, [load])

  const loadMore = async () => {
    if (!changes?.length) return
    const more = await api.listGraphChanges(game, { ...query, limit: PAGE, beforeId: changes[changes.length - 1].id }, reveal)
    setChanges([...changes, ...more])
    setHasMore(more.length === PAGE)
  }

  const act = async (fn: () => Promise<unknown>) => {
    if (busy) return
    setBusy(true)
    try {
      await fn()
      await onChanged()
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Akce selhala.')
    } finally {
      setBusy(false)
    }
  }

  const sceneTitle = (id?: string) => (id ? scenes.find(s => s.id === id)?.title ?? 'smazaná scéna' : null)
  const anyHidden = changes?.some(c => c.hidden) ?? false
  const showSubject = !query.entityId

  /** Jedna změna; `inRun` = je ve skupině běhu (scénu, čas a vrácení běhu ukazuje hlavička skupiny) */
  const renderItem = (change: GraphChange, inRun: boolean) => {
    const fromScene = inRun ? null : sceneTitle(change.sceneId)
    const isUpdate = change.op === 'entity.update' && change.field && RESTORABLE.has(change.field)
    const showValues = change.op === 'entity.update' || change.op === 'link.set' || change.op.startsWith('scene.')
    const subject = showSubject && change.entityId && !change.op.startsWith('scene.') ? names.get(change.entityId) ?? 'smazaná entita' : null
    return (
      <li key={change.id} className={`rounded-md border border-[var(--accent)]/25 bg-black/40 px-2.5 py-2 flex flex-col gap-1 ${change.skipped ? 'opacity-60' : ''}`}>
        <div className="flex flex-wrap items-center gap-x-2 text-xs opacity-80">
          {subject && <span className="font-semibold">{subject} ·</span>}
          <span className="font-semibold text-[var(--accent)]">{changeTitle(change, names, query.entityId)}</span>
          {!inRun && <span>{change.by === 'ai' ? '🤖 AI' : '✍️ hráč'}</span>}
          {fromScene && <span>🎬 {fromScene}</span>}
          {!inRun && <span>{formatTime(change.createdAt)}</span>}
          {change.revertOf !== undefined && <span>↩ vrácení</span>}
          {change.skipped && <span title="Změna se neprovedla">⏭ přeskočeno ({change.skipped === 'newer' ? 'hodnota je z pozdější scény' : 'větu napsal hráč'})</span>}
        </div>
        {showValues && (
          change.hidden ? (
            <div className="text-xs opacity-70">🔒 hodnota je skrytá</div>
          ) : (
            <div className="grid grid-cols-[auto_1fr] gap-x-2 text-xs">
              <span className="opacity-60">před</span>
              <span className="whitespace-pre-wrap break-words line-clamp-4">{changeValue(change.before, names)}</span>
              <span className="opacity-60">po</span>
              <span className="whitespace-pre-wrap break-words line-clamp-4">{changeValue(change.after, names)}</span>
            </div>
          )
        )}
        {!change.skipped && (
          <div className="flex gap-2">
            {change.op !== 'entity.merge' && (
              <button type="button" disabled={busy} onClick={() => void act(() => api.revertGraphChange(game, change.id))} className="text-xs px-2 py-0.5 rounded border border-[var(--accent)]/40 hover:border-[var(--accent)] disabled:opacity-50">
                ↩ Vrátit
              </button>
            )}
            {isUpdate && (
              <button type="button" disabled={busy} onClick={() => void act(() => api.restoreGraphChange(game, change.id, 'after'))} title="Nastavit hodnotu, kterou tato změna zapsala" className="text-xs px-2 py-0.5 rounded border border-[var(--accent)]/40 hover:border-[var(--accent)] disabled:opacity-50">
                ⟲ Obnovit tuto verzi
              </button>
            )}
          </div>
        )}
      </li>
    )
  }

  if (error && !changes) return <p className="text-sm text-red-300">{error}</p>
  if (!changes) return <p className="text-sm opacity-70">Načítám…</p>
  if (changes.length === 0) return <p className="text-sm opacity-70">Zatím žádné změny.</p>

  return (
    <div className="flex flex-col gap-2 text-sm text-[var(--text)] text-left">
      {(anyHidden || reveal) && (
        <button type="button" onClick={() => setReveal(r => !r)} className="self-start text-xs px-2 py-1 rounded-md border border-[var(--accent)]/40 hover:border-[var(--accent)]">
          {reveal ? '🔒 Skrýt tajemství' : '🔓 Odkrýt tajemství v historii'}
        </button>
      )}
      {error && <p className="text-xs text-red-300">{error}</p>}
      <ul className="flex flex-col gap-2">
        {groupByRun(changes).map(group => {
          if (!group.runId) return renderItem(group.items[0], false)
          const first = group.items[0]
          const fromScene = sceneTitle(first.sceneId)
          const revertable = group.items.some(c => !c.skipped && c.revertOf === undefined)
          return (
            <li key={`run-${group.runId}-${first.id}`} className="rounded-lg border border-[var(--accent)]/50 p-2 flex flex-col gap-1.5">
              <div className="flex flex-wrap items-center gap-x-2 text-xs">
                <span className="font-semibold text-[var(--accent)]">{first.by === 'ai' ? '🤖 Běh AI' : '✍️ Hromadná úprava'}</span>
                {fromScene && <span className="opacity-80">🎬 {fromScene}</span>}
                <span className="opacity-80">{formatTime(first.createdAt)}</span>
                <span className="opacity-60">{group.items.length} {group.items.length === 1 ? 'změna' : group.items.length < 5 ? 'změny' : 'změn'}</span>
                {revertable && (
                  <button type="button" disabled={busy} onClick={() => { if (window.confirm('Vrátit všechny změny z tohoto běhu?')) void act(() => api.revertGraphRun(game, group.runId!)) }} className="ml-auto px-2 py-0.5 rounded border border-[var(--accent)]/40 hover:border-[var(--accent)] disabled:opacity-50">
                    ↩ Vrátit celý běh
                  </button>
                )}
              </div>
              <ul className="flex flex-col gap-1.5">{group.items.map(change => renderItem(change, true))}</ul>
            </li>
          )
        })}
      </ul>
      {hasMore && (
        <button type="button" onClick={() => void loadMore()} className="self-center text-xs px-3 py-1 rounded-md border border-[var(--accent)]/40 hover:border-[var(--accent)]">
          Načíst starší
        </button>
      )}
    </div>
  )
}
