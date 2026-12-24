import { useState, type ReactNode } from 'react'
import type { ModuleSettingsProps } from '@solo-rpg/module-sdk/client'
import { ChipGroup, inputClass } from '@solo-rpg/module-sdk/ui'
import {
  CHOICE_COUNTS,
  DEFAULT_CHANCES,
  DIFFICULTY_LABEL,
  EXTRA_PROMPT_MAX_LENGTH,
  LENGTHS,
  RISKS,
  SCENE_TEXT_TOKENS,
  SUMMARY_COUNT,
  parseSettings,
  type GamebookSettings,
  type Length,
  type Risk,
  type RiskyDifficulty,
} from '../shared/index.js'
import { DIFFICULTY_COLOR, buttonClass } from './labels.js'

const COUNT_LABEL: Record<(typeof CHOICE_COUNTS)[number], string> = { auto: 'Podle situace (2–5)', 2: '2', 3: '3', 4: '4', 5: '5', 6: '6' }
const RISK_LABEL: Record<Risk, string> = { rare: 'Zřídka', balanced: 'Půl na půl', often: 'Často' }
const LENGTH_LABEL: Record<Length, string> = { short: 'Krátký', medium: 'Střední', long: 'Dlouhý' }
const LENGTH_HINT: Record<Length, string> = { short: '80–150 slov', medium: '150–300 slov', long: '300–500 slov' }
const RISKY: readonly RiskyDifficulty[] = ['easy', 'medium', 'hard', 'extreme']

/** Celé číslo v mezích: rozepsaná neplatná hodnota se neuloží, po opuštění pole se srovná do mezí */
function NumberField({ label, hint, value, min, max, step = 1, suffix, onChange }: {
  label: ReactNode; hint?: string; value: number; min: number; max: number; step?: number; suffix?: string; onChange(value: number): void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const valid = (text: string) => /^\d+$/.test(text) && Number(text) >= min && Number(text) <= max
  return (
    <label className="flex flex-col gap-1">
      <span>
        {label}
        {hint && <span className="block text-xs opacity-60">{hint}</span>}
      </span>
      <span className="flex items-center gap-1">
        <input
          type="number"
          min={min}
          max={max}
          step={step}
          value={draft ?? value}
          onChange={e => {
            setDraft(e.target.value)
            if (valid(e.target.value)) onChange(Number(e.target.value))
          }}
          onBlur={() => {
            if (draft !== null && !valid(draft) && draft.trim() && Number.isFinite(Number(draft))) onChange(Math.min(max, Math.max(min, Math.round(Number(draft)))))
            setDraft(null)
          }}
          className={`${inputClass} w-28`}
        />
        {suffix}
      </span>
    </label>
  )
}

function PromptField({ label, hint, value, onChange }: { label: string; hint: string; value: string; onChange(value: string): void }) {
  return (
    <label className="flex flex-col gap-1">
      <span>
        <span className="font-semibold">{label}</span>
        <span className="block text-xs opacity-60">{hint}</span>
      </span>
      <textarea value={value} onChange={e => onChange(e.target.value)} rows={3} maxLength={EXTRA_PROMPT_MAX_LENGTH} className={`${inputClass} resize-y`} />
    </label>
  )
}

export function GamebookSettingsForm({ value, onChange }: ModuleSettingsProps) {
  const settings = parseSettings(value)
  const update = (patch: Partial<GamebookSettings>) => onChange({ ...settings, ...patch })
  const defaults = RISKY.every(d => settings.chances[d] === DEFAULT_CHANCES[d])
  return (
    <div className="flex flex-col gap-4 text-left text-sm text-[var(--text)]">
      <ChipGroup
        label="Počet variant"
        options={CHOICE_COUNTS}
        value={String(settings.choiceCount) as (typeof CHOICE_COUNTS)[number]}
        labels={COUNT_LABEL}
        onChange={count => update({ choiceCount: count === 'auto' ? 'auto' : Number(count) })}
      />
      <ChipGroup label="Riskantní varianty" options={RISKS} value={settings.risk} labels={RISK_LABEL} onChange={risk => update({ risk })} />
      <ChipGroup label="Délka textu" options={LENGTHS} value={settings.length} labels={LENGTH_LABEL} hints={LENGTH_HINT} onChange={length => update({ length })} />

      <fieldset className="flex flex-col gap-2">
        <legend>
          Šance na úspěch
          <span className="block text-xs opacity-60">AI určí jen obtížnost, hodí a vyhodnotí aplikace. Změna platí hned i pro zobrazené varianty.</span>
        </legend>
        <div className="flex flex-wrap items-end gap-3">
          {RISKY.map(d => (
            <NumberField
              key={d}
              label={<span className={DIFFICULTY_COLOR[d]}>{DIFFICULTY_LABEL[d]}</span>}
              value={settings.chances[d]}
              min={1}
              max={99}
              suffix="%"
              onChange={chance => update({ chances: { ...settings.chances, [d]: chance } })}
            />
          ))}
          <button type="button" onClick={() => update({ chances: DEFAULT_CHANCES })} disabled={defaults} className={buttonClass}>Výchozí</button>
        </div>
      </fieldset>

      <div className="flex flex-wrap gap-4">
        <NumberField
          label="Předchozích scén pro AI"
          hint="Kolik posledních shrnutí dostane (0 = žádné)."
          value={settings.summaryCount}
          min={SUMMARY_COUNT.min}
          max={SUMMARY_COUNT.max}
          onChange={summaryCount => update({ summaryCount })}
        />
        <NumberField
          label="Text aktuální scény"
          hint="Kolik z konce scény AI uvidí. Víc = dražší tahy."
          value={settings.sceneTextTokens}
          min={SCENE_TEXT_TOKENS.min}
          max={SCENE_TEXT_TOKENS.max}
          step={1000}
          suffix="tokenů"
          onChange={sceneTextTokens => update({ sceneTextTokens })}
        />
      </div>

      <PromptField
        label="Vlastní doplněk promptu"
        hint="Připojí se k pokynům pro AI. Osoba, čas a styl psaní patří do zadání kampaně v 🧠."
        value={settings.extraPrompt}
        onChange={extraPrompt => update({ extraPrompt })}
      />
      <PromptField label="Doplněk pro scény 🔞" hint="Jen pro scény označené 🔞, posílá se AI „Gamebook 🔞“." value={settings.adultPrompt} onChange={adultPrompt => update({ adultPrompt })} />
    </div>
  )
}
