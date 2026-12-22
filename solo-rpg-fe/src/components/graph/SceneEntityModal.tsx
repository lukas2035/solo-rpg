import { useEffect, useMemo, useState } from 'react'
import type { GraphEntityKind, GraphSnapshot, SceneMeta } from '@solo-rpg/shared'
import * as api from '../../utils/api'
import { useBackdropClose } from '../../utils/backdropClose'
import { inputClass } from '../../utils/forms'
import { byName, GRAPH_KIND_META, GRAPH_TABS } from '../../utils/graph'

interface SceneEntityModalProps {
  game: string
  graph: GraphSnapshot
  scene: SceneMeta
  onChanged: () => Promise<void>
  onClose: () => void
}

const NEW_KINDS: GraphEntityKind[] = ['character', 'location', 'other']

/**
 * „Nová entita“ ze scény: založí postavu, místo nebo ostatní a rovnou ji připojí k lince scény s větou o vztahu
 * (může zůstat prázdná – doplní ji AI). Stejně jde připojit existující entitu.
 */
export default function SceneEntityModal({ game, graph, scene, onChanged, onClose }: SceneEntityModalProps) {
  const storyline = graph.entities.find(e => e.id === scene.storylineId) ?? null
  const [mode, setMode] = useState<'new' | 'existing'>('new')
  const [kind, setKind] = useState<GraphEntityKind>('character')
  const [name, setName] = useState('')
  const [existingId, setExistingId] = useState('')
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [conflictId, setConflictId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const backdropProps = useBackdropClose(onClose)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  /** K připojení: vše kromě linky samotné a toho, co už k ní připojené je */
  const candidates = useMemo(() => {
    const linked = new Set(storyline ? graph.links.filter(l => l.fromId === storyline.id || l.toId === storyline.id).map(l => (l.fromId === storyline.id ? l.toId : l.fromId)) : [])
    return graph.entities.filter(e => e.id !== storyline?.id && !linked.has(e.id))
  }, [graph, storyline])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    setError(null)
    setConflictId(null)
    let targetId = existingId
    if (mode === 'new' && !name.trim()) return setError('Vyplň jméno.')
    if (mode === 'existing' && !targetId) return setError('Vyber entitu.')
    setBusy(true)
    try {
      if (mode === 'new') targetId = (await api.createGraphEntity(game, { kind, name: name.trim() })).entityId!
      if (storyline) await api.setGraphLink(game, storyline.id, targetId, note.trim())
      await onChanged()
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Uložení selhalo.')
      if (err instanceof api.ApiError && err.existingId) setConflictId(err.existingId)
    } finally {
      setBusy(false)
    }
  }

  const conflict = conflictId ? graph.entities.find(e => e.id === conflictId) : undefined

  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4" {...backdropProps}>
      <form onSubmit={handleSubmit} onClick={(e) => e.stopPropagation()} className="bg-[#111] border-2 border-[var(--accent)]/60 rounded-xl p-6 w-[560px] max-w-full max-h-full overflow-y-auto flex flex-col gap-4 text-[var(--text)] text-left">
        <h2 className="text-xl font-bold text-[var(--accent)]">Entita do scény „{scene.title}“</h2>
        <p className="text-sm opacity-80 -mt-2">
          {storyline
            ? <>Připojí se k dějové lince <b>{GRAPH_KIND_META.storyline.icon} {storyline.name}</b>.</>
            : 'Scéna nepatří do žádné dějové linky – entita se jen založí, k ničemu se nepřipojí.'}
        </p>

        <div className="flex gap-2">
          {(['new', 'existing'] as const).map(m => (
            <button key={m} type="button" onClick={() => setMode(m)} disabled={m === 'existing' && !storyline} className={`px-3 py-1 rounded-md text-sm border disabled:opacity-40 ${mode === m ? 'border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--accent)]' : 'border-[var(--accent)]/30 opacity-70 hover:opacity-100'}`}>
              {m === 'new' ? 'Nová' : 'Připojit existující'}
            </button>
          ))}
        </div>

        {mode === 'new' ? (
          <div className="flex gap-2">
            <select value={kind} onChange={(e) => setKind(e.target.value as GraphEntityKind)} className={`${inputClass} w-auto`}>
              {NEW_KINDS.map(k => <option key={k} value={k}>{GRAPH_KIND_META[k].icon} {GRAPH_KIND_META[k].label}</option>)}
            </select>
            <input type="text" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder={kind === 'character' ? 'Jméno Příjmení' : 'Název'} className={`${inputClass} flex-1`} />
          </div>
        ) : (
          <select value={existingId} onChange={(e) => setExistingId(e.target.value)} className={inputClass}>
            <option value="">— vyber —</option>
            {GRAPH_TABS.map(k => {
              const ofKind = candidates.filter(e => e.kind === k).sort(byName)
              return ofKind.length ? (
                <optgroup key={k} label={GRAPH_KIND_META[k].plural}>
                  {ofKind.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
                </optgroup>
              ) : null
            })}
          </select>
        )}

        {storyline && (
          <label className="flex flex-col gap-1 text-sm">
            Vztah k lince <span className="opacity-60">(jedna věta; může zůstat prázdná – doplní ji AI)</span>
            <input type="text" value={note} onChange={(e) => setNote(e.target.value)} placeholder="např. hlídá sklady v noci" className={inputClass} />
          </label>
        )}

        {error && <div className="px-3 py-2 rounded-lg bg-red-900/70 border border-red-500 text-sm text-red-100">{error}</div>}
        {conflict && storyline && (
          <button type="button" onClick={() => { setMode('existing'); setExistingId(conflict.id); setError(null); setConflictId(null) }} className="self-start px-2 py-1 rounded-md border border-[var(--accent)]/40 text-xs hover:border-[var(--accent)]">
            Připojit existující „{conflict.name}“
          </button>
        )}

        <div className="flex gap-3 justify-end">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg border border-[var(--accent)]/40 hover:border-[var(--accent)] transition-colors">Zrušit</button>
          <button type="submit" disabled={busy} className="px-4 py-2 rounded-lg bg-[var(--accent)] text-white font-semibold hover:opacity-80 transition-opacity disabled:opacity-50">
            {busy ? 'Ukládám…' : mode === 'new' ? 'Založit' : 'Připojit'}
          </button>
        </div>
      </form>
    </div>
  )
}
