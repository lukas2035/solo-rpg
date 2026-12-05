import { inputClass } from '@solo-rpg/module-sdk/ui'
import type { ModuleSettingsProps } from '@solo-rpg/module-sdk/client'
import { DEFAULT_SETTINGS, NarratorSettingsSchema, type NarratorSettings, type PacingPhase, type RulesSystem } from '../shared/index.js'
import { PHASE_LABEL, RULES_SYSTEM_OPTIONS } from './labels.js'

/** Nastavení modulu v dialogu „Moduly“: systém pravidel pro režii a ruční korekce pulsu kampaně */
export function NarratorSettingsForm({ value, onChange }: ModuleSettingsProps) {
  const parsed = NarratorSettingsSchema.safeParse(value)
  const settings: NarratorSettings = parsed.success ? parsed.data : DEFAULT_SETTINGS
  const update = (patch: Partial<NarratorSettings>) => onChange({ ...settings, ...patch })
  const { pulseOverride } = settings

  return (
    <div className="flex flex-col gap-4 text-left text-sm text-[var(--text)]">
      <label className="flex flex-col gap-1">
        <span>
          <span className="font-semibold">Systém pravidel pro režii</span>
          <span className="block opacity-70">Když režie vyžaduje hod, přeloží abstraktní obtížnost 1–5 do hodnoty tvého systému. Házíš sám a výsledek zadáš do režie.</span>
        </span>
        <select value={settings.rulesSystem} onChange={e => update({ rulesSystem: e.target.value as RulesSystem })} className={inputClass}>
          {RULES_SYSTEM_OPTIONS.map(o => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>
      </label>

      <div className="flex flex-col gap-1">
        <span>
          <span className="font-semibold">Ruční korekce pulsu kampaně</span>
          <span className="block opacity-70">Přebije vypočtené napětí a fázi příběhu v režii; auto = počítá se z průběhu hry.</span>
        </span>
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2">
            Napětí
            <select
              value={pulseOverride.tension ?? 'auto'}
              onChange={e => update({ pulseOverride: { ...pulseOverride, tension: e.target.value === 'auto' ? null : Number(e.target.value) } })}
              className={inputClass}
            >
              <option value="auto">auto</option>
              {Array.from({ length: 11 }, (_, i) => <option key={i} value={i}>{i}/10</option>)}
            </select>
          </label>
          <label className="flex items-center gap-2">
            Fáze
            <select
              value={pulseOverride.phase ?? 'auto'}
              onChange={e => update({ pulseOverride: { ...pulseOverride, phase: e.target.value === 'auto' ? null : (e.target.value as PacingPhase) } })}
              className={inputClass}
            >
              <option value="auto">auto</option>
              {(Object.keys(PHASE_LABEL) as PacingPhase[]).map(p => <option key={p} value={p}>{PHASE_LABEL[p]}</option>)}
            </select>
          </label>
        </div>
      </div>
    </div>
  )
}
