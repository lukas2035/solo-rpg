import { useState, type KeyboardEvent } from 'react'
import { NestedDialog, inputClass } from '@solo-rpg/module-sdk/ui'
import { INSTRUCTION_MAX_LENGTH } from '../shared/index.js'
import { buttonClass, primaryButtonClass } from './labels.js'

interface RegenerateDialogProps {
  /** Běží tah nebo přegenerování */
  busy: boolean
  /** Přegeneruje repliku; dialog po úspěchu zavře Provider, při chybě zůstane otevřený */
  onConfirm(instruction: string): Promise<void>
  onCancel(): void
}

/** Pokyn k přegenerování repliky napsané tahem vypravěče */
export function RegenerateDialog({ busy, onConfirm, onCancel }: RegenerateDialogProps) {
  const [instruction, setInstruction] = useState('')
  const cancel = () => {
    if (!busy) onCancel()
  }
  const submit = () => {
    if (!busy) void onConfirm(instruction)
  }
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      submit()
    }
  }

  return (
    <NestedDialog onEscape={cancel}>
      <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4" onClick={cancel}>
        <div
          onClick={e => e.stopPropagation()}
          className="bg-[#111] border-2 border-[var(--accent)]/60 rounded-xl p-5 w-[560px] max-w-full max-h-full overflow-y-auto flex flex-col gap-4 text-left text-sm text-[var(--text)]"
        >
          <h2 className="text-lg font-bold text-[var(--accent)]">🔁 Přegenerovat repliku</h2>
          <label className="flex flex-col gap-1">
            <span>
              <span className="font-semibold">Jak ji napsat jinak</span>
              <span className="block text-xs opacity-60">
                AI dostane scénu jen po tuto repliku, její původní znění a tvůj pokyn. Nový text nahradí stávající. Prázdný pokyn = prostě
                jinak.
              </span>
            </span>
            <textarea
              autoFocus
              value={instruction}
              onChange={e => setInstruction(e.target.value)}
              onKeyDown={onKeyDown}
              rows={3}
              maxLength={INSTRUCTION_MAX_LENGTH}
              disabled={busy}
              placeholder="Např. kratší, víc napětí, ať postava odmítne… (Enter = přegenerovat, Shift+Enter = nový řádek)"
              className={`${inputClass} resize-y`}
            />
          </label>
          <div className="flex items-center gap-2 justify-end">
            <button type="button" onClick={cancel} disabled={busy} className={buttonClass}>
              Zrušit
            </button>
            <button type="button" onClick={submit} disabled={busy} className={`${primaryButtonClass} ${busy ? 'animate-pulse' : ''}`}>
              {busy ? 'Píše…' : 'Přegenerovat'}
            </button>
          </div>
        </div>
      </div>
    </NestedDialog>
  )
}
