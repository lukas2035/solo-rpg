import { useEffect, useMemo, useState } from 'react'
import { useModule } from '@solo-rpg/module-sdk/client'
import { inputClass } from '@solo-rpg/module-sdk/ui'
import { CR_VALUES, type ChallengeRating, type Monster, type MonstersResponse } from '../shared/index.js'
import { buttonClass, formatXp, linkButtonClass, parseCount, primaryButtonClass } from './format.js'
import { SourceTag } from './ui.js'

const RESULT_LIMIT = 60

/** Hledání bez ohledu na velikost písmen a diakritiku */
const normalize = (text: string) => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim()

export interface CustomItem {
  name: string
  xp: number
}

interface MonsterPickerProps {
  xpMode: boolean
  onAdd(monster: Monster): void
  onAddCustom(item: CustomItem): void
  onClose(): void
}

/** Výběr nestvůry ze souborů + vlastní položka (docs/TASK_MODULE_DND.md §6.3) */
export function MonsterPicker({ xpMode, onAdd, onAddCustom, onClose }: MonsterPickerProps) {
  const { api } = useModule()
  const [catalog, setCatalog] = useState<MonstersResponse | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [query, setQuery] = useState('')
  const [source, setSource] = useState('')
  const [cr, setCr] = useState<ChallengeRating | ''>('')
  const [problemsOpen, setProblemsOpen] = useState(false)
  const [customName, setCustomName] = useState('')
  const [customXp, setCustomXp] = useState(0)

  const load = async (force: boolean) => {
    setBusy(true)
    try {
      setCatalog(await api.request<MonstersResponse>(force ? 'POST' : 'GET', force ? '/monsters/reload' : '/monsters'))
      setLoadError(null)
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'Nestvůry se nepodařilo načíst.')
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    let cancelled = false
    api.request<MonstersResponse>('GET', '/monsters')
      .then(response => { if (!cancelled) setCatalog(response) })
      .catch((error: unknown) => { if (!cancelled) setLoadError(error instanceof Error ? error.message : 'Nestvůry se nepodařilo načíst.') })
    return () => { cancelled = true }
  }, [api])

  const sources = useMemo(() => {
    const byName = new Map<string, string | null>()
    catalog?.monsters.forEach(m => { if (!byName.has(m.source)) byName.set(m.source, m.tag) })
    return [...byName].map(([name, tag]) => ({ name, tag })).sort((a, b) => a.name.localeCompare(b.name))
  }, [catalog])

  const crs = useMemo(() => {
    const present = new Set(catalog?.monsters.map(m => m.cr))
    return CR_VALUES.filter(value => present.has(value))
  }, [catalog])

  const results = useMemo(() => {
    if (!catalog) return []
    const needle = normalize(query)
    return catalog.monsters
      .filter(m => (!source || m.source === source) && (!cr || m.cr === cr) && (!needle || normalize(m.name).includes(needle)))
      .sort((a, b) => a.name.localeCompare(b.name) || a.source.localeCompare(b.source))
  }, [catalog, query, source, cr])

  const addCustom = () => {
    const name = customName.trim()
    if (!name) return
    onAddCustom({ name, xp: customXp })
    setCustomName('')
    setCustomXp(0)
  }

  return (
    <section className="flex flex-col gap-2 p-2 rounded-lg border border-[var(--accent)]/60 bg-black/40">
      <div className="flex items-center gap-2">
        <h3 className="font-semibold flex-1">Přidat nestvůru</h3>
        <button type="button" onClick={() => void load(true)} disabled={busy} className={linkButtonClass} title="Znovu načíst soubory s nestvůrami">
          {busy ? 'Načítám…' : 'Načíst znovu'}
        </button>
        <button type="button" onClick={onClose} className={buttonClass}>Zavřít</button>
      </div>

      {loadError && <p className="text-xs text-red-300">{loadError}</p>}
      {!catalog && !loadError && <p className="text-xs opacity-70">Načítám nestvůry…</p>}

      {catalog && catalog.monsters.length === 0 && (
        <div className="text-xs flex flex-col gap-1 p-2 rounded border border-amber-400/50 bg-amber-950/30">
          <p>Nejsou načtené žádné nestvůry.</p>
          <p>
            Soubory <code>*.json</code> s nestvůrami patří do složky <code className="break-all select-all">{catalog.folder}</code>{' '}
            (formát popisuje <code>README.txt</code> v téže složce). Pak klikni na „Načíst znovu“.
          </p>
        </div>
      )}

      {catalog && catalog.problems.length > 0 && (
        <div className="text-xs">
          <button type="button" onClick={() => setProblemsOpen(o => !o)} className="text-amber-300 hover:underline">
            {problemsOpen ? '▾' : '▸'} Problémy při načítání ({catalog.problems.length})
          </button>
          {problemsOpen && (
            <ul className="mt-1 flex flex-col gap-0.5 max-h-40 overflow-auto pl-3">
              {catalog.problems.map((p, i) => (
                <li key={i} className="opacity-80">
                  {p.file && <span className="font-semibold">{p.file}{p.item !== null && ` #${p.item}`}: </span>}
                  {p.message}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {catalog && catalog.monsters.length > 0 && (
        <>
          <input
            type="search"
            autoFocus
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Hledat podle jména…"
            className={`${inputClass} py-1`}
          />
          <div className="flex flex-wrap gap-2">
            <select value={source} onChange={e => setSource(e.target.value)} className={`${inputClass} py-1 flex-1 min-w-[8rem]`} aria-label="Zdroj">
              <option value="">Všechny zdroje</option>
              {sources.map(s => <option key={s.name} value={s.name}>{s.tag ? `${s.tag} – ${s.name}` : s.name}</option>)}
            </select>
            <select value={cr} onChange={e => setCr(e.target.value as ChallengeRating | '')} className={`${inputClass} py-1`} aria-label="CR">
              <option value="">Každé CR</option>
              {crs.map(value => <option key={value} value={value}>CR {value}</option>)}
            </select>
          </div>
          <ul className="flex flex-col max-h-72 overflow-auto rounded border border-[var(--accent)]/15">
            {results.slice(0, RESULT_LIMIT).map(m => (
              <li key={m.key}>
                <button
                  type="button"
                  onClick={() => onAdd(m)}
                  title={[m.size, m.type, m.ac !== undefined && `AC ${m.ac}`, m.hp !== undefined && `HP ${m.hp}`, m.page !== undefined && `str. ${m.page}`, m.notes]
                    .filter(Boolean).join(' · ') || undefined}
                  className="w-full flex items-center gap-2 px-2 py-1 text-left text-sm hover:bg-[var(--accent)]/15"
                >
                  <span className="text-[var(--accent)] font-bold">+</span>
                  <span className="flex-1 min-w-0 truncate">{m.name}</span>
                  <SourceTag source={m.source} tag={m.tag} />
                  <span className="text-xs opacity-70 whitespace-nowrap tabular-nums">CR {m.cr}</span>
                  {xpMode && <span className="text-xs opacity-70 whitespace-nowrap tabular-nums w-16 text-right">{formatXp(m.xp)} XP</span>}
                </button>
              </li>
            ))}
            {results.length === 0 && <li className="px-2 py-1 text-xs opacity-70">Nic neodpovídá hledání.</li>}
            {results.length > RESULT_LIMIT && (
              <li className="px-2 py-1 text-xs opacity-60">… a dalších {results.length - RESULT_LIMIT}; upřesni hledání.</li>
            )}
          </ul>
        </>
      )}

      <form
        onSubmit={e => {
          e.preventDefault()
          addCustom()
        }}
        className="flex flex-wrap items-end gap-2 border-t border-[var(--accent)]/20 pt-2"
      >
        <label className="flex flex-col gap-0.5 text-xs flex-1 min-w-[8rem]">
          Vlastní položka
          <input type="text" value={customName} maxLength={120} onChange={e => setCustomName(e.target.value)} placeholder="Jméno" className={`${inputClass} py-1`} />
        </label>
        <label className="flex flex-col gap-0.5 text-xs">
          {xpMode ? 'XP' : 'XP (pro obtížnost)'}
          <input type="text" inputMode="numeric" value={String(customXp)} onChange={e => setCustomXp(parseCount(e.target.value))} className={`${inputClass} py-1 w-24 tabular-nums`} />
        </label>
        <button type="submit" disabled={!customName.trim()} className={primaryButtonClass}>Přidat</button>
      </form>
    </section>
  )
}
