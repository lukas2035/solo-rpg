import { useEffect, useMemo, useRef, useState } from 'react'
import type { SceneMeta, StoryLocation } from '@solo-rpg/shared'
import { locationPath } from '@solo-rpg/shared'
import ImageDropField from './ImageDropField'
import { inputClass, selectAll } from '../utils/forms'

/** Hodnoty formuláře; `image` = undefined → beze změny, null → odstranit, string → nový (data:/http URL) */
export interface LocationFormValues {
  title: string
  parentLocation: string | null
  state: string
  image: string | null | undefined
}

interface LocationModalProps {
  /** Upravované místo; null = vytvoření nového */
  location: StoryLocation | null
  /** Aktuální obrázek jako URL použitelná v <img> */
  image: string | null
  /** Předvyplněný rodič pro nové místo (tlačítko „Podřízené místo“ v detailu rodiče) */
  defaultParent?: string | null
  /** Ostatní místa hry (bez upravovaného) – nabídka rodiče a výpočet breadcrumb */
  otherLocations: StoryLocation[]
  /** Dopočítané: podřízená místa a scény, které se na místě odehrávají (vazba se edituje u nich) */
  childLocations: StoryLocation[]
  relatedScenes: SceneMeta[]
  onSubmit: (values: LocationFormValues) => Promise<void>
  onDelete?: () => Promise<void>
  /** Vytvořit nové místo s tímto jako rodičem (zavře tento dialog) */
  onCreateChild?: () => void
  onOpenLocation?: (location: StoryLocation) => void
  onOpenScene?: (scene: SceneMeta) => void
  onClose: () => void
}

