import { useState } from 'react'
import { useModule } from '@solo-rpg/module-sdk/client'
import { allTags, dieSize, libraryFile, sameText, tableMarkdown, type Combo, type LibrarySettings, type LibraryTable, type WithId } from '../shared/index.js'
import { ComboEditor } from './ComboEditor.js'
import { ImportDialog } from './ImportDialog.js'
import { useLibrary } from './libraryContext.js'
import { TableEditor } from './TableEditor.js'
import { buttonClass, dangerButtonClass, message, plural, primaryButtonClass, smallInputClass } from './format.js'
import { ErrorBox } from './ui.js'

type Open = { kind: 'import' } | { kind: 'edit'; table: WithId<LibraryTable> | null } | { kind: 'combo'; combo: WithId<Combo> | null } | null

function download(fileName: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** Správa celé knihovny bez ohledu na štítky kampaně */
export function ManageView() {
  const library = useLibrary()
  const { settings } = useModule<LibrarySettings>()
  const [open, setOpen] = useState<Open>(null)
  const [query, setQuery] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [info, setInfo] = useState<string | null>(null)
  /** Štítky posledního importu; null = ještě se neimportovalo, platí štítky kampaně */
  const [importTags, setImportTags] = useState<string[] | null>(null)

  const known = allTags(library.tables)
  const needle = query.trim().toLocaleLowerCase('cs')
  const tables = library.tables.filter(t => [t.name, ...t.tags].some(text => text.toLocaleLowerCase('cs').includes(needle)))

  const run = async (action: () => Promise<string | null>, fallback: string) => {
    setError(null)
    setInfo(null)
    try {
      setInfo(await action())
    } catch (err) {
      setError(message(err, fallback))
    }
  }
  const removeTable = (table: WithId<LibraryTable>) => {
    const used = library.combos.filter(c => c.tableIds.includes(table.id))
    const note = used.length ? ` Používá ji ${plural(used.length, 'kombinace', 'kombinace', 'kombinací')}, bude v ní chybět.` : ''
    if (!window.confirm(`Smazat tabulku „${table.name}“ ze všech kampaní?${note} Nejde to vrátit.`)) return
    void run(async () => { await library.deleteTable(table.id); return null }, 'Tabulku se nepodařilo smazat.')
  }
  const removeCombo = (combo: WithId<Combo>) => {
    if (!window.confirm(`Smazat kombinaci „${combo.name}“? Tabulky zůstanou.`)) return
    void run(async () => { await library.deleteCombo(combo.id); return null }, 'Kombinaci se nepodařilo smazat.')
  }
  const copy = (table: LibraryTable) =>
    void run(async () => { await navigator.clipboard.writeText(tableMarkdown(table)); return `Tabulka „${table.name}“ je ve schránce jako Markdown.` }, 'Nepodařilo se kopírovat do schránky.')

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-1.5">
        <button type="button" onClick={() => setOpen({ kind: 'import' })} className={primaryButtonClass}>📥 Import</button>
        <button type="button" onClick={() => setOpen({ kind: 'edit', table: null })} className={buttonClass}>+ Nová tabulka</button>
        <button type="button" onClick={() => setOpen({ kind: 'combo', combo: null })} disabled={!library.tables.length} className={buttonClass} title="Několik tabulek, na které se hodí najednou v daném pořadí">+ Nová kombinace</button>
        <button
          type="button"
          disabled={!library.tables.length}
          onClick={() => download(`tabulky-${new Date().toLocaleDateString('sv-SE')}.json`, JSON.stringify(libraryFile(library.tables, library.combos), null, 2))}
          className={buttonClass}
          title="Stáhne všechny tabulky a kombinace do jednoho souboru, který jde zase naimportovat"
        >
          📤 Export všeho
        </button>
      </div>
      {error && <ErrorBox>{error}</ErrorBox>}
      {info && <p role="status" className="text-xs text-emerald-300">{info}</p>}

      {library.tables.length > 0 && <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Hledat podle názvu nebo štítku" aria-label="Hledat podle názvu nebo štítku" className={smallInputClass} />}
      <ul className="flex flex-col gap-1">
        {tables.map(table => (
          <li key={table.id} className="flex items-center gap-1.5 px-2 py-1.5 rounded-lg border border-[var(--accent)]/25 bg-black/30">
            <button type="button" onClick={() => setOpen({ kind: 'edit', table })} className="flex-1 min-w-0 text-left cursor-pointer hover:text-[var(--accent)]" title="Upravit tabulku">
              <span className="block truncate">{table.name}</span>
              <span className="block truncate text-xs opacity-60">k{dieSize(table.rows)} · {table.tags.join(', ') || 'univerzální'}</span>
            </button>
            <button type="button" onClick={() => copy(table)} className={buttonClass} title="Zkopírovat jako Markdown (třeba do Notion)" aria-label={`Kopírovat: ${table.name}`}>📋</button>
            <button type="button" onClick={() => removeTable(table)} className={dangerButtonClass} aria-label={`Smazat: ${table.name}`} title="Smazat">🗑️</button>
          </li>
        ))}
      </ul>

      {library.combos.length > 0 && (
        <section className="flex flex-col gap-1">
          <h3 className="text-xs font-semibold text-[var(--accent)]">Kombinace</h3>
          <ul className="flex flex-col gap-1">
            {library.combos.map(combo => (
              <li key={combo.id} className="flex items-center gap-1.5 px-2 py-1.5 rounded-lg border border-[var(--accent)]/25 bg-black/30">
                <button type="button" onClick={() => setOpen({ kind: 'combo', combo })} className="flex-1 min-w-0 text-left cursor-pointer hover:text-[var(--accent)]" title="Upravit kombinaci">
                  <span className="block truncate">{combo.name}</span>
                  <span className="block truncate text-xs opacity-60">
                    {combo.tableIds.map(id => library.tables.find(t => t.id === id)?.name ?? '⚠️ smazaná tabulka').join(' + ')}
                  </span>
                </button>
                <button type="button" onClick={() => removeCombo(combo)} className={dangerButtonClass} aria-label={`Smazat: ${combo.name}`} title="Smazat">🗑️</button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {open?.kind === 'edit' && <TableEditor table={open.table} onClose={() => setOpen(null)} />}
      {open?.kind === 'combo' && <ComboEditor combo={open.combo} onClose={() => setOpen(null)} />}
      {open?.kind === 'import' && (
        <ImportDialog
          // Štítky kampaně jako výchozí, ale jen ty, které už knihovna zná
          defaultTags={importTags ?? (settings?.tags ?? []).filter(tag => known.some(t => sameText(t, tag)))}
          onClose={(saved, tags) => { setOpen(null); setError(null); if (saved) setImportTags(tags); setInfo(saved ? `Uloženo: ${plural(saved, 'tabulka', 'tabulky', 'tabulek')}.` : null) }}
        />
      )}
    </div>
  )
}
