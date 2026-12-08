import { useState, type KeyboardEvent } from 'react'
import { campaignNarratorName } from '@solo-rpg/shared'
import { useCampaign, type SlotProps } from '@solo-rpg/module-sdk/client'
import { GenerationTraceButton, inputClass } from '@solo-rpg/module-sdk/ui'
import { PROMPT_MAX_LENGTH, REASON_MAX_LENGTH, type DraftEntry, type TurnDraft } from '../shared/index.js'
import { buttonClass, primaryButtonClass, toolbarButtonClass } from './labels.js'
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
        className={`${toolbarButtonClass} ${turn.busy ? 'animate-pulse' : ''}`}
      >
        🗣️ {turn.busy ? 'Píše…' : 'Tah vypravěče'}
      </button>
      <button
        type="button"
        onClick={() => turn.setPromptOpen(!turn.promptOpen)}
        disabled={turn.busy}
        title="Tah vypravěče podle jednorázového pokynu (co se má v tomto kroku stát)"
        className={`${toolbarButtonClass} ${turn.promptOpen ? 'bg-[var(--accent)]/20' : ''}`}
      >
        ✍️ Tah s pokynem
      </button>
    </>
  )
}

/** Slot `scene.dock`: pole pokynu a panel rozpracovaného návrhu */
export function TurnDock({ sceneId }: SlotProps['scene.dock']) {
  const turn = useTurn()
  if (turn.sceneId !== sceneId) return null
  const draft = turn.state?.draft ?? null
  if (!turn.promptOpen && !draft && !turn.busy) return null
  return (
    <div className="flex flex-col gap-2">
      {turn.promptOpen && <PromptForm />}
      {turn.busy && !draft && <div className="px-4 py-2 rounded-lg border border-[var(--accent)]/40 bg-black/80 text-sm animate-pulse">🗣️ Vypravěč píše…</div>}
      {draft && <DraftPanel key={draft.runId} draft={draft} />}
    </div>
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

function DraftPanel({ draft }: { draft: TurnDraft }) {
  const turn = useTurn()
  const { setup, currentScene } = useCampaign()
  const [entries, setEntries] = useState<DraftEntry[]>(draft.entries)
  const [rejecting, setRejecting] = useState(false)
  const [reason, setReason] = useState('')

  const narratorName = campaignNarratorName(setup.narratorName)
  const sceneNames = currentScene?.characters ?? []
  const speakers = [...sceneNames, ...entries.map(e => e.character).filter((c): c is string => !!c && !sceneNames.includes(c))]
  const label = (name: string) => {
    const character = setup.characters.find(c => c.name === name)
    return character ? (character.nickname === name ? name : `${character.nickname} (${name})`) : name
  }
  const update = (index: number, patch: Partial<DraftEntry>) => setEntries(list => list.map((e, i) => (i === index ? { ...e, ...patch } : e)))
  const remove = (index: number) => setEntries(list => list.filter((_, i) => i !== index))
  const confirmReject = () => void turn.reject(reason)

  return (
    <div className="flex flex-col gap-2 p-3 rounded-lg border border-[var(--accent)]/60 bg-black/85 text-sm text-[var(--text)] max-h-[50vh] overflow-y-auto">
      <div className="flex items-center gap-2">
        <span className="font-semibold text-[var(--accent)]">🗣️ Návrh tahu</span>
        {draft.prompt && <span className="text-xs opacity-60 truncate" title={draft.prompt}>· pokyn: {draft.prompt}</span>}
        <span className="ml-auto" />
        <GenerationTraceButton runId={draft.runId} />
      </div>

      {entries.map((entry, index) => (
        <div key={index} className="flex gap-2 items-start">
          <select
            value={entry.character ?? ''}
            onChange={e => update(index, { character: e.target.value || null })}
            disabled={turn.busy}
            title="Mluvčí repliky"
            className={`${inputClass} w-40 shrink-0 text-xs py-1`}
          >
            <option value="">{narratorName}</option>
            {speakers.map(name => (
              <option key={name} value={name}>{label(name)}</option>
            ))}
          </select>
          <textarea
            value={entry.text}
            onChange={e => update(index, { text: e.target.value })}
            disabled={turn.busy}
            rows={Math.min(8, Math.max(2, Math.ceil(entry.text.length / 90)))}
            className={`${inputClass} flex-1 resize-y`}
          />
          <button type="button" onClick={() => remove(index)} disabled={turn.busy} title="Odebrat repliku z návrhu" className="opacity-60 hover:opacity-100 cursor-pointer disabled:cursor-default px-1">
            ✕
          </button>
        </div>
      ))}
      {entries.length === 0 && <p className="text-xs opacity-60">Všechny repliky jsou odebrané – návrh odmítni, nebo nech AI napsat nový.</p>}

      {rejecting ? (
        <div className="flex gap-2 items-center">
          <input
            autoFocus
            value={reason}
            onChange={e => setReason(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter') confirmReject()
              else if (e.key === 'Escape') setRejecting(false)
            }}
            maxLength={REASON_MAX_LENGTH}
            placeholder="Proč návrh nesedí (nepovinné) – AI to dostane v dalším tahu"
            className={`${inputClass} flex-1`}
          />
          <button type="button" onClick={() => setRejecting(false)} disabled={turn.busy} className={buttonClass}>
            Zpět
          </button>
          <button type="button" onClick={confirmReject} disabled={turn.busy} className={primaryButtonClass}>
            Odmítnout
          </button>
        </div>
      ) : (
        <div className="flex gap-2 justify-end">
          <button type="button" onClick={() => setRejecting(true)} disabled={turn.busy} className={buttonClass}>
            Odmítnout…
          </button>
          <button type="button" onClick={() => void turn.run(draft.prompt)} disabled={turn.busy} title="Napsat návrh znovu se stejným pokynem" className={buttonClass}>
            {turn.busy ? 'Píše…' : 'Znovu'}
          </button>
          <button type="button" onClick={() => void turn.accept(entries)} disabled={turn.busy || entries.length === 0} className={primaryButtonClass}>
            Přijmout
          </button>
        </div>
      )}
    </div>
  )
}
