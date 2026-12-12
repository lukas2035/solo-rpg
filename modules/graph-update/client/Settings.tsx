import { useState } from 'react'
import type { ModuleSettingsProps } from '@solo-rpg/module-sdk/client'
import { ChipGroup, inputClass } from '@solo-rpg/module-sdk/ui'
import { DEFAULT_SETTINGS, GraphUpdateSettingsSchema, type CreatableKind, type GraphUpdateSettings } from '../shared/index.js'
import { CREATE_MODE_HINT, CREATE_MODE_LABEL, CREATE_MODE_OPTIONS } from './labels.js'

const KINDS: { kind: CreatableKind; label: string }[] = [
  { kind: 'character', label: 'Nové postavy' },
  { kind: 'location', label: 'Nová místa' },
  { kind: 'other', label: 'Ostatní (firmy, předměty…)' },
]

const parse = (value: unknown): GraphUpdateSettings => {
  const parsed = GraphUpdateSettingsSchema.safeParse(value)
  return parsed.success ? parsed.data : DEFAULT_SETTINGS
}

export function UpdateSettingsForm({ value, onChange }: ModuleSettingsProps) {
  const settings = parse(value)
  const update = (patch: Partial<GraphUpdateSettings>) => onChange({ ...settings, ...patch })
  return (
    <div className="flex flex-col gap-3 text-left text-sm text-[var(--text)]">
      <label className="flex items-start gap-2 cursor-pointer">
        <input type="checkbox" checked={settings.autoOnSummary} onChange={e => update({ autoOnSummary: e.target.checked })} className="mt-0.5" />
        <span>
          Aktualizovat graf po shrnutí scény
          <span className="block text-xs opacity-60">Po každém shrnutí AI scénu porovná s grafem a zapíše rozdíly. Bez toho jen ručně (🕸️ u scény).</span>
        </span>
      </label>
      {KINDS.map(({ kind, label }) => (
        <ChipGroup
          key={kind}
          label={label}
          options={CREATE_MODE_OPTIONS}
          value={settings.create[kind]}
          labels={CREATE_MODE_LABEL}
          hints={CREATE_MODE_HINT}
          onChange={mode => update({ create: { ...settings.create, [kind]: mode } })}
        />
      ))}
      <div className="flex flex-wrap gap-4">
        <WordsField label="Délka stavu entity (slov)" min={20} max={400} value={settings.stateWords} onChange={stateWords => update({ stateWords })} />
        <WordsField label="Délka stavu dějové linky (slov)" min={50} max={1000} value={settings.storylineStateWords} onChange={storylineStateWords => update({ storylineStateWords })} />
      </div>
    </div>
  )
}

/** Číslo se uloží až po opuštění pole a oříznuté do rozsahu – mezihodnota při psaní by neprošla schématem */
function WordsField({ label, min, max, value, onChange }: { label: string; min: number; max: number; value: number; onChange(value: number): void }) {
  const [draft, setDraft] = useState<string | null>(null)
  const commit = () => {
    const n = Number.parseInt(draft ?? '', 10)
    if (Number.isFinite(n)) onChange(Math.min(max, Math.max(min, n)))
    setDraft(null)
  }
  return (
    <label className="flex flex-col gap-1">
      <span>{label}</span>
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
