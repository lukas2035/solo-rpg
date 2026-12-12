import { useState } from 'react'
import { useCampaign, useCampaignActions, type SlotProps } from '@solo-rpg/module-sdk/client'
import { useUpdateApi } from './api.js'
import { buttonClass, errorMessage } from './labels.js'

/** Slot `entity.form` u dějové linky: „Shrnout a uzavřít linku“ (AI napíše celkové shrnutí, linka se uzavře) */
export function CloseStorylineSection({ kind, entityId }: SlotProps['entity.form']) {
  const { graph, scenes } = useCampaign()
  const { notify, refreshGraph } = useCampaignActions()
  const api = useUpdateApi()
  const [busy, setBusy] = useState(false)
  const storyline = kind === 'storyline' && entityId ? graph.entities.find(e => e.id === entityId) : undefined
  if (!storyline || storyline.status === 'closed') return null

  const own = scenes.filter(s => s.storylineId === storyline.id && !s.offStory)
  const withoutSummary = own.filter(s => !s.summary.trim()).length
  const parent = storyline.parentId ? graph.entities.find(e => e.id === storyline.parentId) : undefined

  const close = async () => {
    const lines = own.length
      ? [`AI ze shrnutí ${own.length} scén napíše celkové shrnutí linky (nahradí její stav)${parent ? ` a nový stav nadřazené linky „${parent.name}“` : ''}. Pak se linka uzavře.`]
      : ['Linka nemá žádné scény – jen se uzavře.']
    const openChildren = graph.entities.filter(e => e.kind === 'storyline' && e.parentId === storyline.id && e.status !== 'closed')
    if (openChildren.length) {
      lines.push(`Pozor: linka má ${openChildren.length} rozehraných dílčích linek (${openChildren.map(c => `„${c.name}“`).join(', ')}). Ty zůstanou otevřené a jejich scény do shrnutí nepůjdou – AI dostane jen jejich současný stav. Až je uzavřeš, doplní se shrnutí této linky.`)
    }
    if (withoutSummary) lines.push(`Pozor: ${withoutSummary} ze scén linky nemá shrnutí – AI o nich bude vědět jen název. Shrnutí doplníš tlačítkem „Doplnit shrnutí“.`)
    lines.push('Celý krok jde vrátit v historii grafu. Pokračovat?')
    if (!window.confirm(lines.join('\n\n'))) return
    setBusy(true)
    try {
      const result = await api.close(storyline.id)
      await refreshGraph()
      const done = result.runId ? `Linka „${storyline.name}“ je shrnutá a uzavřená.` : `Linka „${storyline.name}“ je uzavřená.`
      notify(result.skipped.length ? `${done} Část změn se přeskočila (stav je z pozdější scény) – viz historie grafu.` : done)
    } catch (error) {
      notify(errorMessage(error, 'Linku se nepodařilo uzavřít.'), 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-1 text-left text-sm">
      <span className="font-semibold">🏁 Konec linky</span>
      <span className="text-xs opacity-60">
        AI ze shrnutí scén napíše celkové shrnutí linky{parent ? ' a aktualizuje stav nadřazené linky' : ''}, pak linku uzavře.
      </span>
      <button type="button" disabled={busy} onClick={() => void close()} className={`${buttonClass} self-start ${busy ? 'animate-pulse' : ''}`}>
        {busy ? '🏁 Shrnuji…' : '🏁 Shrnout a uzavřít linku'}
      </button>
    </div>
  )
}