/** Seznam dopočítaných vazeb s možností otevřít položku */
function RelatedList<T extends { id: string; title: string }>({ heading, icon, items, onOpen }: {
  heading: React.ReactNode
  icon: string
  items: T[]
  onOpen?: (item: T) => void
}) {
  if (items.length === 0) return null
  return (
    <div className="flex flex-col gap-1 text-left text-sm text-[var(--text)]">
      <span className="text-xs uppercase tracking-wide opacity-70">{heading}</span>
      <ul className="flex flex-wrap gap-1.5">
        {items.map(item => (
          <li key={item.id}>
            <button
              type="button"
              onClick={onOpen ? () => onOpen(item) : undefined}
              disabled={!onOpen}
              className="px-2 py-1 rounded-md border border-[var(--accent)]/40 bg-black/40 text-xs hover:border-[var(--accent)] disabled:hover:border-[var(--accent)]/40 transition-colors"
            >
              {icon} {item.title}
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Dialog pro vytvoření a úpravu místa (detail = editace, jako u ostatních entit) */
export default function LocationModal({
  location, image, defaultParent = null, otherLocations, childLocations, relatedScenes,
  onSubmit, onDelete, onCreateChild, onOpenLocation, onOpenScene, onClose,
}: LocationModalProps) {
  const isEdit = location !== null
  const [title, setTitle] = useState(location?.title ?? '')
  const [parentLocation, setParentLocation] = useState<string | null>(location ? location.parentLocation : defaultParent)
  const [state, setState] = useState(location?.state ?? '')
  const [editImage, setEditImage] = useState<string | null>(image)
  const [imageChanged, setImageChanged] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const titleRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  /** Místa, která nelze zvolit jako rodiče: potomci upravovaného místa (vznikl by cyklus) */
  const descendantTitles = useMemo(() => {
    if (!location) return new Set<string>()
    const result = new Set<string>()
    let frontier = [location.title]
    while (frontier.length > 0) {
      const next = otherLocations.filter(l => l.parentLocation && frontier.includes(l.parentLocation) && !result.has(l.title))
      next.forEach(l => result.add(l.title))
      frontier = next.map(l => l.title)
    }
    return result
  }, [location, otherLocations])
  const parentCandidates = useMemo(
    () => otherLocations.filter(l => !descendantTitles.has(l.title)).sort((a, b) => a.title.localeCompare(b.title, 'cs')),
    [otherLocations, descendantTitles]
  )
  const parentObj = otherLocations.find(l => l.title === parentLocation) ?? null
  /** Breadcrumb od kořene k zvolenému rodiči */
  const breadcrumb = useMemo(() => (parentObj ? locationPath(parentObj, otherLocations) : []), [parentObj, otherLocations])

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault()
    if (saving) return
    const trimmed = title.trim()
    if (!trimmed) {
      setError('Vyplň název místa.')
      titleRef.current?.focus()
      return
    }
    setSaving(true)
    setError(null)
    try {
      await onSubmit({
        title: trimmed,
        parentLocation: parentCandidates.some(l => l.title === parentLocation) ? parentLocation : null,
        state,
        image: imageChanged ? editImage : undefined,
      })
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Uložení místa selhalo.')
      titleRef.current?.focus()
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async () => {
    if (!onDelete || !location) return
    if (!window.confirm(`Opravdu smazat místo „${location.title}“? Podřízená místa zůstanou, jen ztratí rodiče.`)) return
    setSaving(true)
    try {
      await onDelete()
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Smazání místa selhalo.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4" onClick={onClose}>
      <form
        onSubmit={handleSubmit}
        className="bg-[#111] border-2 border-[var(--accent)]/60 rounded-xl p-6 w-[760px] max-w-full max-h-full overflow-y-auto flex flex-col gap-4"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="text-xl font-bold text-[var(--accent)]">{isEdit ? 'Upravit místo' : 'Nové místo'}</h2>

        {/* Breadcrumb hierarchie – od kořene po rodiče, pak toto místo */}
        {(breadcrumb.length > 0 || isEdit) && (
          <div className="flex flex-wrap items-center gap-1 text-xs text-[var(--text)] opacity-80 -mt-2">
            {breadcrumb.map(l => (
              <span key={l.id} className="flex items-center gap-1">
                <button type="button" onClick={onOpenLocation ? () => onOpenLocation(l) : undefined} disabled={!onOpenLocation} className="hover:text-[var(--accent)] hover:underline disabled:no-underline">
                  {l.title}
                </button>
                <span className="opacity-50">→</span>
              </span>
            ))}
            <span className="font-semibold text-[var(--accent)]">📍 {title.trim() || '…'}</span>
          </div>
        )}

        <div className="flex gap-4 flex-col sm:flex-row">
          <div className="flex-1 flex flex-col gap-4">
            <label className="flex flex-col gap-1 text-left text-sm text-[var(--text)]">
              Název
              <input
                ref={titleRef}
                type="text"
                autoFocus
                value={title}
                onFocus={selectAll}
                onChange={(e) => setTitle(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void handleSubmit() } }}
                placeholder="např. Staré město, Phoenix klub, Severní ostrovy"
                className={inputClass}
              />
            </label>

            <label className="flex flex-col gap-1 text-left text-sm text-[var(--text)]">
              Leží v <span className="opacity-60">(nadřazené místo; prázdné = nejvyšší úroveň)</span>
              <div className="flex items-center gap-2">
                <select value={parentLocation ?? ''} onChange={(e) => setParentLocation(e.target.value || null)} className={inputClass}>
                  <option value="">— žádné —</option>
                  {parentCandidates.map(l => <option key={l.id} value={l.title}>{l.title}</option>)}
                </select>
                {parentObj && onOpenLocation && (
                  <button type="button" onClick={() => onOpenLocation(parentObj)} title="Otevřít nadřazené místo" className="w-9 h-9 rounded-md border border-[var(--accent)]/40 hover:border-[var(--accent)] flex-shrink-0">↗</button>
                )}
              </div>
            </label>
          </div>

          <ImageDropField label="Obrázek" value={editImage} onChange={(next) => { setEditImage(next); setImageChanged(true) }} className="sm:w-48" />
        </div>

        <label className="flex flex-col gap-1 text-left text-sm text-[var(--text)]">
          Stav <span className="opacity-60">(markdown – jak místo vypadá a co se tam teď děje; čte ho AI)</span>
          <textarea
            rows={7}
            value={state}
            onFocus={selectAll}
            onChange={(e) => setState(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && e.ctrlKey) { e.preventDefault(); void handleSubmit() } }}
            placeholder="Přístavní čtvrť plná skladišť a levných hospod. Od požáru ve skladu hlídkuje v ulicích městská stráž…"
            className={`${inputClass} font-mono text-sm resize-y whitespace-pre-wrap`}
          />
        </label>

        {/* Dopočítané vazby – editují se u druhé strany */}
        {isEdit && (childLocations.length + relatedScenes.length > 0 || onCreateChild) && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="flex flex-col gap-2">
              <RelatedList heading="Podřízená místa" icon="📍" items={childLocations} onOpen={onOpenLocation} />
              {onCreateChild && (
                <button type="button" onClick={onCreateChild} className="self-start px-2 py-1 rounded-md border border-dashed border-[var(--accent)]/70 text-xs text-[var(--accent)] hover:border-solid hover:bg-black/40 transition-all">
                  ＋ Podřízené místo
                </button>
              )}
            </div>
            <RelatedList heading={<>Scény <span className="normal-case">(vazba se upravuje u scény)</span></>} icon="🎬" items={relatedScenes} onOpen={onOpenScene} />
          </div>
        )}

        {error && (
          <div className="px-3 py-2 rounded-lg bg-red-900/70 border border-red-500 text-sm text-red-100">{error}</div>
        )}

        <div className="flex gap-3 items-center">
          {isEdit && onDelete && (
            <button
              type="button"
              onClick={handleDelete}
              disabled={saving}
              className="px-4 py-2 rounded-lg border border-red-500/60 text-red-300 hover:border-red-400 hover:text-red-200 transition-colors disabled:opacity-50"
            >
              Smazat
            </button>
          )}
          <div className="ml-auto flex gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-[var(--accent)]/40 text-[var(--text)] hover:border-[var(--accent)] transition-colors"
            >
              Zrušit
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-[var(--accent)] text-white font-semibold hover:opacity-80 transition-opacity disabled:opacity-50"
            >
              {saving ? 'Ukládám…' : isEdit ? 'Uložit' : 'Vytvořit'}
            </button>
          </div>
        </div>
      </form>
    </div>
  )
}
