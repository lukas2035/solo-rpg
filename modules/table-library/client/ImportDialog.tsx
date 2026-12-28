import { useMemo, useState } from 'react'
import { inputClass } from '@solo-rpg/module-sdk/ui'
import { NAME_MAX, ROWS_MAX, ROW_TEXT_MAX, allTags, dieSize, parseLibraryFile, parseTableText, rangeLabel, rowRanges, sameText } from '../shared/index.js'
import { useLibrary } from './libraryContext.js'
import { buttonClass, message, plural, primaryButtonClass } from './format.js'
import { Dialog, ErrorBox, Field, TagsField, Warnings } from './ui.js'

interface Source {
  /** null = vložený text */
  fileName: string | null
  text: string
}

const fileTitle = (fileName: string) => fileName.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim()
/** Notion přidává na konec jména souboru 32 znaků id */
const withoutNotionId = (name: string) => name.replace(/\s+[0-9a-f]{32}(_all)?$/i, '')

/** Import z textu nebo souborů; víc souborů se projde po jednom. Nic se neuloží bez potvrzení náhledu */
export function ImportDialog({ defaultTags, onClose }: {
  defaultTags: string[]
  /** `tags` = naposledy uložené štítky, ať se u další tabulky nemusí psát znovu */
  onClose(saved: number, tags: string[]): void
}) {
  const library = useLibrary()
  const [queue, setQueue] = useState<Source[]>([{ fileName: null, text: '' }])
  const [name, setName] = useState<string | null>(null)
  const [tags, setTags] = useState(defaultTags)
  const [firstRowIsName, setFirstRowIsName] = useState<boolean | undefined>(undefined)
  const [replace, setReplace] = useState(true)
  const [saved, setSaved] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const source = queue[0]
  const file = useMemo(() => parseLibraryFile(source.text), [source.text])
  const parsed = useMemo(
    () => parseTableText(source.text, { csv: /\.csv$/i.test(source.fileName ?? ''), firstRowIsName }),
    [source, firstRowIsName],
  )
  const tableName = name ?? (parsed.name ?? (source.fileName ? withoutNotionId(fileTitle(source.fileName)) : '')).slice(0, NAME_MAX)
  const existing = library.tables.find(t => sameText(t.name, tableName))
  const ranges = rowRanges(parsed.rows)
  const tooLong = parsed.rows.length > ROWS_MAX ? `Tabulka má ${parsed.rows.length} řádků, vejde se jich ${ROWS_MAX}.`
    : parsed.rows.some(row => row.text.length > ROW_TEXT_MAX) ? `Některý řádek je delší než ${ROW_TEXT_MAX} znaků.` : null

  const show = (sources: Source[]) => {
    setQueue(sources.length ? sources : [{ fileName: null, text: '' }])
    setName(null)
    setFirstRowIsName(undefined)
    setReplace(true)
  }
  const openFiles = async (files: FileList | null) => {
    if (!files?.length) return
    setError(null)
    try {
      show(await Promise.all([...files].map(async f => ({ fileName: f.name, text: await f.text() }))))
    } catch (err) {
      setError(message(err, 'Soubor se nepodařilo přečíst.'))
    }
  }
  const advance = (count: number) => {
    setSaved(saved + count)
    if (queue.length > 1) show(queue.slice(1))
    else onClose(saved + count, tags)
  }

  const save = async () => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      if (file) {
        for (const { id, ...table } of file.tables) await library.saveTable(id, table)
        for (const { id, ...combo } of file.combos) await library.saveCombo(id, combo)
        advance(file.tables.length)
      } else {
        const id = existing && replace ? existing.id : null
        await library.saveTable(id, { name: tableName.trim(), note: id ? existing!.note : '', tags, rows: parsed.rows })
        advance(1)
      }
    } catch (err) {
      setError(message(err, 'Tabulku se nepodařilo uložit.'))
    } finally {
      setBusy(false)
    }
  }

  const overwritten = file ? file.tables.filter(t => library.tables.some(own => own.id === t.id)).length + file.combos.filter(c => library.combos.some(own => own.id === c.id)).length : 0
  const ready = file ? file.tables.length + file.combos.length > 0 : parsed.rows.length > 0 && !!tableName.trim() && !tooLong

  return (
    <Dialog
      title={queue.length > 1 ? `📥 Import tabulek (zbývá ${queue.length})` : '📥 Import tabulky'}
      onClose={() => onClose(saved, tags)}
      footer={
        <>
          <button type="button" onClick={() => onClose(saved, tags)} className={buttonClass}>Zavřít</button>
          {queue.length > 1 && <button type="button" onClick={() => advance(0)} disabled={busy} className={buttonClass}>Přeskočit</button>}
          <button type="button" onClick={() => void save()} disabled={busy || !ready} className={primaryButtonClass}>{busy ? 'Ukládám…' : queue.length > 1 ? 'Uložit a další' : 'Uložit'}</button>
        </>
      }
    >
      {error && <ErrorBox>{error}</ErrorBox>}
      <Field
        label={source.fileName ? `Soubor ${source.fileName}` : 'Text tabulky'}
        hint="Jedna tabulka: jen varianty pod sebou (čísla se doplní), číslo a text, nebo tabulka z Notion."
      >
        <textarea
          value={source.text}
          onChange={e => { setQueue([{ ...source, text: e.target.value }, ...queue.slice(1)]); setFirstRowIsName(undefined) }}
          rows={6}
          autoFocus
          placeholder={'Místo\nVesnice\nHrad\nKlášter'}
          className={`${inputClass} resize-y shrink-0`}
        />
      </Field>
      <div>
        <label className={`${buttonClass} inline-block`}>
          📂 Vybrat soubory
          <input type="file" multiple accept=".txt,.md,.csv,.json" onChange={e => { void openFiles(e.target.files); e.target.value = '' }} className="sr-only" />
        </label>
        <span className="ml-2 text-xs opacity-60">.txt, .md, .csv nebo záloha knihovny .json</span>
      </div>

      {file && (
        <div className="flex flex-col gap-1">
          <p>Záloha knihovny: {plural(file.tables.length, 'tabulka', 'tabulky', 'tabulek')}, {plural(file.combos.length, 'kombinace', 'kombinace', 'kombinací')}.</p>
          {overwritten > 0 && <Warnings items={[`${plural(overwritten, 'položka', 'položky', 'položek')} v knihovně už je a přepíše se verzí ze zálohy.`]} />}
        </div>
      )}

      {!file && parsed.rows.length > 0 && (
        <>
          {parsed.firstRowIsName !== null && (
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={parsed.firstRowIsName} onChange={e => { setFirstRowIsName(e.target.checked); setName(null) }} />
              První řádek je název tabulky
            </label>
          )}
          <Field label="Název"><input value={tableName} onChange={e => setName(e.target.value)} maxLength={NAME_MAX} className={inputClass} /></Field>
          {existing && (
            <label className="flex items-center gap-2 cursor-pointer text-amber-200">
              <input type="checkbox" checked={replace} onChange={e => setReplace(e.target.checked)} />
              Tabulka „{existing.name}“ už existuje – nahradit ji (jinak se přidá druhá)
            </label>
          )}
          <TagsField value={tags} known={allTags(library.tables)} onChange={setTags} />
          <Warnings items={tooLong ? [tooLong, ...parsed.warnings] : parsed.warnings} />
          <div className="flex flex-col gap-1">
            <span className="font-semibold">Náhled – k{dieSize(parsed.rows)}</span>
            <ol className="max-h-56 overflow-y-auto shrink-0 rounded-lg border border-[var(--accent)]/30 bg-black/30 py-1">
              {parsed.rows.map((row, i) => (
                <li key={i} className="flex gap-2 px-2 py-0.5">
                  <span className="w-14 text-right opacity-60 tabular-nums">{rangeLabel(ranges[i])}</span>
                  <span className="flex-1 min-w-0">{row.text}</span>
                </li>
              ))}
            </ol>
          </div>
        </>
      )}
    </Dialog>
  )
}
