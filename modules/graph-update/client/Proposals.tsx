import { useEffect, useState } from 'react'
import { useCampaign, useCampaignActions } from '@solo-rpg/module-sdk/client'
import { inputClass } from '@solo-rpg/module-sdk/ui'
import type { Proposal, ScenePendingProposals } from '../shared/index.js'
import { KIND_LABEL, buttonClass, errorMessage } from './labels.js'
import { useUpdateApi } from './api.js'
import { useUpdate } from './updateContext.js'

type Edit = { name: string; state: string }

/**
 * Návrhy nových entit (druhy „zeptat se“) ze všech scén: zaškrtávací seznam po scénách s upravitelným názvem a stavem.
 * Načte se znovu po každé změně stavu fronty (nový běh může přidat návrhy).
 */
export function PendingProposals() {
  const api = useUpdateApi()
  const update = useUpdate()
  const { scenes } = useCampaign()
  const { notify, refreshGraph } = useCampaignActions()
  const [groups, setGroups] = useState<ScenePendingProposals[] | null>(null)
  const [unchecked, setUnchecked] = useState<Set<string>>(new Set())
  const [edits, setEdits] = useState<Record<string, Edit>>({})
  const [busy, setBusy] = useState(false)
  const pendingCount = update.status?.pendingProposals ?? 0

  useEffect(() => {
    let cancelled = false
    api.proposals().then(
      next => { if (!cancelled) setGroups(next) },
      error => { if (!cancelled) notify(errorMessage(error, 'Návrhy se nepodařilo načíst.'), 'error') },
    )
    return () => { cancelled = true }
  }, [api, notify, pendingCount, update.version])

  if (!groups || groups.length === 0) return null

  const all = groups.flatMap(g => g.proposals.map(p => ({ sceneId: g.sceneId, proposal: p })))
  const sceneTitle = (id: string) => scenes.find(s => s.id === id)?.title ?? id
  const isChecked = (p: Proposal) => !unchecked.has(p.id)
  const toggle = (p: Proposal, on: boolean) => setUnchecked(prev => {
    const next = new Set(prev)
    if (on) next.delete(p.id)
    else next.add(p.id)
    return next
  })
  const editOf = (p: Proposal): Edit => edits[p.id] ?? { name: p.name, state: p.state }
  const setEdit = (p: Proposal, patch: Partial<Edit>) => setEdits(prev => ({ ...prev, [p.id]: { ...editOf(p), ...patch } }))
  const chosen = all.filter(item => isChecked(item.proposal))

  const decide = async (accept: boolean) => {
    if (!chosen.length) return
    setBusy(true)
    try {
      for (const { sceneId, proposal } of chosen) {
        const edit = editOf(proposal)
        if (accept) await api.accept(sceneId, proposal.id, { name: edit.name.trim() || proposal.name, state: edit.state })
        else await api.reject(sceneId, proposal.id)
      }
    } catch (error) {
      notify(errorMessage(error, 'Návrh se nepodařilo zpracovat.'), 'error')
    } finally {
      // I po chybě: část návrhů už mohla projít
      setGroups(await api.proposals().catch(() => groups))
      await update.refresh()
      if (accept) await refreshGraph().catch(() => undefined)
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-2 p-3 rounded-md border border-[var(--accent)]/30">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">Návrhy k potvrzení ({all.length})</span>
        <span className="ml-auto flex gap-2 text-xs">
          <button type="button" onClick={() => setUnchecked(new Set())} className={buttonClass}>Vybrat vše</button>
          <button type="button" onClick={() => setUnchecked(new Set(all.map(i => i.proposal.id)))} className={buttonClass}>Zrušit výběr</button>
        </span>
      </div>
      <p className="text-xs opacity-60">Nové entity, které AI ve scénách našla u druhů nastavených na „zeptat se“. Stejné jméno z více scén se založí jednou.</p>
      {groups.map(group => (
        <div key={group.sceneId} className="flex flex-col gap-2">
          <span className="text-xs font-semibold opacity-80">{sceneTitle(group.sceneId)}</span>
          {group.proposals.map(p => {
            const edit = editOf(p)
            return (
              <label key={p.id} className="flex items-start gap-2">
                <input type="checkbox" checked={isChecked(p)} onChange={e => toggle(p, e.target.checked)} className="mt-1.5" />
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
        </div>
      ))}
      <div className="flex gap-2">
        <button type="button" disabled={busy || !chosen.length} onClick={() => void decide(true)} className={buttonClass}>
          ✓ Založit vybrané ({chosen.length})
        </button>
        <button type="button" disabled={busy || !chosen.length} onClick={() => void decide(false)} className={buttonClass}>
          ✕ Odmítnout vybrané
        </button>
      </div>
    </div>
  )
}
