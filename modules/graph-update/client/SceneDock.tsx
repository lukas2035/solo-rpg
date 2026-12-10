import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useCampaign, useCampaignActions } from '@solo-rpg/module-sdk/client'
import { inputBarButtonClass, inputClass } from '@solo-rpg/module-sdk/ui'
import type { GraphChange } from '@solo-rpg/shared'
import type { Proposal, UpdateResult } from '../shared/index.js'
import { KIND_LABEL, STATE_LABEL, buttonClass, describeChange, errorMessage, formatTime, nameMap, skipReason } from './labels.js'
import { useUpdateApi } from './api.js'
import { useUpdate } from './updateContext.js'

/** Výsledek posledního běhu scény; znovu se načte po dokončené scéně ve frontě a po změně grafu */
function useSceneResult(sceneId: string, enabled: boolean) {
  const api = useUpdateApi()
  const { version } = useUpdate()
  const { graph } = useCampaign()
  const [loaded, setLoaded] = useState<{ sceneId: string; result: UpdateResult } | null>(null)
  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    api.result(sceneId).then(
      result => { if (!cancelled) setLoaded({ sceneId, result }) },
      () => undefined, // panel zůstane bez výsledku
    )
    return () => { cancelled = true }
  }, [api, sceneId, enabled, version, graph])
  return { result: loaded?.sceneId === sceneId ? loaded.result : null, setResult: (result: UpdateResult) => setLoaded({ sceneId, result }) }
}

/** Tlačítko u psaní hrané scény i v liště prózy: otevře panel aktualizace grafu u scény */
export function DockToggle({ sceneId }: { sceneId: string }) {
  const update = useUpdate()
  const running = update.status?.running === sceneId
  const queued = update.status?.queued.includes(sceneId) ?? false
  const open = update.dockOpen
  return (
    <button
      type="button"
      onClick={() => update.setDockOpen(!open)}
      title="Aktualizace grafu: co AI ze scény zapsala do grafu entit, návrhy k potvrzení a ruční spuštění"
      className={`${inputBarButtonClass} ${open ? 'bg-[var(--accent)]/20' : ''} ${running ? 'animate-pulse' : ''}`}
    >
      🕸{running ? ' …' : queued ? ' ⏳' : ''}
    </button>
  )
}

/** Panel u scény (sloty `scene.dock` a `scene.proseDock`) */
export function SceneDock({ sceneId }: { sceneId: string }) {
  const update = useUpdate()
  const open = update.dockOpen
  const { result, setResult } = useSceneResult(sceneId, true)
  const pending = result?.proposals.filter(p => p.status === 'pending') ?? []
  const running = update.status?.running === sceneId
  const queued = update.status?.queued.includes(sceneId) ?? false

  if (!open && !running && pending.length === 0) return null
  if (!open) {
    return (
      <button
        type="button"
        onClick={() => update.setDockOpen(true)}
        className={`self-start px-3 py-1 rounded-lg border border-[var(--accent)]/40 bg-black/80 text-sm text-left ${running ? 'animate-pulse' : ''}`}
      >
        🕸 {running ? 'Zapisuji scénu do grafu…' : `Aktualizace grafu: ${pending.length} ${pending.length === 1 ? 'návrh čeká' : 'návrhy čekají'} na potvrzení`}
      </button>
    )
  }

  const stateText = running ? 'zapisuji do grafu…' : queued ? 'čeká ve frontě' : result ? STATE_LABEL[result.state] : '…'
  return (
    <div className="flex flex-col gap-2 max-h-[45vh] overflow-y-auto px-3 py-2 rounded-lg border border-[var(--accent)]/40 bg-black/90 text-sm text-left text-[var(--text)]">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">🕸 Aktualizace grafu</span>
        <span className={`text-xs opacity-70 ${running ? 'animate-pulse' : ''}`}>
          {stateText}
          {result?.processedAt && !running ? ` · naposledy ${formatTime(result.processedAt)}` : ''}
        </span>
        <span className="ml-auto flex gap-2">
          <button
            type="button"
            disabled={running || queued || result?.state === 'empty'}
            onClick={() => void update.requestUpdate(sceneId)}
            title="AI porovná scénu s grafem a zapíše rozdíly (nové entity, stavy, vazby, místo scény)"
            className={buttonClass}
          >
            🕸 Aktualizovat graf
          </button>
          <button type="button" onClick={() => update.setDockOpen(false)} title="Zavřít panel" className={buttonClass}>✕</button>
        </span>
      </div>
      {update.status?.lastError?.sceneId === sceneId && (
        <p className="text-xs text-red-300">Poslední pokus selhal: {update.status.lastError.message}</p>
      )}
      {result && result.runId && <RunChanges sceneId={sceneId} result={result} onResult={setResult} />}
    </div>
  )
}

