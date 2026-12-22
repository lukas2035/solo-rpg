import { useId } from 'react'
import type { UnsavedGuard } from '../hooks/useUnsavedGuard'
import NestedDialog from './NestedDialog'

interface UnsavedChangesDialogProps {
  guard: UnsavedGuard
  title?: string
  message?: string
  saveLabel?: string
  /** false = uložit teď nejde (nabídne se jen zahození a návrat) */
  canSave?: boolean
}

/** Potvrzení zavření dialogu s neuloženými změnami (viz `useUnsavedGuard`); výchozí volba je Uložit, Esc = zpět k úpravám */
export default function UnsavedChangesDialog({ guard, title = 'Máš neuložené změny', message = 'Když budeš pokračovat bez uložení, o změny přijdeš.', saveLabel = 'Uložit', canSave = true }: UnsavedChangesDialogProps) {
  const titleId = useId()
  if (!guard.confirming) return null
  return (
    <NestedDialog onEscape={guard.cancel}>
      <div className="fixed inset-0 z-[60] bg-black/80 flex items-center justify-center p-4">
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby={titleId}
          className="bg-[#111] border-2 border-amber-400/70 rounded-xl p-6 w-[560px] max-w-full flex flex-col gap-4 text-left text-[var(--text)]"
        >
          <h2 id={titleId} className="text-xl font-bold !text-amber-300">⚠️ {title}</h2>
          <p className="text-sm">{message}</p>
          <div className="flex flex-wrap gap-2 justify-end text-sm">
            <button type="button" onClick={guard.discard} className="px-4 py-2 rounded-lg border border-red-500/60 text-red-300 hover:border-red-400 hover:text-red-200 transition-colors mr-auto">
              Zahodit změny
            </button>
            <button type="button" autoFocus={!canSave} onClick={guard.cancel} className="px-4 py-2 rounded-lg border border-[var(--accent)]/40 hover:border-[var(--accent)] transition-colors">
              Zpět k úpravám
            </button>
            {canSave && (
              <button type="button" autoFocus onClick={guard.save} className="px-4 py-2 rounded-lg bg-[var(--accent)] text-white font-semibold hover:opacity-80 transition-opacity">
                {saveLabel}
              </button>
            )}
          </div>
        </div>
      </div>
    </NestedDialog>
  )
}
