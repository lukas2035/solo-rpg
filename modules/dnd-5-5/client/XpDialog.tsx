import { useState, type FormEvent } from 'react'
import { NestedDialog, inputClass, selectAll } from '@solo-rpg/module-sdk/ui'
import { XP_QUICK_AMOUNTS, splitXp } from '../shared/index.js'
import { buttonClass, formatXp, parseCount } from './format.js'

export type XpDialogTarget = { kind: 'character'; name: string } | { kind: 'party'; count: number }

interface XpDialogProps {
  target: XpDialogTarget
  /** Výchozí součet (např. XP encounteru) */
  initialTotal?: number
  initialNote?: string
  onConfirm(total: number, note: string): Promise<void>
  onClose(): void
}

/** Dialog přidání XP postavě nebo družině (docs/TASK_MODULE_DND.md §6.2) */
export function XpDialog({ target, initialTotal = 0, initialNote = '', onConfirm, onClose }: XpDialogProps) {
  const [total, setTotal] = useState(initialTotal)
  const [note, setNote] = useState(initialNote)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const split = target.kind === 'party' ? splitXp(total, target.count) : null
  const canConfirm = total > 0 && (split === null || split.each > 0) && !busy
  const label = target.kind === 'character'
    ? `Přidat ${formatXp(total)} XP – ${target.name}`
    : `Přidat ${formatXp(total)} XP družině (${target.count} × ${formatXp(split?.each ?? 0)})`

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!canConfirm) return
    setBusy(true)
    setError(null)
    try {
      await onConfirm(total, note.trim())
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'XP se nepodařilo přidat.')
      setBusy(false)
    }
  }

  return (
    <NestedDialog onEscape={onClose}>
      <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4" onClick={onClose}>
        <form
          onSubmit={submit}
          onClick={e => e.stopPropagation()}
          className="bg-[#111] border-2 border-[var(--accent)]/60 rounded-xl p-5 w-[420px] max-w-full flex flex-col gap-4 text-[var(--text)]"
        >
          <h2 className="text-lg font-bold text-[var(--accent)]">
            {target.kind === 'character' ? `+ XP – ${target.name}` : `+ XP družině (${target.count} aktivní)`}
          </h2>

          <label className="flex flex-col items-center gap-1">
            <span className="text-xs opacity-70">Součet k přidání</span>
            <input
              type="text"
              inputMode="numeric"
              autoFocus
              value={String(total)}
              onFocus={selectAll}
              onChange={e => setTotal(parseCount(e.target.value))}
              aria-label="Součet XP k přidání"
              className={`${inputClass} w-48 text-center text-3xl font-bold tabular-nums`}
            />
          </label>

          <div className="flex flex-wrap justify-center gap-1.5">
            {XP_QUICK_AMOUNTS.map(amount => (
              <button key={amount} type="button" onClick={() => setTotal(t => t + amount)} className={`${buttonClass} text-sm tabular-nums`}>
                +{amount}
              </button>
            ))}
            <button type="button" onClick={() => setTotal(0)} disabled={total === 0} className={`${buttonClass} text-sm`}>
              Vynulovat
            </button>
          </div>

          {split && split.remainder > 0 && split.each > 0 && (
            <p className="text-xs text-center opacity-70">Dělí se rovným dílem, zbytek {formatXp(split.remainder)} XP propadá.</p>
          )}
          {split && total > 0 && split.each === 0 && (
            <p className="text-xs text-center text-amber-300">Součet je menší než počet aktivních postav – každá by dostala 0 XP.</p>
          )}

          <label className="flex flex-col gap-1 text-sm">
            Poznámka <span className="text-xs opacity-60">(volitelná, do historie)</span>
            <input type="text" value={note} maxLength={500} onChange={e => setNote(e.target.value)} className={inputClass} />
          </label>

          {error && <div className="px-3 py-2 rounded-lg bg-red-900/70 border border-red-500 text-sm text-red-100">{error}</div>}

          <div className="flex gap-3 justify-end">
            <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg border border-[var(--accent)]/40 hover:border-[var(--accent)] transition-colors">
              Zrušit
            </button>
            <button type="submit" disabled={!canConfirm} className="px-4 py-2 rounded-lg bg-[var(--accent)] text-white font-semibold hover:opacity-80 transition-opacity disabled:opacity-40">
              {busy ? 'Přidávám…' : label}
            </button>
          </div>
        </form>
      </div>
    </NestedDialog>
  )
}
