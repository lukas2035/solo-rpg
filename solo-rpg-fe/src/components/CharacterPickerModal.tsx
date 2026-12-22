import { useMemo, useRef, useState } from 'react'
import CharacterModal, { type CharacterFormValues } from './CharacterModal'
import NestedDialog from './NestedDialog'
import { inputClass, selectAll } from '../utils/forms'
import { byRecentlyAdded, type CharacterOption } from '../utils/characterOptions'

type SortKey = 'nickname' | 'firstName' | 'lastName' | 'recent' | 'campaign'

const SORT_LABELS: Record<SortKey, string> = {
  nickname: 'Hlavní jméno (nickname) A–Z',
  firstName: 'Jméno A–Z',
  lastName: 'Příjmení A–Z',
  recent: 'Naposledy přidané do scény',
  campaign: 'Pořadí v kampani',
}

/** Bez diakritiky a velikosti písmen – „cer“ najde „Černý“ */
const normalize = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

const compareText = (a: string, b: string) => a.localeCompare(b, 'cs', { sensitivity: 'base' })

interface CharacterPickerModalProps {
  /** Hra – pro knihovnu obrázků při výběru portrétu nové postavy */
  game: string
  title?: string
  /** Všechny postavy hry v pořadí kampaně */
  allCharacters: CharacterOption[]
  /** Celá jména aktuálně vybraných postav */
  selected: string[]
  /** Potvrzení výběru; při chybě vyhodí výjimku s hláškou pro uživatele */
  onConfirm: (names: string[]) => void | Promise<void>
  /** Vytvoří novou postavu hry; ta se rovnou zaškrtne */
  onCreateCharacter?: (values: CharacterFormValues) => Promise<CharacterOption>
  /** Celá jména postav dějové linky scény (a nadřazených) – ve výchozím stavu jsou v seznamu první */
  priorityNames?: string[]
  onClose: () => void
}

