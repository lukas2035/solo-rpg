import { useState } from 'react'
import { useFormSubmit, type SlotProps } from '@solo-rpg/module-sdk/client'
import { inputClass } from '@solo-rpg/module-sdk/ui'
import { MAX_LEVEL, clampXpToLevel, isLevelUpPending, levelProgress, minXpForLevel, nextLevelXp, type Sheet } from '../shared/index.js'
import { formatXp, parseCount } from './format.js'
import { useParty } from './partyContext.js'
import { ProgressBar } from './ui.js'

const LEVELS = Array.from({ length: MAX_LEVEL }, (_, i) => i + 1)
const NEW_SHEET: Sheet = { active: true, level: 1, xp: 0 }

interface Draft {
  managed: boolean
  sheet: Sheet
}

/** Slot `entity.form`: správa postavy v modulu přímo v dialogu postavy; ukládá se s formulářem postavy */
export function CharacterSheetSection({ kind, entityId, form }: SlotProps['entity.form']) {
  const party = useParty()
  /** null = hráč sekcí nehýbal (platí uložený stav) */
  const [draft, setDraft] = useState<Draft | null>(null)
  const saved = entityId ? party.sheets[entityId] ?? null : null
  const current: Draft = draft ?? { managed: saved !== null, sheet: saved ?? NEW_SHEET }
  const xpMode = party.leveling === 'xp'

  useFormSubmit(form, async id => {
    if (draft === null) return
    if (draft.managed) await party.saveSheet(id, draft.sheet)
    else if (party.sheets[id]) await party.removeSheet(id)
  })

  if (kind !== 'character' || !party.loaded) return null

  const update = (sheet: Partial<Sheet>) => setDraft({ managed: true, sheet: { ...current.sheet, ...sheet } })
  const { sheet } = current
  const next = nextLevelXp(sheet.level)

  return (
    <fieldset className="flex flex-col gap-2 text-left text-sm text-[var(--text)] p-3 rounded-lg border border-[var(--accent)]/30">
      <label className="flex items-center gap-3 cursor-pointer">
        <input
          type="checkbox"
          checked={current.managed}
          onChange={e => setDraft({ managed: e.target.checked, sheet: current.sheet })}
          className="w-5 h-5 accent-[var(--accent)] cursor-pointer"
        />
        <span className="font-semibold">🐉 Spravovat v modulu D&amp;D 5.5</span>
      </label>

      {current.managed && (
        <div className="flex flex-col gap-2 pl-8">
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={sheet.active} onChange={e => update({ active: e.target.checked })} className="w-4 h-4 accent-[var(--accent)] cursor-pointer" />
              Aktivní <span className="text-xs opacity-60">(dostává XP družiny, počítá se do obtížnosti)</span>
            </label>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1 text-xs">
              Úroveň
              <select
                value={sheet.level}
                onChange={e => {
                  const level = Number(e.target.value)
                  update({ level, xp: xpMode ? clampXpToLevel(level, sheet.xp) : sheet.xp })
                }}
                className={`${inputClass} py-1`}
              >
                {LEVELS.map(l => <option key={l} value={l}>{l}</option>)}
              </select>
            </label>
            {xpMode && (
              <label className="flex flex-col gap-1 text-xs">
                XP
                <input
                  type="text"
                  inputMode="numeric"
                  value={String(sheet.xp)}
                  onChange={e => update({ xp: parseCount(e.target.value) })}
                  className={`${inputClass} py-1 w-32 tabular-nums`}
                />
              </label>
            )}
          </div>
          {xpMode && (
            <div className="flex flex-col gap-1 max-w-sm">
              <div className="flex justify-between text-xs opacity-80 tabular-nums">
                <span>{formatXp(sheet.xp)} / {next === null ? 'max. úroveň' : `${formatXp(next)} XP`}</span>
                {isLevelUpPending(sheet) && <span className="px-1.5 rounded bg-amber-400 text-black text-[10px] font-bold">LEVEL UP</span>}
              </div>
              <ProgressBar value={levelProgress(sheet)} highlight={isLevelUpPending(sheet)} />
              {sheet.xp < minXpForLevel(sheet.level) && (
                <p className="text-xs text-amber-300">XP jsou pod minimem úrovně {sheet.level} ({formatXp(minXpForLevel(sheet.level))}).</p>
              )}
            </div>
          )}
        </div>
      )}
    </fieldset>
  )
}
