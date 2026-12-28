import { useState } from 'react'
import { useLibrary } from './libraryContext.js'
import { ManageView } from './ManageView.js'
import { RollView } from './RollView.js'
import { buttonClass } from './format.js'

const VIEWS = [
  { id: 'roll', label: '🎲 Házet' },
  { id: 'manage', label: '📚 Správa' },
] as const

/** Panel 📚 Tabulky (docs/TASK_MODULE_TABLE_LIBRARY.md §6) */
export function TablesPanel() {
  const library = useLibrary()
  const [view, setView] = useState<(typeof VIEWS)[number]['id']>('roll')
  const empty = !library.tables.length && !library.combos.length

  if (library.loading && empty) return <p className="p-3 opacity-70">Načítám tabulky…</p>
  if (library.error) {
    return (
      <div className="p-3 flex flex-col gap-2 items-start">
        <p className="text-red-300">{library.error}</p>
        <button type="button" onClick={() => void library.reload()} className={buttonClass}>Zkusit znovu</button>
      </div>
    )
  }

  return (
    <div className="p-3 flex flex-col gap-3 text-left text-sm text-[var(--text)]">
      <div className="flex gap-1" role="tablist">
        {VIEWS.map(({ id, label }) => (
          <button key={id} type="button" role="tab" aria-selected={view === id} onClick={() => setView(id)}
            className={`px-3 py-1 rounded-md text-sm cursor-pointer ${view === id ? 'bg-[var(--accent)]/25 text-white font-semibold' : 'opacity-60 hover:opacity-100'}`}>
            {label}
          </button>
        ))}
      </div>
      {/* Házení zůstává připojené, aby se přepnutím do správy neztratily výsledky */}
      <div className={view === 'roll' ? '' : 'hidden'}><RollView onManage={() => setView('manage')} /></div>
      {view === 'manage' && <ManageView />}
    </div>
  )
}
