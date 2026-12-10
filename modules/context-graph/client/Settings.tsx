import { useState } from 'react'
import type { ModuleSettingsProps } from '@solo-rpg/module-sdk/client'
import { inputClass } from '@solo-rpg/module-sdk/ui'
import { ContextGraphSettingsSchema, DEFAULT_SETTINGS, type ContextGraphSettings } from '../shared/index.js'

const parse = (value: unknown): ContextGraphSettings => {
  const parsed = ContextGraphSettingsSchema.safeParse(value)
  return parsed.success ? parsed.data : DEFAULT_SETTINGS
}

export function ContextGraphSettingsForm({ value, onChange }: ModuleSettingsProps) {
  const settings = parse(value)
  const update = (patch: Partial<ContextGraphSettings>) => onChange({ ...settings, ...patch })
  return (
    <div className="flex flex-col gap-3 text-left text-sm text-[var(--text)]">
      <NumberField
        label="Kolik posledních scén linky"
        hint="Shrnutí posledních scén dějové linky, od nejnovější (aktuální scéna se nepočítá)."
        min={0}
        max={30}
        value={settings.sceneSummaries}
        onChange={sceneSummaries => update({ sceneSummaries })}
      />
      <NumberField
        label="Práh hodně propojené entity"
        hint="Entita s více vazbami se do kontextu vypíše, ale její sousedé už ne – hlavní postava se tak nestane cestou k celé kampani."
        min={3}
        max={100}
        value={settings.hubThreshold}
        onChange={hubThreshold => update({ hubThreshold })}
      />
      <label className="flex items-start gap-2 cursor-pointer">
        <input type="checkbox" checked={settings.includeSecrets} onChange={e => update({ includeSecrets: e.target.checked })} className="mt-0.5" />
        <span>
          Posílat tajemství entit
          <span className="block text-xs opacity-60">Sekce „Co ví jen vypravěč“. Běh generování s tajemstvím je tajný – jeho stopa se ukáže až po varování.</span>
        </span>
      </label>
    </div>
  )
}

/** Číslo se uloží až po opuštění pole a oříznuté do rozsahu – mezihodnota při psaní by neprošla schématem */
function NumberField({ label, hint, min, max, value, onChange }: { label: string; hint: string; min: number; max: number; value: number; onChange(value: number): void }) {
  const [draft, setDraft] = useState<string | null>(null)
  const commit = () => {
    const n = Number.parseInt(draft ?? '', 10)
    if (Number.isFinite(n)) onChange(Math.min(max, Math.max(min, n)))
    setDraft(null)
  }
  return (
    <label className="flex flex-col gap-1">
      <span>
        <span className="font-semibold">{label}</span>
        <span className="block text-xs opacity-60">{hint}</span>
      </span>
      <input
        type="number"
        min={min}
        max={max}
        value={draft ?? value}
        onChange={e => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={e => { if (e.key === 'Enter') commit() }}
        className={`${inputClass} w-24`}
      />
    </label>
  )
}
