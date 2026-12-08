import type { ModuleSettingsProps } from '@solo-rpg/module-sdk/client'
import { ChipGroup, inputClass } from '@solo-rpg/module-sdk/ui'
import { EXTRA_PROMPT_MAX_LENGTH, type TurnSettings } from '../shared/index.js'
import { LENGTH_HINT, LENGTH_LABEL, LENGTH_OPTIONS, parseSettings } from './labels.js'

/** Pole nastavení modulu – sdílí je dialog Moduly i dialog generátoru */
export function SettingsFields({ settings, onChange }: { settings: TurnSettings; onChange(next: TurnSettings): void }) {
  const update = (patch: Partial<TurnSettings>) => onChange({ ...settings, ...patch })
  return (
    <div className="flex flex-col gap-3 text-left text-sm text-[var(--text)]">
      <ChipGroup label="Délka tahu" options={LENGTH_OPTIONS} value={settings.length} labels={LENGTH_LABEL} hints={LENGTH_HINT} onChange={length => update({ length })} />
      <label className="flex items-start gap-2 cursor-pointer">
        <input type="checkbox" checked={settings.rules} onChange={e => update({ rules: e.target.checked })} className="mt-0.5" />
        <span>
          Posílat pravidla hry
          <span className="block text-xs opacity-60">Sekce o kostkách a orákulu a pravidla z ⚙️ Nastavení kampaně – jen pokud ve hře házíš.</span>
        </span>
      </label>
      <label className="flex flex-col gap-1">
        <span>
          <span className="font-semibold">Vlastní doplněk promptu</span>
          <span className="block text-xs opacity-60">Připojí se na konec pokynů pro AI (styl, tempo, co nedělat…).</span>
        </span>
        <textarea
          value={settings.extraPrompt}
          onChange={e => update({ extraPrompt: e.target.value })}
          rows={4}
          maxLength={EXTRA_PROMPT_MAX_LENGTH}
          className={`${inputClass} resize-y`}
        />
      </label>
    </div>
  )
}

export function TurnSettingsForm({ value, onChange }: ModuleSettingsProps) {
  return <SettingsFields settings={parseSettings(value)} onChange={onChange} />
}