/** Dialog výběru postav: všechny postavy hry, hledání podle jména / příjmení / nicku, řazení a vytvoření nové postavy */
export default function CharacterPickerModal({ game, title = 'Vybrat postavy', allCharacters, selected, onConfirm, onCreateCharacter, priorityNames = [], onClose }: CharacterPickerModalProps) {
  const [draft, setDraft] = useState<string[]>(selected)
  const [query, setQuery] = useState('')
  const [sortKey, setSortKey] = useState<SortKey>('nickname')
  const [reversed, setReversed] = useState(false)
  /** Postavy dějové linky scény nahoře */
  const [storylineFirst, setStorylineFirst] = useState(true)
  const hasPriority = priorityNames.some(n => allCharacters.some(c => c.name === n))
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const searchRef = useRef<HTMLInputElement | null>(null)

  const visible = useMemo(() => {
    const needle = normalize(query.trim())
    const filtered = needle
      ? allCharacters.filter(c => [c.firstName, c.lastName, c.nickname, c.name].some(part => normalize(part).includes(needle)))
      : allCharacters
    let sorted: CharacterOption[]
    if (sortKey === 'campaign') sorted = [...filtered]
    else if (sortKey === 'recent') sorted = byRecentlyAdded(filtered)
    else {
      // Postavy bez příjmení na konec, shoda → podle nicku
      sorted = [...filtered].sort((a, b) =>
        (sortKey === 'lastName' ? Number(!a.lastName) - Number(!b.lastName) : 0) ||
        compareText(a[sortKey], b[sortKey]) ||
        compareText(a.nickname, b.nickname) ||
        compareText(a.name, b.name))
    }
    if (reversed) sorted.reverse()
    if (!storylineFirst || priorityNames.length === 0) return sorted
    return [...sorted.filter(c => priorityNames.includes(c.name)), ...sorted.filter(c => !priorityNames.includes(c.name))]
  }, [allCharacters, query, sortKey, reversed, storylineFirst, priorityNames])

  const toggle = (name: string) => setDraft(prev => (prev.includes(name) ? prev.filter(n => n !== name) : [...prev, name]))

  const draftCount = draft.filter(n => allCharacters.some(c => c.name === n)).length

  const handleConfirm = async () => {
    if (saving) return
    setSaving(true)
    setError(null)
    try {
      await onConfirm(draft.filter(n => allCharacters.some(c => c.name === n)))
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Uložení výběru postav selhalo.')
      setSaving(false)
    }
  }

  const handleCreate = async (values: CharacterFormValues) => {
    if (!onCreateCharacter) return
    const created = await onCreateCharacter(values)
    setDraft(prev => (prev.includes(created.name) ? prev : [...prev, created.name]))
    setQuery('')
  }

  const handleSearchKey = (e: React.KeyboardEvent) => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    if (e.ctrlKey) void handleConfirm()
    // Jediný výsledek hledání → Enter ho rovnou přepne
    else if (visible.length === 1) {
      toggle(visible[0].name)
      setQuery('')
    }
  }

  return (
    <NestedDialog active={!creating} onEscape={onClose}>
      <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4" onClick={onClose}>
        <div
          role="dialog"
          aria-label={title}
          className="bg-[#111] border-2 border-[var(--accent)]/60 rounded-xl p-6 w-[860px] max-w-full h-[85vh] max-h-full flex flex-col gap-3 text-left text-sm text-[var(--text)]"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center gap-3">
            <h2 className="text-xl font-bold text-[var(--accent)]">{title}</h2>
            <span className="opacity-60">vybráno {draftCount} z {allCharacters.length}</span>
            {onCreateCharacter && (
              <button
                type="button"
                onClick={() => setCreating(true)}
                title="Vytvořit novou postavu – rovnou se zaškrtne"
                className="ml-auto px-2 py-1 rounded-md border border-dashed border-[var(--accent)]/70 text-xs text-[var(--accent)] hover:border-solid hover:bg-black/40 transition-all"
              >
                ＋ Nová postava
              </button>
            )}
          </div>

          <div className="flex gap-2 flex-col sm:flex-row">
            <input
              ref={searchRef}
              type="search"
              autoFocus
              value={query}
              onFocus={selectAll}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={handleSearchKey}
              placeholder="Hledat podle jména, příjmení nebo nicku…"
              title="Enter přepne jediný nalezený výsledek, Ctrl+Enter potvrdí výběr"
              className={`${inputClass} flex-1`}
            />
            <div className="flex gap-2">
              <select
                value={sortKey}
                onChange={(e) => setSortKey(e.target.value as SortKey)}
                title="Řazení postav"
                className={`${inputClass} w-auto`}
              >
                {(Object.keys(SORT_LABELS) as SortKey[]).map(key => (
                  <option key={key} value={key}>{SORT_LABELS[key]}</option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => setReversed(r => !r)}
                title={reversed ? 'Pořadí je obrácené – klikni pro původní' : 'Obrátit pořadí'}
                className={`w-10 rounded-lg border text-[var(--accent)] hover:border-[var(--accent)] transition-colors ${reversed ? 'border-[var(--accent)] bg-[var(--accent)]/15' : 'border-[var(--accent)]/40'}`}
              >
                {reversed ? '↑' : '↓'}
              </button>
              {hasPriority && (
                <button
                  type="button"
                  onClick={() => setStorylineFirst(v => !v)}
                  aria-pressed={storylineFirst}
                  title={storylineFirst ? 'Postavy dějové linky scény jsou nahoře – klikni pro běžné řazení' : 'Dát postavy dějové linky scény nahoru'}
                  className={`px-2 rounded-lg border text-sm whitespace-nowrap transition-colors ${storylineFirst ? 'border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--accent)]' : 'border-[var(--accent)]/40 opacity-70'}`}
                >
                  📖 Linka nahoře
                </button>
              )}
            </div>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto pr-1">
            {allCharacters.length === 0 ? (
              <p className="opacity-60 text-xs">Hra zatím nemá žádné postavy{onCreateCharacter ? ' – vytvoř první tlačítkem „Nová postava“.' : '.'}</p>
            ) : visible.length === 0 ? (
              <p className="opacity-60 text-xs">Hledání „{query.trim()}“ neodpovídá žádná postava.</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                {visible.map(c => {
                  const checked = draft.includes(c.name)
                  return (
                    <label
                      key={c.name}
                      title={checked ? `Odebrat ${c.name} z výběru` : `Přidat ${c.name} do výběru`}
                      className={`flex items-center gap-3 px-2 py-2 rounded-lg border cursor-pointer select-none transition-colors ${
                        checked ? 'border-[var(--accent)] bg-[var(--accent)]/15' : 'border-[var(--accent)]/30 opacity-80 hover:opacity-100 hover:border-[var(--accent)]/70'
                      }`}
                    >
                      <input type="checkbox" checked={checked} onChange={() => toggle(c.name)} className="accent-[var(--accent)]" />
                      <span className="w-12 h-12 rounded-md overflow-hidden bg-gray-800 flex-shrink-0 flex items-center justify-center text-base">
                        {c.image ? <img src={c.image} alt="" loading="lazy" className="w-full h-full object-cover object-top" /> : c.nickname.slice(0, 1)}
                      </span>
                      <span className="flex flex-col min-w-0 flex-1">
                        <span className="font-semibold truncate">{c.nickname}</span>
                        {c.name !== c.nickname && <span className="text-xs opacity-60 truncate">{c.name}</span>}
                      </span>
                      {priorityNames.includes(c.name) && <span className="text-xs flex-shrink-0" title="Patří k dějové lince scény">📖</span>}
                    </label>
                  )
                })}
              </div>
            )}
          </div>

          {error && (
            <div className="px-3 py-2 rounded-lg bg-red-900/70 border border-red-500 text-sm text-red-100">{error}</div>
          )}

          <div className="flex gap-3 items-center">
            <span className="text-xs opacity-60">
              {query.trim() ? `Nalezeno ${visible.length} z ${allCharacters.length}` : `${allCharacters.length} postav`}
            </span>
            <div className="ml-auto flex gap-3">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-lg border border-[var(--accent)]/40 text-[var(--text)] hover:border-[var(--accent)] transition-colors"
              >
                Zrušit
              </button>
              <button
                type="button"
                onClick={() => void handleConfirm()}
                disabled={saving}
                className="px-4 py-2 rounded-lg bg-[var(--accent)] text-white font-semibold hover:opacity-80 transition-opacity disabled:opacity-50"
              >
                {saving ? 'Ukládám…' : `Potvrdit (${draftCount})`}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Esc si řeší dialog postavy sám (neuložené změny potvrzuje) */}
      {creating && (
        <NestedDialog active={false} onEscape={() => setCreating(false)}>
          <CharacterModal
            game={game}
            character={null}
            image={null}
            onSubmit={handleCreate}
            onClose={() => { setCreating(false); searchRef.current?.focus() }}
          />
        </NestedDialog>
      )}
    </NestedDialog>
  )
}
