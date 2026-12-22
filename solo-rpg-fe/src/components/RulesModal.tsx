import { useEffect, useState } from 'react'
import { isCtrlEnter, useChangedSinceOpen, useUnsavedGuard } from '../hooks/useUnsavedGuard'
import UnsavedChangesDialog from './UnsavedChangesDialog'
import { inputClass } from '../utils/forms'

export interface RulesFormValues {
  rules: string
}

interface RulesModalProps {
  rules: string
  onSubmit: (values: RulesFormValues) => Promise<void>
  onClose: () => void
}

/**
 * Dialog „Pravidla pod příběhem“: markdown popis pravidlového systému, který hráč používá (VtM 5e, D&D 5e, Fate…,
 * případně tabulka pro výklad orákula). Zda ho dostanou generátory AI, nastavuje každý modul
 * (např. Tah vypravěče). Do shrnutí scén a textového exportu hry se popis dává vždy.
 */
export default function RulesModal({ rules: initialRules, onSubmit, onClose }: RulesModalProps) {
  const [rules, setRules] = useState(initialRules)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const guard = useUnsavedGuard({ dirty: useChangedSinceOpen(rules), blocked: saving, onClose, onSave: () => void handleSubmit() })
  const { requestClose } = guard
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') requestClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [requestClose])

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault()
    if (saving) return
    setSaving(true)
    setError(null)
    try {
      await onSubmit({ rules: rules.trim() })
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Uložení pravidel selhalo.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4" {...guard.backdropProps}>
      <form
        {...guard.formProps}
        onSubmit={handleSubmit}
        onKeyDown={(e) => { if (isCtrlEnter(e)) void handleSubmit() }}
        className="bg-[#111] border-2 border-[var(--accent)]/60 rounded-xl p-6 w-[720px] max-w-full max-h-full outline-none overflow-y-auto flex flex-col gap-4"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="text-xl font-bold text-[var(--accent)]">🎲 Pravidla pod příběhem</h2>
        <p className="text-sm text-[var(--text)] opacity-80">
          Jaký pravidlový systém běží pod tímto příběhem (VtM 5e, D&amp;D 5e, AD&amp;D 2e, Fate Condensed…) a co znamenají hody,
          které si do textu zapisuješ. Můžeš sem dát i vlastní tabulku pro výklad orákula. Nechej prázdné, když žádná pravidla
          nepoužíváš. Zda ho dostanou generátory AI (např. Tah vypravěče), nastavíš v nastavení modulu.
        </p>

        <label className="flex flex-col gap-1 text-left text-sm text-[var(--text)]">
          Popis pravidel (markdown)
          <textarea
            rows={12}
            autoFocus
            value={rules}
            onChange={(e) => setRules(e.target.value)}
            placeholder={'Např.: Vampire: The Masquerade 5e. Hody zapisuju jako „Síla + Rvačka: 3 úspěchy vs. obtížnost 2“.\nOrákulum: d20 – 1–5 ne a komplikace, 6–10 ne, 11–15 ano, 16–20 ano a bonus.'}
            className={`${inputClass} font-mono text-sm resize-y whitespace-pre-wrap`}
          />
        </label>

        {error &&  <p className="text-sm text-red-300">{error}</p>}

        <div className="flex gap-3 justify-end items-center">
          <span className="text-xs text-[var(--text)] opacity-60">Ctrl+Enter uloží</span>
          <button
            type="button"
            onClick={requestClose}
            className="px-4 py-2 rounded-lg border border-[var(--accent)]/40 text-[var(--text)] hover:border-[var(--accent)] transition-colors"
          >
            Zrušit
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 rounded-lg bg-[var(--accent)] text-white font-semibold hover:opacity-80 transition-opacity disabled:opacity-50"
          >
            {saving ? 'Ukládám…' : 'Uložit'}
          </button>
        </div>
      </form>
      <UnsavedChangesDialog guard={guard} title="Pravidla mají neuložené změny" />
    </div>
  )
}
