import { useState, type KeyboardEvent } from 'react'
import { useModule } from '@solo-rpg/module-sdk/client'
import { inputClass } from '@solo-rpg/module-sdk/ui'
import { CUSTOM_TEXT_MAX_LENGTH, DIFFICULTIES, DIFFICULTY_LABEL, chanceOf, parseSettings, type Choice, type Difficulty } from '../shared/index.js'
import { useGamebook } from './gamebookContext.js'
import { DIFFICULTY_COLOR, buttonClass, choiceLetter } from './labels.js'

/** Varianty od AI a vlastní varianta; šance se počítají z aktuálního nastavení */
export function Choices({ choices, disabled }: { choices: Choice[]; disabled: boolean }) {
  const { chances } = parseSettings(useModule().settings)
  const { choose } = useGamebook()
  return (
    <div className="flex flex-col gap-2">
      {choices.map((choice, index) => {
        const chance = chanceOf(choice.difficulty, chances)
        return (
          <button
            key={choice.id}
            type="button"
            disabled={disabled}
            onClick={() => choose({ choiceId: choice.id })}
            className="flex items-start gap-3 px-3 py-2 rounded-lg border border-[var(--accent)]/40 bg-black/40 text-left hover:border-[var(--accent)] hover:bg-[var(--accent)]/15 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-default"
          >
            <span className="font-bold text-[var(--accent)]">{choiceLetter(index)}</span>
            <span className="flex-1">{choice.text}</span>
            {chance !== null && (
              <span title={`Obtížnost: ${DIFFICULTY_LABEL[choice.difficulty]}`} className={`shrink-0 font-semibold ${DIFFICULTY_COLOR[choice.difficulty]}`}>
                {chance} %
              </span>
            )}
          </button>
        )
      })}
      <CustomChoice disabled={disabled} />
    </div>
  )
}

function CustomChoice({ disabled }: { disabled: boolean }) {
  const { chances } = parseSettings(useModule().settings)
  const { choose } = useGamebook()
  const [text, setText] = useState('')
  const [difficulty, setDifficulty] = useState<Difficulty>('none')
  const ready = !disabled && !!text.trim()
  const submit = () => {
    if (ready) choose({ text: text.trim(), difficulty })
  }
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault()
      submit()
    }
  }
  return (
    <div className="flex flex-wrap items-end gap-2">
      <label className="flex-1 min-w-48 flex flex-col gap-1">
        <span className="text-xs opacity-60">Vlastní</span>
        <textarea
          value={text}
          onChange={e => setText(e.target.value)}
          onKeyDown={onKeyDown}
          disabled={disabled}
          rows={2}
          maxLength={CUSTOM_TEXT_MAX_LENGTH}
          placeholder="Co uděláš? (Ctrl+Enter = odeslat)"
          className={`${inputClass} resize-y`}
        />
      </label>
      <select value={difficulty} onChange={e => setDifficulty(e.target.value as Difficulty)} disabled={disabled} title="Jak je to těžké" aria-label="Obtížnost vlastní varianty" className={inputClass}>
        {DIFFICULTIES.map(d => {
          const chance = chanceOf(d, chances)
          return (
            <option key={d} value={d} className="bg-black">
              {DIFFICULTY_LABEL[d]}{chance === null ? '' : ` (${chance} %)`}
            </option>
          )
        })}
      </select>
      <button type="button" onClick={submit} disabled={!ready} className={buttonClass}>
        Zvolit
      </button>
    </div>
  )
}
