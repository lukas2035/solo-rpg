import { useState } from 'react'
import { useCampaign, useCampaignActions, useModule } from '@solo-rpg/module-sdk/client'
import {
  DEFAULT_SETTINGS, LibrarySettingsSchema, allTags, dieSize, matchesTags, resultsMarkdown, rollDie, rowAt, sameText,
  type Combo, type LibrarySettings, type LibraryTable, type WithId,
} from '../shared/index.js'
import { useLibrary } from './libraryContext.js'
import { buttonClass, message, plural, primaryButtonClass, smallInputClass } from './format.js'
import { Chip, ErrorBox } from './ui.js'

interface Result {
  key: string
  tableId: string
  label: string
  roll: number
  text: string
}

interface Info {
  text: string
  /** Text připsaný do zadání scény – nabídne se Vrátit */
  appended?: { sceneId: string; text: string }
}

const rollOn = (table: WithId<LibraryTable>): Omit<Result, 'key'> => {
  const roll = rollDie(dieSize(table.rows))
  return { tableId: table.id, label: table.name, roll, text: rowAt(table.rows, roll)?.text ?? '' }
}

/** Házení: výběr tabulek a kombinací kampaně a výsledky, které jdou předat do scény */
export function RollView({ onManage }: { onManage(): void }) {
  const library = useLibrary()
  const module = useModule<LibrarySettings>()
  const { currentScene } = useCampaign()
  const actions = useCampaignActions()
  const parsed = LibrarySettingsSchema.safeParse(module.settings)
  const chosen = (parsed.success ? parsed.data : DEFAULT_SETTINGS).tags

  const [query, setQuery] = useState('')
  const [results, setResults] = useState<Result[]>([])
  const [comboName, setComboName] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [info, setInfo] = useState<Info | null>(null)

  const tags = allTags([...library.tables, ...library.combos, { tags: chosen }])
  const visible = (item: { name: string; tags: string[] }) =>
    matchesTags(item, chosen) && item.name.toLocaleLowerCase('cs').includes(query.trim().toLocaleLowerCase('cs'))
  const tables = library.tables.filter(visible)
  const combos = library.combos.filter(visible)
  const markdown = resultsMarkdown(results)

  const run = async (action: () => Promise<Info | null>, fallback: string) => {
    if (busy) return
    setBusy(true)
    setError(null)
    setInfo(null)
    try {
      setInfo(await action())
    } catch (err) {
      setError(message(err, fallback))
    } finally {
      setBusy(false)
    }
  }

  const add = (rolled: Omit<Result, 'key'>[]) => {
    setError(null)
    setInfo(null)
    setResults(prev => [...prev, ...rolled.map(r => ({ ...r, key: crypto.randomUUID() }))])
  }
  const rollCombo = (combo: Combo) => {
    const found = combo.tableIds.map(id => library.tables.find(t => t.id === id)).filter(t => t !== undefined)
    add(found.map(rollOn))
    const missing = combo.tableIds.length - found.length
    if (missing) setError(`Kombinaci „${combo.name}“ chybí ${plural(missing, 'smazaná tabulka', 'smazané tabulky', 'smazaných tabulek')}.`)
  }
  const change = (key: string, next: Partial<Result>) => setResults(prev => prev.map(r => (r.key === key ? { ...r, ...next } : r)))

  const toggleTag = (tag: string) => {
    const next = chosen.some(t => sameText(t, tag)) ? chosen.filter(t => !sameText(t, tag)) : [...chosen, tag]
    void run(async () => { await module.saveSettings({ tags: next }); return null }, 'Výběr štítků se nepodařilo uložit.')
  }

  const toBrief = () =>
    run(async () => {
      const appended = { sceneId: currentScene!.id, text: markdown }
      await module.api.request('POST', `/scenes/${encodeURIComponent(appended.sceneId)}/brief`, { text: appended.text })
      await actions.reload()
      return { text: 'Připsáno do zadání scény pro AI. Najdeš ho v ✏️ úpravě scény.', appended }
    }, 'Zadání scény se nepodařilo uložit.')
  const undoBrief = ({ sceneId, text }: NonNullable<Info['appended']>) =>
    run(async () => {
      await module.api.request('POST', `/scenes/${encodeURIComponent(sceneId)}/brief/undo`, { text })
      await actions.reload()
      return { text: 'Ze zadání scény je to zase pryč.' }
    }, 'Zadání scény se nepodařilo vrátit.')
  const toScene = () =>
    run(async () => {
      await actions.insertIntoScene({ markdown })
      return { text: 'Výsledky jsou vložené do scény.' }
    }, 'Výsledky se nepodařilo vložit do scény.')
  const copy = () =>
    run(async () => {
      await navigator.clipboard.writeText(markdown)
      return { text: 'Zkopírováno.' }
    }, 'Nepodařilo se kopírovat do schránky.')
  const saveCombo = () =>
    run(async () => {
      const name = comboName!.trim()
      // Kombinace převezme štítky svých tabulek, aby se nabízela tam, kde ony
      const used = library.tables.filter(t => results.some(r => r.tableId === t.id))
      await library.saveCombo(null, { name, tags: used.some(t => !t.tags.length) ? [] : allTags(used), tableIds: results.map(r => r.tableId) })
      setComboName(null)
      return { text: `Kombinace „${name}“ je uložená.` }
    }, 'Kombinaci se nepodařilo uložit.')

  if (!library.tables.length) {
    return (
      <div className="flex flex-col items-start gap-3">
        <p className="opacity-70">Zatím tu nejsou žádné tabulky. Vlož je z Notion nebo ze souboru, budou společné pro všechny kampaně.</p>
        <button type="button" onClick={onManage} className={primaryButtonClass}>Přidat tabulky</button>
      </div>
    )
  }

  const noScene = currentScene ? undefined : 'Nejdřív otevři scénu'

  return (
    <div className="flex flex-col gap-3">
      {results.length > 0 && (
        <section className="flex flex-col gap-2 p-2 rounded-lg border border-[var(--accent)]/40 bg-black/30">
          {results.map(result => (
            <ResultRow
              key={result.key}
              result={result}
              table={library.tables.find(t => t.id === result.tableId)}
              onChange={next => change(result.key, next)}
              onRemove={() => setResults(prev => prev.filter(r => r.key !== result.key))}
            />
          ))}
          <div className="flex flex-wrap gap-1.5">
            <button type="button" onClick={() => void toScene()} disabled={busy || !currentScene || !markdown} className={primaryButtonClass} title={noScene ?? 'Vloží výsledky jako text přímo do scény'}>
              Vložit do scény
            </button>
            <button type="button" onClick={() => void toBrief()} disabled={busy || !currentScene || !markdown} className={buttonClass}
              title={noScene ?? 'Připíše výsledky do pole „Zadání scény pro AI“. Ve scéně vidět nejsou; dostane je AI, až v ní necháš něco vygenerovat. Bez zapnutého AI modulu se nic nestane.'}>
              Do zadání pro AI
            </button>
            <button type="button" onClick={() => void copy()} disabled={busy || !markdown} className={buttonClass}>Kopírovat</button>
            <button type="button" onClick={() => setComboName(comboName === null ? '' : null)} disabled={busy} className={buttonClass} title="Uloží tyto tabulky jako kombinaci, na kterou jde příště hodit najednou">
              Uložit jako kombinaci
            </button>
            <button type="button" onClick={() => { setResults([]); setComboName(null); setInfo(null); setError(null) }} disabled={busy} className={buttonClass}>Vyčistit</button>
          </div>
          {comboName !== null && (
            <form onSubmit={e => { e.preventDefault(); if (comboName.trim()) void saveCombo() }} className="flex gap-1.5">
              <input value={comboName} onChange={e => setComboName(e.target.value)} autoFocus maxLength={120} placeholder="Název kombinace" aria-label="Název kombinace" className={`${smallInputClass} flex-1 min-w-0`} />
              <button type="submit" disabled={busy || !comboName.trim()} className={buttonClass}>Uložit</button>
            </form>
          )}
        </section>
      )}
      {error && <ErrorBox>{error}</ErrorBox>}
      {info && (
        <div className="flex items-center gap-2">
          <p role="status" className="text-xs text-emerald-300">{info.text}</p>
          {info.appended && <button type="button" onClick={() => void undoBrief(info.appended!)} disabled={busy} className={buttonClass} title="Odebere připsané výsledky ze zadání scény">Vrátit</button>}
        </div>
      )}

      {tags.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs opacity-60" title="Platí pro tuto kampaň. Tabulky bez štítku se nabízejí vždy.">Štítky kampaně:</span>
          {tags.map(tag => <Chip key={tag} selected={chosen.some(t => sameText(t, tag))} onClick={() => toggleTag(tag)}>{tag}</Chip>)}
          {!chosen.length && <span className="text-xs opacity-60">(vše)</span>}
        </div>
      )}
      <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Hledat tabulku" aria-label="Hledat tabulku" className={smallInputClass} />

      {combos.length > 0 && (
        <section className="flex flex-col gap-1">
          <h3 className="text-xs font-semibold text-[var(--accent)]">Kombinace</h3>
          {combos.map(combo => (
            <RollButton key={combo.id} name={combo.name} detail={plural(combo.tableIds.length, 'hod', 'hody', 'hodů')} icon="🎲🎲" onClick={() => rollCombo(combo)}
              title={combo.tableIds.map(id => library.tables.find(t => t.id === id)?.name ?? '(smazaná tabulka)').join(' + ')} />
          ))}
        </section>
      )}
      <section className="flex flex-col gap-1">
        <h3 className="text-xs font-semibold text-[var(--accent)]">Tabulky</h3>
        {tables.map(table => <RollButton key={table.id} name={table.name} detail={`k${dieSize(table.rows)}`} icon="🎲" onClick={() => add([rollOn(table)])} title={table.note || 'Hodit na tabulce'} />)}
        {!tables.length && <p className="text-xs opacity-60">Žádná tabulka neodpovídá hledání a štítkům kampaně.</p>}
      </section>
    </div>
  )
}

