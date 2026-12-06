import { useState } from 'react'
import {
  EMPTY_ENCOUNTER,
  addToEncounter,
  encounterDifficulty,
  encounterNote,
  encounterXp,
  setEncounterCount,
  type Encounter,
  type EncounterDifficulty,
  type EncounterItem,
} from '../shared/index.js'
import { buttonClass, formatXp, primaryButtonClass } from './format.js'
import { MonsterPicker } from './MonsterPicker.js'
import { useParty, type PartyMember } from './partyContext.js'
import { useQueuedData } from './queuedData.js'
import { SourceTag } from './ui.js'
import { XpDialog } from './XpDialog.js'

const NOTE_LIMIT = 500

const TIER_LABEL = { below: 'pod nízkou', low: 'nízká', moderate: 'střední', high: 'vysoká' } as const
const TIER_COLOR = { below: 'bg-sky-400', low: 'bg-emerald-400', moderate: 'bg-amber-400', high: 'bg-red-500' } as const

/** Panel ⚔️ Encounter (docs/TASK_MODULE_DND.md §6.3) */
export function EncounterPanel() {
  const party = useParty()
  const { loading, error, value: encounter, update, reload } = useQueuedData<Encounter>('encounter', EMPTY_ENCOUNTER, 'Encounter se nepodařilo uložit.')
  const [picking, setPicking] = useState(false)
  const [distributing, setDistributing] = useState(false)

  const xpMode = party.leveling === 'xp'
  const active = party.members.filter(m => m.sheet.active)
  const total = encounterXp(encounter.items)
  const difficulty = encounterDifficulty(total, active.map(m => m.sheet.level))
  const note = encounterNote(encounter.items)

  const setCount = (item: EncounterItem, count: number) => void update(e => setEncounterCount(e, item.key, count))
  const clear = () => {
    if (window.confirm('Vyprázdnit encounter?')) void update(() => ({ items: [] }))
  }

  if (loading || !party.loaded) return <p className="p-3 opacity-70">Načítám encounter…</p>
  if (error) {
    return (
      <div className="p-3 flex flex-col gap-2 items-start">
        <p className="text-red-300">{error}</p>
        <button type="button" onClick={() => void reload()} className={buttonClass}>Zkusit znovu</button>
      </div>
    )
  }

  return (
    <div className="p-3 flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => setPicking(p => !p)} className={primaryButtonClass}>
          {picking ? 'Zavřít výběr' : '+ Nestvůra'}
        </button>
        {encounter.items.length > 0 && <button type="button" onClick={clear} className={buttonClass}>Vyprázdnit</button>}
      </div>

      {picking && (
        <MonsterPicker
          xpMode={xpMode}
          onClose={() => setPicking(false)}
          onAdd={m => void update(e => addToEncounter(e, { key: m.key, name: m.name, cr: m.cr, xp: m.xp, source: m.source, tag: m.tag }))}
          onAddCustom={({ name, xp }) => void update(e => addToEncounter(e, { key: `vlastní/${name}/${xp}`, name, cr: null, xp, source: null, tag: null }))}
        />
      )}

      {encounter.items.length === 0 ? (
        <p className="opacity-70">Encounter je prázdný. Přidej nestvůry tlačítkem „+ Nestvůra“.</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {encounter.items.map(item => (
            <li key={item.key} className="flex items-center gap-2 p-1.5 rounded border border-[var(--accent)]/20 bg-black/30 text-sm">
              <div className="flex-1 min-w-0 flex flex-col">
                <span className="flex items-center gap-1.5 min-w-0">
                  <span className="truncate font-semibold">{item.name}</span>
                  <SourceTag source={item.source} tag={item.tag} />
                </span>
                <span className="text-xs opacity-70 tabular-nums">
                  {item.cr === null ? 'vlastní' : `CR ${item.cr}`}
                  {xpMode && ` · ${formatXp(item.xp)} XP/ks`}
                </span>
              </div>
              <div className="flex items-center gap-1">
                <button type="button" onClick={() => setCount(item, item.count - 1)} className={`${buttonClass} w-7`} aria-label={`Ubrat ${item.name}`}
                  title={item.count === 1 ? 'Odebrat z encounteru' : undefined}>−</button>
                <span className="w-7 text-center tabular-nums font-semibold">{item.count}</span>
                <button type="button" onClick={() => setCount(item, item.count + 1)} className={`${buttonClass} w-7`} aria-label={`Přidat ${item.name}`}>+</button>
              </div>
              {xpMode && <span className="w-20 text-right text-xs tabular-nums">{formatXp(item.xp * item.count)} XP</span>}
            </li>
          ))}
        </ul>
      )}

      {encounter.items.length > 0 && (
        <section className="flex flex-col gap-2 border-t border-[var(--accent)]/20 pt-2">
          {xpMode && (
            <div className="flex justify-between items-baseline">
              <span className="opacity-80">Celkem</span>
              <span className="text-lg font-bold tabular-nums">{formatXp(total)} XP</span>
            </div>
          )}
          <DifficultyView difficulty={difficulty} active={active} xpMode={xpMode} />
          {xpMode && (
            <button
              type="button"
              onClick={() => setDistributing(true)}
              disabled={total === 0 || active.length === 0}
              title={active.length === 0 ? 'V družině není žádná aktivní postava' : total === 0 ? 'Encounter nemá žádné XP' : undefined}
              className={`${primaryButtonClass} self-start`}
            >
              Rozdat XP družině
            </button>
          )}
        </section>
      )}

      {distributing && (
        <XpDialog
          target={{ kind: 'party', count: active.length }}
          initialTotal={total}
          initialNote={note.length > NOTE_LIMIT ? `${note.slice(0, NOTE_LIMIT - 1)}…` : note}
          onClose={() => setDistributing(false)}
          onConfirm={async (xp, text) => {
            await party.grant({ target: 'party', total: xp, kind: 'encounter', note: text })
            await update(() => ({ items: [] }))
          }}
        />
      )}
    </div>
  )
}

