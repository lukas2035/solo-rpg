import { useState } from 'react'
import { useCampaignActions } from '@solo-rpg/module-sdk/client'
import { inputClass } from '@solo-rpg/module-sdk/ui'
import { INSTRUCTION_MAX_LENGTH, type Turn } from '../shared/index.js'
import { useGamebook } from './gamebookContext.js'
import { buttonClass, primaryButtonClass } from './labels.js'

const smallButton = 'px-2 py-0.5 rounded-md border border-[var(--accent)]/30 text-xs opacity-80 hover:opacity-100 hover:border-[var(--accent)] cursor-pointer disabled:opacity-40 disabled:cursor-default'

/** Akce nad posledním tahem: krok zpět, napsat znovu, jiné varianty, stopa běhu */
export function TurnActions({ turn, disabled }: { turn: Turn; disabled: boolean }) {
  const { stepBack, rewrite, suggestChoices } = useGamebook()
  const { showGenerationRun } = useCampaignActions()
  const [rewriting, setRewriting] = useState(false)
  const [instruction, setInstruction] = useState('')

  const back = () => {
    if (turn.hasText && !window.confirm('Vrátit se o krok?\n\nSmaže se všechno od začátku posledního tahu do konce scény, i to, co jsi tam dopsal.')) return
    stepBack()
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={back} disabled={disabled} title="Smaže text posledního tahu a vrátí předchozí varianty" className={smallButton}>↩ Krok zpět</button>
        {turn.hasText && (
          <button type="button" onClick={() => setRewriting(open => !open)} disabled={disabled} aria-expanded={rewriting} title="AI napíše poslední tah znovu; volba i hod zůstanou" className={smallButton}>🔁 Napsat znovu</button>
        )}
        <button type="button" onClick={suggestChoices} disabled={disabled} title="AI navrhne jiné varianty k současnému textu; text se nezmění" className={smallButton}>
          🎲 {turn.choices.length ? 'Jiné varianty' : 'Navrhnout varianty'}
        </button>
        <button type="button" onClick={() => showGenerationRun(turn.runId)} title="Co odešlo AI a co přišlo zpět" aria-label="Zobrazit stopu běhu" className={smallButton}>🔍</button>
      </div>
      {rewriting && turn.hasText && (
        <div className="flex flex-col gap-2">
          <label className="flex flex-col gap-1">
            <span className="text-xs opacity-60">
              Smaže se všechno od začátku posledního tahu do konce scény a AI ho napíše znovu. Volitelný pokyn:
            </span>
            <input
              value={instruction}
              onChange={e => setInstruction(e.target.value)}
              maxLength={INSTRUCTION_MAX_LENGTH}
              placeholder="kratší, víc dialogů…"
              className={inputClass}
            />
          </label>
          <div className="flex gap-2">
            <button type="button" onClick={() => rewrite(instruction.trim())} disabled={disabled} className={primaryButtonClass}>Napsat znovu</button>
            <button type="button" onClick={() => setRewriting(false)} className={buttonClass}>Zrušit</button>
          </div>
        </div>
      )}
    </div>
  )
}