function RunChanges({ sceneId, result, onResult }: { sceneId: string; result: UpdateResult; onResult(result: UpdateResult): void }) {
  const { graph, scenes } = useCampaign()
  const { revertGraphChange, revertGraphRun, notify, showGenerationRun } = useCampaignActions()
  const names = useMemo(() => nameMap(graph, scenes), [graph, scenes])
  const [busy, setBusy] = useState(false)
  const reverted = new Set(result.reverted)
  const revertable = result.applied.filter(c => !reverted.has(c.id))

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await fn()
    } catch (error) {
      notify(errorMessage(error, 'Změnu se nepodařilo vrátit.'), 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <Proposals sceneId={sceneId} proposals={result.proposals} onResult={onResult} />
      <details open={result.applied.length > 0 && result.applied.length <= 12}>
        <summary className="cursor-pointer select-none">
          Provedené změny ({result.applied.length})
          <span className="ml-2 inline-flex gap-2" onClick={e => e.preventDefault()}>
            {revertable.length > 0 && (
              <button
                type="button"
                disabled={busy}
                onClick={() => { if (window.confirm('Vrátit všechny změny z tohoto běhu?')) void act(() => revertGraphRun(result.runId!)) }}
                className={buttonClass}
              >
                ↩ Vrátit celý běh
              </button>
            )}
            <button type="button" onClick={() => showGenerationRun(result.runId!)} title="Stopa běhu: co AI dostala a co odpověděla" className={buttonClass}>🔍</button>
          </span>
        </summary>
        {result.applied.length === 0 && <p className="text-xs opacity-60 mt-1">AI v grafu nic neměnila.</p>}
        <ul className="flex flex-col gap-1 mt-1">
          {result.applied.map(change => (
            <ChangeItem key={change.id} change={change} names={names} reverted={reverted.has(change.id)}>
              {!reverted.has(change.id) && (
                <button type="button" disabled={busy} onClick={() => void act(() => revertGraphChange(change.id))} className={buttonClass}>↩ vrátit</button>
              )}
            </ChangeItem>
          ))}
        </ul>
      </details>
      {result.skipped.length > 0 && (
        <details>
          <summary className="cursor-pointer select-none">Přeskočené změny ({result.skipped.length})</summary>
          <ul className="flex flex-col gap-1 mt-1">
            {result.skipped.map(change => (
              <ChangeItem key={change.id} change={change} names={names} note={skipReason(change)} />
            ))}
          </ul>
        </details>
      )}
      {result.dropped.length > 0 && (
        <details>
          <summary className="cursor-pointer select-none">Zahozené návrhy AI ({result.dropped.length})</summary>
          <ul className="flex flex-col gap-1 mt-1">
            {result.dropped.map((d, i) => (
              <li key={i} className="text-xs">
                <span className="opacity-80">{d.label}</span> <span className="opacity-50">– {d.reason}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}

function ChangeItem({ change, names, reverted = false, note, children }: { change: GraphChange; names: Map<string, string>; reverted?: boolean; note?: string; children?: ReactNode }) {
  const { subject, text } = describeChange(change, names)
  return (
    <li className={`flex items-start gap-2 text-xs ${reverted ? 'opacity-40 line-through' : ''}`}>
      <span className="flex-1">
        <span className="font-semibold">{subject}</span> <span className="opacity-80">{text}</span>
        {note && <span className="opacity-50"> – {note}</span>}
      </span>
      {children}
    </li>
  )
}

/** Návrhy nových entit (druhy „zeptat se“): zaškrtávací seznam s upravitelným názvem a stavem */
function Proposals({ sceneId, proposals, onResult }: { sceneId: string; proposals: Proposal[]; onResult(result: UpdateResult): void }) {
  const api = useUpdateApi()
  const { notify, refreshGraph } = useCampaignActions()
  const pending = proposals.filter(p => p.status === 'pending')
  const [checked, setChecked] = useState<Record<string, boolean>>({})
  const [edits, setEdits] = useState<Record<string, { name: string; state: string }>>({})
  const [busy, setBusy] = useState(false)
  if (pending.length === 0) return null

  const isChecked = (p: Proposal) => checked[p.id] ?? true
  const editOf = (p: Proposal) => edits[p.id] ?? { name: p.name, state: p.state }
  const setEdit = (p: Proposal, patch: Partial<{ name: string; state: string }>) => setEdits(prev => ({ ...prev, [p.id]: { ...editOf(p), ...patch } }))

  const decide = async (accept: boolean) => {
    const chosen = pending.filter(isChecked)
    if (!chosen.length) return
    setBusy(true)
    try {
      let last: UpdateResult | null = null
      for (const p of chosen) {
        const edit = editOf(p)
        last = accept
          ? await api.accept(sceneId, p.id, { name: edit.name.trim() || p.name, state: edit.state })
          : await api.reject(sceneId, p.id)
      }
      if (last) onResult(last)
      if (accept) await refreshGraph()
    } catch (error) {
      notify(errorMessage(error, 'Návrh se nepodařilo zpracovat.'), 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-2 p-2 rounded-md border border-[var(--accent)]/30">
      <span className="font-semibold">Návrhy k potvrzení ({pending.length})</span>
      {pending.map(p => {
        const edit = editOf(p)
        return (
          <label key={p.id} className="flex items-start gap-2">
            <input type="checkbox" checked={isChecked(p)} onChange={e => setChecked(prev => ({ ...prev, [p.id]: e.target.checked }))} className="mt-1.5" />
            <span className="flex-1 flex flex-col gap-1">
              <span className="flex items-center gap-2">
                <input value={edit.name} onChange={e => setEdit(p, { name: e.target.value })} className={`${inputClass} flex-1`} />
                <span className="text-xs opacity-60">{KIND_LABEL[p.kind]}{p.sceneLocation ? ' · místo scény' : ''}</span>
              </span>
              <textarea value={edit.state} onChange={e => setEdit(p, { state: e.target.value })} rows={2} placeholder="Stav" className={`${inputClass} resize-y text-xs`} />
              {p.links.length > 0 && <span className="text-xs opacity-60">+ {p.links.length === 1 ? '1 vazba' : `${p.links.length} vazby`}</span>}
            </span>
          </label>
        )
      })}
      <div className="flex gap-2">
        <button type="button" disabled={busy} onClick={() => void decide(true)} className={buttonClass}>✓ Založit zaškrtnuté</button>
        <button type="button" disabled={busy} onClick={() => void decide(false)} className={buttonClass}>✕ Odmítnout zaškrtnuté</button>
      </div>
    </div>
  )
}