function DifficultyView({ difficulty, active, xpMode }: { difficulty: EncounterDifficulty; active: PartyMember[]; xpMode: boolean }) {
  if (difficulty.kind === 'no-party') {
    return <p className="text-xs text-amber-300">Obtížnost nejde určit – v družině není žádná aktivní postava.</p>
  }
  const { budget, tier, total, overHigh } = difficulty
  const scale = Math.max(total, budget.high * 1.25, 1)
  const at = (value: number) => `${Math.min(100, (value / scale) * 100)}%`
  const thresholds = [
    { key: 'low', label: 'N', value: budget.low },
    { key: 'moderate', label: 'S', value: budget.moderate },
    { key: 'high', label: 'V', value: budget.high },
  ] as const

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex justify-between items-baseline">
        <span className="opacity-80">Obtížnost</span>
        <span className={`font-bold ${tier === 'high' ? 'text-red-300' : tier === 'moderate' ? 'text-amber-300' : ''}`}>{TIER_LABEL[tier]}</span>
      </div>
      {/* Pozice prahů a výplně se počítají – Tailwind na dynamická procenta nestačí */}
      <div className="relative h-3 rounded-full bg-white/10 mt-3">
        <div className={`absolute inset-y-0 left-0 rounded-full ${TIER_COLOR[tier]}`} style={{ width: at(total) }} />
        {thresholds.map(t => (
          <div key={t.key} className="absolute -top-3.5 bottom-0 flex flex-col items-center -translate-x-1/2" style={{ left: at(t.value) }}
            title={`${TIER_LABEL[t.key]}${xpMode ? `: ${formatXp(t.value)} XP` : ''}`}>
            <span className="text-[9px] leading-3 opacity-70">{t.label}</span>
            <span className="w-px flex-1 bg-white/80" />
          </div>
        ))}
      </div>
      {xpMode && (
        <div className="flex justify-between text-[10px] opacity-60 tabular-nums">
          <span>N {formatXp(budget.low)}</span>
          <span>S {formatXp(budget.moderate)}</span>
          <span>V {formatXp(budget.high)}</span>
        </div>
      )}
      {overHigh > 0 && (
        <p className="text-xs text-red-300">
          ⚠ Přesahuje vysokou obtížnost{xpMode ? ` o ${formatXp(overHigh)} XP` : ` o ${Math.round((overHigh / budget.high) * 100)} %`}.
        </p>
      )}
      <p className="text-xs opacity-70">
        Počítá se z: {active.map(m => `${m.character.nickname} (${m.sheet.level})`).join(', ')}
      </p>
    </div>
  )
}
