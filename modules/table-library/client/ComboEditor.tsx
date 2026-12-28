import { useState } from 'react'
import { inputClass } from '@solo-rpg/module-sdk/ui'
import { COMBO_TABLES_MAX, NAME_MAX, allTags, dieSize, type Combo, type WithId } from '../shared/index.js'
import { buttonClass, message, primaryButtonClass } from './format.js'
import { useLibrary } from './libraryContext.js'
import { Dialog, ErrorBox, Field, TagsField } from './ui.js'

/** Položka s vlastním klíčem – táž tabulka může být v kombinaci víckrát */
interface Slot {
  key: string
  tableId: string
}

const slot = (tableId: string): Slot => ({ key: crypto.randomUUID(), tableId })

/** Úprava kombinace, nebo nová (`combo` null): název, štítky a tabulky v pořadí hodů */
export function ComboEditor({ combo, onClose }: { combo: WithId<Combo> | null; onClose(): void }) {
  const library = useLibrary()
  const [name, setName] = useState(combo?.name ?? '')
  const [tags, setTags] = useState<string[]>(combo?.tags ?? [])
  const [slots, setSlots] = useState<Slot[]>(() => (combo?.tableIds ?? []).map(slot))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const next: Combo = { name: name.trim(), tags, tableIds: slots.map(s => s.tableId) }
  const original: Combo = combo ? { name: combo.name, tags: combo.tags, tableIds: combo.tableIds } : { name: '', tags: [], tableIds: [] }
  const dirty = JSON.stringify(next) !== JSON.stringify(original)

  const move = (index: number, by: -1 | 1) =>
    setSlots(prev => {
      const copy = [...prev]
      ;[copy[index], copy[index + by]] = [copy[index + by], copy[index]]
      return copy
    })

  const close = () => {
    if (!dirty || window.confirm('Zahodit neuložené změny kombinace?')) onClose()
  }
  const save = async () => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await library.saveCombo(combo?.id ?? null, next)
      onClose()
    } catch (err) {
      setError(message(err, 'Kombinaci se nepodařilo uložit.'))
      setBusy(false)
    }
  }

  return (
    <Dialog
      title={combo ? '🎲 Upravit kombinaci' : '🎲 Nová kombinace'}
      onClose={close}
      footer={
        <>
          <button type="button" onClick={close} className={buttonClass}>Zrušit</button>
          <button type="button" onClick={() => void save()} disabled={busy || !next.name || !slots.length || !dirty} className={primaryButtonClass}>Uložit</button>
        </>
      }
    >
      {error && <ErrorBox>{error}</ErrorBox>}
      <Field label="Název"><input value={name} onChange={e => setName(e.target.value)} maxLength={NAME_MAX} className={inputClass} /></Field>
      <TagsField value={tags} known={allTags([...library.tables, ...library.combos])} onChange={setTags} />
      <div className="flex flex-col gap-1">
        <span className="font-semibold">Tabulky v pořadí hodů</span>
        <ol className="flex flex-col gap-1">
          {slots.map((item, i) => {
            const table = library.tables.find(t => t.id === item.tableId)
            const label = table?.name ?? 'smazaná tabulka'
            return (
              <li key={item.key} className="flex items-center gap-1.5 px-2 py-1 rounded-lg border border-[var(--accent)]/25 bg-black/30">
                <span className="w-6 text-right text-xs opacity-60 tabular-nums">{i + 1}.</span>
                <span className={`flex-1 min-w-0 truncate ${table ? '' : 'text-amber-300'}`}>{table ? label : `⚠️ ${label}`}</span>
                {table && <span className="text-xs opacity-60 tabular-nums">k{dieSize(table.rows)}</span>}
                <button type="button" onClick={() => move(i, -1)} disabled={i === 0} className={buttonClass} aria-label={`Posunout nahoru: ${label}`}>↑</button>
                <button type="button" onClick={() => move(i, 1)} disabled={i === slots.length - 1} className={buttonClass} aria-label={`Posunout dolů: ${label}`}>↓</button>
                <button type="button" onClick={() => setSlots(prev => prev.filter(s => s.key !== item.key))} className={buttonClass} aria-label={`Odebrat z kombinace: ${label}`}>✕</button>
              </li>
            )
          })}
        </ol>
        {!slots.length && <p className="text-xs opacity-60">Zatím žádná. Přidej aspoň jednu.</p>}
        <select
          value=""
          onChange={e => { if (e.target.value) setSlots(prev => [...prev, slot(e.target.value)]) }}
          disabled={slots.length >= COMBO_TABLES_MAX}
          aria-label="Přidat tabulku do kombinace"
          className={inputClass}
        >
          <option value="">+ Přidat tabulku…</option>
          {library.tables.map(table => <option key={table.id} value={table.id}>{table.name} (k{dieSize(table.rows)})</option>)}
        </select>
      </div>
    </Dialog>
  )
}
