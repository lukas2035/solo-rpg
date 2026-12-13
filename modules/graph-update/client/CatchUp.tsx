import { useState } from 'react'
import { useCampaign } from '@solo-rpg/module-sdk/client'
import { NestedDialog, ToolbarButton } from '@solo-rpg/module-sdk/ui'
import { formatTime, primaryButtonClass } from './labels.js'
import { PendingProposals } from './Proposals.js'
import { useUpdate } from './updateContext.js'

const scenesWord = (n: number) => (n === 1 ? 'scéna' : n >= 2 && n <= 4 ? 'scény' : 'scén')

const proposalsWord = (n: number) => (n === 1 ? 'návrh čeká' : n >= 2 && n <= 4 ? 'návrhy čekají' : 'návrhů čeká')

/** Slot `campaign.toolbar`: ukazatel nezpracovaných scén a čekajících návrhů; souhrnný dialog */
export function CatchUpButton() {
  const update = useUpdate()
  const open = update.dialogOpen
  const count = update.status?.unprocessed.length ?? 0
  const pending = update.status?.pendingProposals ?? 0
  if (!update.busy && count === 0 && pending === 0 && !open) return null
  const parts = [
    count > 0 ? `${count} ${scenesWord(count)} zatím není v grafu` : '',
    pending > 0 ? `${pending} ${proposalsWord(pending)} na potvrzení` : '',
  ].filter(Boolean)
  return (
    <>
      <ToolbarButton
        icon={<span className={update.busy ? 'animate-pulse' : ''}>🕸️</span>}
        title={update.busy ? 'Aktualizace grafu: zapisuji scény do grafu…' : `Aktualizace grafu: ${parts.join(', ') || 'vše zapsáno'}`}
        badge={count + pending}
        dot={!!update.status?.lastError}
        active={open}
        onClick={() => update.setDialogOpen(true)}
      />
      {open && <CatchUpDialog close={() => update.setDialogOpen(false)} />}
    </>
  )
}

function CatchUpDialog({ close }: { close(): void }) {
  const update = useUpdate()
  const { scenes } = useCampaign()
  const status = update.status
  const [total, setTotal] = useState<number | null>(null)
  const title = (id: string) => scenes.find(s => s.id === id)?.title ?? id
  const remaining = status ? status.queued.length + (status.running ? 1 : 0) : 0
  const count = status?.unprocessed.length ?? 0
  const withoutStoryline = status?.unprocessedWithoutStoryline ?? 0

  const start = async () => {
    setTotal(count)
    await update.catchUp()
  }

  return (
    <NestedDialog onEscape={close}>
      <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4" onClick={close}>
        <div
          onClick={e => e.stopPropagation()}
          className="bg-[#111] border-2 border-[var(--accent)]/60 rounded-xl p-5 w-[640px] max-w-full max-h-full overflow-y-auto flex flex-col gap-3 text-left text-sm text-[var(--text)]"
        >
          <h2 className="text-lg font-bold text-[var(--accent)]">🕸️ Aktualizace grafu</h2>
          {update.busy ? (
            <>
              <p className="animate-pulse">
                Zapisuji: <strong>{status?.running ? title(status.running) : '…'}</strong>
              </p>
              <p className="text-xs opacity-70">
                {total !== null ? `Hotovo ${Math.max(0, total - remaining)} z ${total}. ` : ''}Ve frontě {remaining} {scenesWord(remaining)}. Dialog
                můžeš zavřít, práce poběží dál.
              </p>
            </>
          ) : count === 0 ? (
            <p>Všechny scény s textem jsou zapsané v grafu.</p>
          ) : (
            <>
              <p>
                <strong>{count}</strong> {scenesWord(count)} zatím {count === 1 ? 'není zapsaná' : 'nejsou zapsané'} v grafu (nebo se od
                zápisu změnily). AI je projde postupně v pořadí děje – každá scéna je jedno volání AI.
              </p>
              <ul className="flex flex-col gap-1 max-h-60 overflow-y-auto">
                {status?.unprocessed.map(id => {
                  const scene = scenes.find(s => s.id === id)
                  const error = status.lastError?.sceneId === id ? status.lastError : null
                  return (
                    <li key={id} className="text-xs p-2 rounded-md border border-[var(--accent)]/25">
                      <div className="flex gap-2 items-baseline">
                        <span className="font-semibold">
                          {scene ? `${scene.order} · ${scene.title}` : id}
                        </span>
                        <span className="opacity-60">
                          {status.unprocessedChanged.includes(id) ? 'změnila se od zápisu' : 'ještě nebyla zapsaná'}
                          {scene && !scene.storylineId ? ' · bez dějové linky' : ''}
                        </span>
                      </div>
                      {error && (
                        <div className="text-red-300 mt-1">
                          ❌ Poslední pokus selhal ({formatTime(error.at)}): {error.message}
                        </div>
                      )}
                    </li>
                  )
                })}
              </ul>
              {withoutStoryline > 0 && (
                <p className="text-xs p-2 rounded-md border border-yellow-400/40 text-yellow-200">
                  {withoutStoryline} z nich nepatří do žádné dějové linky – zpracují se omezeně (bez
                  vazeb k lince a stavu linky). Linky jim můžeš nejdřív hromadně přiřadit v přehledu shrnutí scén (📚 v pásu scény);
                  po přiřazení se scéna zpracuje znovu.
                </p>
              )}
            </>
          )}
          {status?.lastError && (update.busy || !status.unprocessed.includes(status.lastError.sceneId)) && (
            <p className="text-xs text-red-300">
              Chyba u scény „{status.lastError.sceneTitle}“ ({formatTime(status.lastError.at)}): {status.lastError.message}
            </p>
          )}
          <PendingProposals />
          <div className="flex justify-end gap-2">
            {!update.busy && count > 0 && (
              <button type="button" onClick={() => void start()} className={primaryButtonClass}>
                Zpracovat
              </button>
            )}
            <button type="button" onClick={close} className="px-3 py-1 rounded-md border border-[var(--accent)]/50 text-sm cursor-pointer">
              Zavřít
            </button>
          </div>
        </div>
      </div>
    </NestedDialog>
  )
}
