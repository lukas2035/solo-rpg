import { useState, type KeyboardEvent } from 'react'
import type { SlotProps } from '@solo-rpg/module-sdk/client'
import { inputBarButtonClass, inputClass } from '@solo-rpg/module-sdk/ui'
import { PROMPT_MAX_LENGTH } from '../shared/index.js'
import { buttonClass, primaryButtonClass } from './labels.js'
import { useTurn } from './turnContext.js'

/** Slot `scene.inputToolbar`: Tah vypravěče a Tah s pokynem */
export function TurnToolbar({ sceneId }: SlotProps['scene.inputToolbar']) {
  const turn = useTurn()
  if (turn.sceneId !== sceneId) return null
  return (
    <>
      <button
        type="button"
        onClick={() => void turn.run()}
        disabled={turn.busy}
        title="Tah vypravěče: AI odehraje další krok scény za vypravěče a postavy hrané AI (nebo Enter v prázdném políčku, pokud scéna nemá zapnutého vestavěného AI vypravěče)"
        className={`${inputBarButtonClass} ${turn.busy ? 'animate-pulse' : ''}`}
      >
        🗣️ {turn.busy ? 'Píše…' : 'Tah vypravěče'}
      </button>
      <button
        type="button"
        onClick={() => turn.setPromptOpen(!turn.promptOpen)}
        disabled={turn.busy}
        title="Tah vypravěče podle jednorázového pokynu (co se má v tomto kroku stát)"
        className={`${inputBarButtonClass} ${turn.promptOpen ? 'bg-[var(--accent)]/20' : ''}`}
      >
        ✍️ Tah s pokynem
      </button>
    </>
  )
}

/** Slot `scene.dock`: pole pokynu a indikátor psaní */
export function TurnDock({ sceneId }: SlotProps['scene.dock']) {
  const turn = useTurn()
  if (turn.sceneId !== sceneId) return null
  if (!turn.promptOpen && !turn.busy) return null
  return (
    <div className="flex flex-col gap-2">
      {turn.promptOpen && <PromptForm />}
      {turn.busy && <div className="px-4 py-2 rounded-lg border border-[var(--accent)]/40 bg-black/80 text-sm animate-pulse">🗣️ Vypravěč píše…</div>}
    </div>
  )
}

/** Slot `scene.entryActions`: přegenerování repliky, kterou napsal tah */
export function EntryActions({ sceneId, entryId }: SlotProps['scene.entryActions']) {
  const turn = useTurn()
  if (turn.sceneId !== sceneId || !turn.state?.written.some(w => w.entryId === entryId)) return null
  return (
    <button
      type="button"
      onClick={() => turn.openRegenerate(entryId)}
      disabled={turn.busy}
      title="Přegenerovat repliku: AI ji napíše znovu podle tvého pokynu (dostane scénu jen po ni)"
      className="px-2 py-0.5 rounded-md border border-[var(--accent)]/50 bg-black/90 text-xs text-[var(--text)] hover:border-[var(--accent)] cursor-pointer disabled:opacity-50 disabled:cursor-default"
    >
      🔁 Přegenerovat
    </button>
  )
}

function PromptForm() {
  const turn = useTurn()
  const [prompt, setPrompt] = useState('')
  const submit = () => {
    if (prompt.trim()) void turn.run(prompt)
  }
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      submit()
    } else if (e.key === 'Escape') {
      turn.setPromptOpen(false)
    }
  }
  return (
    <div className="flex flex-col gap-2 p-3 rounded-lg border border-[var(--accent)]/50 bg-black/85 text-sm text-[var(--text)]">
      <label className="flex flex-col gap-1">
        <span className="font-semibold">✍️ Pokyn pro tento tah</span>
        <textarea
          autoFocus
          value={prompt}
          onChange={e => setPrompt(e.target.value)}
          onKeyDown={onKeyDown}
          rows={2}
          maxLength={PROMPT_MAX_LENGTH}
          placeholder="Co se má v tomto kroku stát (Enter = spustit, Shift+Enter = nový řádek)"
          className={`${inputClass} resize-y`}
        />
      </label>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={() => turn.setPromptOpen(false)} className={buttonClass}>
          Zrušit
        </button>
        <button type="button" onClick={submit} disabled={turn.busy || !prompt.trim()} className={primaryButtonClass}>
          {turn.busy ? 'Píše…' : 'Spustit tah'}
        </button>
      </div>
    </div>
  )
}
