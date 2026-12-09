import { useMemo, useState } from 'react'
import type { StoryLocation } from '@solo-rpg/shared'
import { inputClass } from '../utils/forms'

/** Místo s dopočítanými zobrazovacími údaji */
export interface DisplayLocation extends StoryLocation {
  imageUrl: string | null
  /** Řetězec rodičů od kořene po místo samotné (breadcrumb) */
  path: StoryLocation[]
  childCount: number
}

interface LocationsPanelProps {
  locations: DisplayLocation[]
  onCreate: () => void
  onEdit: (location: StoryLocation) => void
}

function LocationRow({ location, indent, onEdit }: {
  location: DisplayLocation
  /** Odsazení podle hloubky v hierarchii (0 = bez odsazení) */
  indent: number
  onEdit: () => void
}) {
  const parents = location.path.slice(0, -1)
  const stateLine = location.state.trim().split('\n').find(l => l.trim())?.trim() ?? ''
  return (
    <li
      className="rounded-lg border border-[var(--accent)]/30 bg-black/40 p-2.5 flex gap-2.5"
      style={indent > 0 ? { marginLeft: `${Math.min(indent, 4) * 14}px` } : undefined}
    >
      <button type="button" onClick={onEdit} title="Otevřít detail" className="w-11 h-11 rounded-lg overflow-hidden bg-gray-800 flex-shrink-0 flex items-center justify-center text-xl border border-[var(--accent)]/30 hover:border-[var(--accent)]">
        {location.imageUrl ? <img src={location.imageUrl} alt="" className="w-full h-full object-cover" /> : '📍'}
      </button>
      <div className="flex-1 min-w-0 flex flex-col gap-1">
        <button type="button" onClick={onEdit} className="text-left font-semibold text-[var(--text)] hover:text-[var(--accent)] transition-colors leading-5 truncate" title={location.title}>
          {location.title}
        </button>
        {(stateLine || (parents.length > 0 && indent === 0) || location.childCount > 0) && (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-left text-[var(--text)] opacity-80">
            {parents.length > 0 && indent === 0 && (
              <span className="truncate" title={parents.map(p => p.title).join(' → ')}>⤴ {parents[parents.length - 1].title}</span>
            )}
            {location.childCount > 0 && <span title="Podřízená místa">⤵ {location.childCount}</span>}
            {stateLine && <span className="truncate min-w-0 flex-1" title={location.state.trim()}>{stateLine}</span>}
          </div>
        )}
      </div>
    </li>
  )
}

/** Obsah záložky „Místa“ v postranním panelu – bez hledání jako strom (odsazení podle hloubky), s hledáním plochý seznam */
export default function LocationsPanel({ locations, onCreate, onEdit }: LocationsPanelProps) {
  const [query, setQuery] = useState('')

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return locations
      .filter(l => !q || l.title.toLowerCase().includes(q))
      // Podle cesty v hierarchii → rodiče těsně nad svými dětmi
      .sort((a, b) => a.path.map(p => p.title).join('\u0000').localeCompare(b.path.map(p => p.title).join('\u0000'), 'cs'))
  }, [locations, query])

  return (
    <>
      <div className="px-4 py-3 flex gap-2 border-b border-[var(--accent)]/20">
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Hledat podle názvu…" className={`${inputClass} py-1.5 text-sm flex-1`} />
        <button type="button" onClick={onCreate} className="px-3 py-1 rounded-lg bg-[var(--accent)] text-white text-sm font-semibold hover:opacity-80 transition-opacity whitespace-nowrap">
          + Nové
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-3 flex flex-col gap-3">
        {locations.length === 0 ? (
          <p className="text-sm opacity-70 text-center py-6">
            Zatím žádná místa. Zapiš si místa, kde se kampaň odehrává – od kontinentu po jednotlivé budovy.
          </p>
        ) : visible.length === 0 ? (
          <p className="text-sm opacity-70 text-center py-6">Hledání neodpovídá žádné místo.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {visible.map(l => (
              <LocationRow key={l.id} location={l} indent={query ? 0 : l.path.length - 1} onEdit={() => onEdit(l)} />
            ))}
          </ul>
        )}
      </div>
    </>
  )
}
