import { useState } from 'react'
import { inputClass } from '@solo-rpg/module-sdk/ui'
import { EMPTY_SUPPLIES, passDay, type Supplies } from '../shared/index.js'
import { buttonClass, parseCount, primaryButtonClass } from './format.js'
import { useParty } from './partyContext.js'
import { useQueuedData } from './queuedData.js'

const MAX_COUNT = 100_000

const ROWS: { key: keyof Supplies; icon: string; label: string }[] = [
  { key: 'rations', icon: '🍖', label: 'Jídlo (dávky)' },
  { key: 'water', icon: '💧', label: 'Voda' },
  { key: 'torches', icon: '🔥', label: 'Pochodně' },
]

/** 1 dávka, 2 dávky, 5 dávek */
const plural = (n: number, one: string, few: string, many: string) => `${n} ${n === 1 ? one : n >= 2 && n <= 4 ? few : many}`

interface DayResult {
  active: number
  missing: { rations: number; water: number }
}

/** Panel 🎒 Zásoby (docs/TASK_MODULE_DND.md §6.4) */
export function SuppliesPanel() {
  const party = useParty()
  const { loading, error, value: supplies, update, reload } = useQueuedData<Supplies>('supplies', EMPTY_SUPPLIES, 'Zásoby se nepodařilo uložit.')
  const [lastDay, setLastDay] = useState<DayResult | null>(null)
  const active = party.members.filter(m => m.sheet.active).length

  const change = (key: keyof Supplies, value: (current: number) => number) =>
    void update(current => ({ ...current, [key]: Math.min(MAX_COUNT, Math.max(0, value(current[key]))) }))

  const dayPassed = () => {
    let result: DayResult | null = null
    void update(current => {
      const day = passDay(current, active)
      result = { active, missing: day.missing }
      return day.supplies
    })
    setLastDay(result)
  }

  if (loading) return <p className="p-3 opacity-70">Načítám zásoby…</p>
  if (error) {
    return (
      <div className="p-3 flex flex-col gap-2 items-start">
        <p className="text-red-300">{error}</p>
        <button type="button" onClick={() => void reload()} className={buttonClass}>Zkusit znovu</button>
      </div>
    )
  }

  const missing = lastDay && (lastDay.missing.rations > 0 || lastDay.missing.water > 0)

  return (
    <div className="p-3 flex flex-col gap-3">
      <div className="flex flex-col gap-2">
        {ROWS.map(row => (
          <SupplyRow key={row.key} icon={row.icon} label={row.label} value={supplies[row.key]}
            onAdd={amount => change(row.key, v => v + amount)} onSet={value => change(row.key, () => value)} />
        ))}
      </div>

      <div className="flex flex-col gap-1.5 border-t border-[var(--accent)]/20 pt-3">
        <div>
          <button type="button" onClick={dayPassed} disabled={active === 0} className={primaryButtonClass}
            title={active === 0 ? 'V družině není žádná aktivní postava' : undefined}>
            ☀️ Uplynul den
          </button>
        </div>
        <p className="text-xs opacity-70">
          {active === 0
            ? 'Spotřeba se počítá z aktivních postav družiny – žádná teď není.'
            : `Odečte ${plural(active, 'dávku', 'dávky', 'dávek')} jídla a vody (1 za každou aktivní postavu).`}
        </p>
        {lastDay && !missing && <p className="text-xs text-emerald-300">Den uplynul – jídla i vody bylo dost.</p>}
        {lastDay && missing && (
          <p className="text-xs text-amber-300">
            Den uplynul, ale zásoby nestačily:
            {lastDay.missing.rations > 0 && ` chybí ${plural(lastDay.missing.rations, 'dávka', 'dávky', 'dávek')} jídla`}
            {lastDay.missing.rations > 0 && lastDay.missing.water > 0 && ' a'}
            {lastDay.missing.water > 0 && ` chybí ${plural(lastDay.missing.water, 'dávka', 'dávky', 'dávek')} vody`}.
          </p>
        )}
      </div>
    </div>
  )
}

interface SupplyRowProps {
  icon: string
  label: string
  value: number
  onAdd(amount: number): void
  onSet(value: number): void
}

function SupplyRow({ icon, label, value, onAdd, onSet }: SupplyRowProps) {
  const [draft, setDraft] = useState<string | null>(null)
  const commit = () => {
    if (draft !== null && draft.trim() !== '') onSet(parseCount(draft, MAX_COUNT))
    setDraft(null)
  }

  return (
    <div className="flex items-center gap-2 p-2 rounded-lg border border-[var(--accent)]/25 bg-black/30">
      <span className="text-lg" aria-hidden>{icon}</span>
      <span className="flex-1 min-w-0 truncate">{label}</span>
      <input
        type="text"
        inputMode="numeric"
        aria-label={label}
        value={draft ?? String(value)}
        onFocus={e => e.target.select()}
        onChange={e => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={e => {
          if (e.key === 'Enter') e.currentTarget.blur()
          if (e.key === 'Escape') setDraft(null)
        }}
        className={`${inputClass} py-1 w-16 text-right tabular-nums`}
      />
      <button type="button" onClick={() => onAdd(-1)} disabled={value === 0} className={buttonClass}>−1</button>
      <button type="button" onClick={() => onAdd(1)} className={buttonClass}>+1</button>
      <button type="button" onClick={() => onAdd(5)} className={buttonClass}>+5</button>
    </div>
  )
}