function RollButton({ name, detail, icon, title, onClick }: { name: string; detail: string; icon: string; title: string; onClick(): void }) {
  return (
    <button type="button" onClick={onClick} title={title}
      className="flex items-center gap-2 px-2 py-1.5 rounded-lg border border-[var(--accent)]/25 bg-black/30 text-left hover:border-[var(--accent)] hover:bg-[var(--accent)]/10 transition-colors cursor-pointer">
      <span aria-hidden>{icon}</span>
      <span className="flex-1 min-w-0 truncate">{name}</span>
      <span className="text-xs opacity-60 tabular-nums">{detail}</span>
    </button>
  )
}

interface ResultRowProps {
  result: Result
  /** Mezitím smazaná tabulka = nejde přehodit, výsledek zůstává */
  table: WithId<LibraryTable> | undefined
  onChange(next: Partial<Result>): void
  onRemove(): void
}

function ResultRow({ result, table, onChange, onRemove }: ResultRowProps) {
  const [draft, setDraft] = useState<string | null>(null)
  const size = table ? dieSize(table.rows) : null
  const commit = (value: string) => {
    const roll = Number(value)
    const row = value.trim() && table ? rowAt(table.rows, roll) : null
    if (row && roll !== result.roll) onChange({ roll, text: row.text })
    setDraft(null)
  }
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-1.5 text-xs">
        <span className="flex-1 min-w-0 truncate font-semibold text-[var(--accent)]" title={result.label}>{result.label}</span>
        <input
          type="text"
          inputMode="numeric"
          value={draft ?? String(result.roll)}
          disabled={!table}
          onFocus={e => e.target.select()}
          onChange={e => setDraft(e.target.value)}
          onBlur={e => commit(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}
          aria-label={`Hod: ${result.label}`}
          title="Číslo z vlastní kostky"
          className={`${smallInputClass} w-12 text-right tabular-nums`}
        />
        {size !== null && <span className="opacity-60">/ k{size}</span>}
        <button type="button" disabled={!table} onClick={() => { if (table) onChange(rollOn(table)) }} className={buttonClass} title="Hodit znovu" aria-label={`Hodit znovu: ${result.label}`}>🎲</button>
        <button type="button" onClick={onRemove} className={buttonClass} title="Odebrat výsledek" aria-label={`Odebrat: ${result.label}`}>✕</button>
      </div>
      <input value={result.text} onChange={e => onChange({ text: e.target.value })} aria-label={`Výsledek: ${result.label}`} title="Výsledek jde před vložením upravit" className={smallInputClass} />
    </div>
  )
}
