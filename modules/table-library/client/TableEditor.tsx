import { useEffect, useRef, useState } from 'react'
import { inputClass } from '@solo-rpg/module-sdk/ui'
import { NAME_MAX, ROWS_MAX, ROW_TEXT_MAX, SPAN_MAX, allTags, dieSize, rangeLabel, rowRanges, type LibraryTable, type WithId } from '../shared/index.js'
import { useLibrary } from './libraryContext.js'
import { buttonClass, message, primaryButtonClass, smallInputClass } from './format.js'
import { Dialog, ErrorBox, Field, TagsField } from './ui.js'

interface DraftRow {
  key: string
  text: string
  span: number
}

const draftRow = (text = '', span = 1): DraftRow => ({ key: crypto.randomUUID(), text, span })
const clean = (rows: readonly DraftRow[]) => rows.filter(row => row.text.trim()).map(({ text, span }) => ({ text: text.trim(), span }))

/** Úprava tabulky, nebo nová (`table` null) */
export function TableEditor({ table, onClose }: { table: WithId<LibraryTable> | null; onClose(): void }) {
  const library = useLibrary()
  const [name, setName] = useState(table?.name ?? '')
  const [note, setNote] = useState(table?.note ?? '')
  const [tags, setTags] = useState<string[]>(table?.tags ?? [])
  const [rows, setRows] = useState<DraftRow[]>(() => (table ? table.rows.map(row => draftRow(row.text, row.span)) : [draftRow()]))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** Řádek, na který má po přidání skočit kurzor */
  const focusKey = useRef<string | null>(null)
  const inputs = useRef(new Map<string, HTMLInputElement>())

  useEffect(() => {
    if (focusKey.current === null) return
    inputs.current.get(focusKey.current)?.focus()
    focusKey.current = null
  }, [rows])

  const next: LibraryTable = { name: name.trim(), note, tags, rows: clean(rows) }
  const original: LibraryTable = table ? { name: table.name, note: table.note, tags: table.tags, rows: table.rows.map(({ text, span }) => ({ text, span })) } : { name: '', note: '', tags: [], rows: [] }
  const dirty = JSON.stringify(next) !== JSON.stringify(original)
  const ranges = rowRanges(rows)

  const change = (key: string, value: Partial<DraftRow>) => setRows(prev => prev.map(row => (row.key === key ? { ...row, ...value } : row)))
  const insertAfter = (index: number) => {
    if (rows.length >= ROWS_MAX) return
    const row = draftRow()
    focusKey.current = row.key
    setRows(prev => [...prev.slice(0, index + 1), row, ...prev.slice(index + 1)])
  }
  const move = (index: number, by: -1 | 1) =>
    setRows(prev => {
      const copy = [...prev]
      ;[copy[index], copy[index + by]] = [copy[index + by], copy[index]]
      return copy
    })

  const close = () => {
    if (!dirty || window.confirm('Zahodit neuložené změny tabulky?')) onClose()
  }
  const save = async () => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await library.saveTable(table?.id ?? null, next)
      onClose()
    } catch (err) {
      setError(message(err, 'Tabulku se nepodařilo uložit.'))
      setBusy(false)
    }
  }

  return (
    <Dialog
      title={table ? '📚 Upravit tabulku' : '📚 Nová tabulka'}
      onClose={close}
      footer={
        <>
          <span className="mr-auto text-xs opacity-60">k{dieSize(next.rows)}</span>
          <button type="button" onClick={close} className={buttonClass}>Zrušit</button>
          <button type="button" onClick={() => void save()} disabled={busy || !next.name || !next.rows.length || !dirty} className={primaryButtonClass}>Uložit</button>
        </>
      }
    >
      {error && <ErrorBox>{error}</ErrorBox>}
      <Field label="Název"><input value={name} onChange={e => setName(e.target.value)} maxLength={NAME_MAX} className={inputClass} /></Field>
      <TagsField value={tags} known={allTags(library.tables)} onChange={setTags} />
      <Field label="Poznámka"><input value={note} onChange={e => setNote(e.target.value)} maxLength={2000} className={inputClass} /></Field>
      <div className="flex flex-col gap-1">
        <span className="font-semibold">Řádky</span>
        <span className="text-xs opacity-60">Čísla se počítají sama. Enter přidá další řádek. „×“ = kolik čísel na kostce řádek zabírá, tedy jak často padá.</span>
        {rows.map((row, i) => (
          <div key={row.key} className="flex items-center gap-1.5">
            <span className="w-14 text-right text-xs opacity-60 tabular-nums">{rangeLabel(ranges[i])}</span>
            <input
              ref={el => { if (el) inputs.current.set(row.key, el); else inputs.current.delete(row.key) }}
              value={row.text}
              onChange={e => change(row.key, { text: e.target.value })}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); insertAfter(i) } }}
              maxLength={ROW_TEXT_MAX}
              aria-label={`Řádek ${rangeLabel(ranges[i])}`}
              className={`${smallInputClass} flex-1 min-w-0`}
            />
            <label className="flex items-center gap-1 text-xs opacity-80">
              ×
              <input
                type="number"
                min={1}
                max={SPAN_MAX}
                value={row.span}
                onChange={e => change(row.key, { span: Math.min(SPAN_MAX, Math.max(1, Math.floor(Number(e.target.value)) || 1)) })}
                aria-label={`Počet čísel řádku ${rangeLabel(ranges[i])}`}
                className={`${smallInputClass} w-14 text-right`}
              />
            </label>
            <button type="button" onClick={() => move(i, -1)} disabled={i === 0} className={buttonClass} aria-label="Posunout nahoru">↑</button>
            <button type="button" onClick={() => move(i, 1)} disabled={i === rows.length - 1} className={buttonClass} aria-label="Posunout dolů">↓</button>
            <button type="button" onClick={() => setRows(prev => prev.filter(r => r.key !== row.key))} className={buttonClass} aria-label="Smazat řádek">✕</button>
          </div>
        ))}
        <div><button type="button" onClick={() => insertAfter(rows.length - 1)} disabled={rows.length >= ROWS_MAX} className={buttonClass}>+ Řádek</button></div>
      </div>
    </Dialog>
  )
}
