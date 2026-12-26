import type { BulkEntryDelete } from '../hooks/useBulkEntryDelete'

const buttonClass =
  'px-3 py-1.5 rounded-lg border border-[var(--accent)]/40 hover:border-[var(--accent)] transition-colors disabled:opacity-40 disabled:hover:border-[var(--accent)]/40 cursor-pointer disabled:cursor-default'

/** Panel hromadného mazání nad polem pro psaní: výběr textů hrané scény a jejich smazání */
export default function BulkDeletePanel({ bulk, onDelete }: { bulk: BulkEntryDelete; onDelete: (entryIds: string[]) => void }) {
  const count = bulk.selected.length
  const handleDelete = () => {
    const what = count === 1 ? '1 vybraný text' : count < 5 ? `${count} vybrané texty` : `${count} vybraných textů`
    if (window.confirm(`Opravdu chceš smazat ${what} i s případným namluvením? Vrátit to nejde.`)) onDelete(bulk.selected)
  }
  return (
    <div className="flex flex-col gap-2 px-4 py-3 rounded-lg border border-red-500/70 bg-black/85 text-sm">
      <div className="flex items-center gap-3 flex-wrap">
        <span className="font-bold text-red-300">🗑️ Hromadné mazání</span>
        <span className="opacity-80">Vybráno {count} z {bulk.total}</span>
        <button type="button" onClick={bulk.close} title="Zavřít hromadné mazání (nic se nesmaže)" className={`${buttonClass} ml-auto`}>
          ✕ Zavřít
        </button>
      </div>
      <div className="flex items-center gap-2 flex-wrap">
        <button type="button" onClick={bulk.selectAll} disabled={!bulk.total} className={buttonClass}>
          Vybrat vše
        </button>
        <button type="button" onClick={bulk.clearSelection} disabled={!count} className={buttonClass}>
          Zrušit výběr
        </button>
        <button
          type="button"
          onClick={() => bulk.setFromMode(!bulk.fromMode)}
          disabled={!bulk.total}
          title="Pak klikni na text – vybere se on a všechny texty pod ním"
          className={`${buttonClass} ${bulk.fromMode ? 'bg-[var(--accent)]/30 border-[var(--accent)]' : ''}`}
        >
          ⤵️ Od textu dál
        </button>
        <button
          type="button"
          onClick={handleDelete}
          disabled={!count}
          className="ml-auto px-4 py-1.5 rounded-lg bg-red-700 text-white font-semibold hover:bg-red-600 transition-colors disabled:opacity-40 disabled:hover:bg-red-700 cursor-pointer disabled:cursor-default"
        >
          🗑️ Smazat vybrané ({count})
        </button>
      </div>
      <div className="text-xs opacity-70">
        {bulk.fromMode
          ? 'Klikni na text, od kterého se má mazat – vybere se on a všechny texty pod ním.'
          : 'Klikem na text ve scéně ho vybereš nebo výběr zrušíš. Změny pozadí se nevybírají (smažeš je pravým tlačítkem).'}
      </div>
    </div>
  )
}
