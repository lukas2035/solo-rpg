import { useState } from 'react'
import CharacterModal, { type CharacterFormValues } from './CharacterModal'
import CharacterPickerModal from './CharacterPickerModal'
import NestedDialog from './NestedDialog'
import { byRecentlyAdded, type CharacterOption } from '../utils/characterOptions'

interface CharacterPickerProps {
  /** Hra – pro knihovnu obrázků při výběru portrétu nové postavy */
  game: string
  /** Popisek nad výběrem (např. „Postavy ve scéně“) */
  label: React.ReactNode
  /** Všechny postavy hry v pořadí kampaně */
  allCharacters: CharacterOption[]
  /** Celá jména vybraných postav */
  selected: string[]
  onChange: (names: string[]) => void
  /** Vytvoří novou postavu hry; ta se rovnou přidá do výběru */
  onCreateCharacter?: (values: CharacterFormValues) => Promise<CharacterOption>
  /**
   * Celá jména vybraných postav, které hraje AI (podmnožina `selected`); s `onAiChange` má každá vybraná postava
   * přepínač 🤖. Bez nich se přepínač neukazuje.
   */
  aiSelected?: string[]
  onAiChange?: (names: string[]) => void
  /** Celá jména postav, které jsou ve scéně jen na dálku; s `onRemoteChange` má každá vybraná postava přepínač 📞 */
  remoteSelected?: string[]
  onRemoteChange?: (names: string[]) => void
  /** Předvolba kampaně `remoteCharacters`: vypnutá = 📞 jen u postav, které ho už mají (aby šel zrušit) */
  offerRemote?: boolean
  /** Kolik postav nabídnout: vybrané se zobrazí vždy všechny, zbytek do tohoto počtu doplní naposledy použité */
  suggestionLimit?: number
  /** Celá jména postav dějové linky scény (a nadřazených) – nabídnou se před ostatními */
  priorityNames?: string[]
}

/**
 * Stručný výběr postav: zobrazí všechny vybrané postavy a do `suggestionLimit` doplní tipy – postavy naposledy přidané
 * do scény. Ostatní postavy hry se vybírají v dialogu (hledání, řazení), nová postava vzniká tlačítkem vpravo.
 */
export default function CharacterPicker({ game, label, allCharacters, selected, onChange, onCreateCharacter, aiSelected, onAiChange, remoteSelected = [], onRemoteChange, offerRemote = true, suggestionLimit = 6, priorityNames = [] }: CharacterPickerProps) {
  const [dialogOpen, setDialogOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  // Přepínač 📞 nesmí zmizet pod rukou: postavě, která ho měla při otevření, zůstane i po zrušení
  const [initialRemote] = useState(remoteSelected)
  // Jména už jednou zobrazená zůstávají na svém místě i po odškrtnutí (dlaždice neskáčou a nemizí pod rukou)
  const [seen, setSeen] = useState<string[]>([])

  const exists = (name: string) => allCharacters.some(c => c.name === name)
  const names = [...seen.filter(exists)]
  for (const name of selected) if (exists(name) && !names.includes(name)) names.push(name)
  // Tipy: nejdřív postavy dějové linky scény, pak naposledy použité
  for (const name of priorityNames) {
    if (names.length >= suggestionLimit) break
    if (exists(name) && !names.includes(name)) names.push(name)
  }
  for (const c of byRecentlyAdded(allCharacters)) {
    if (names.length >= suggestionLimit) break
    if (!names.includes(c.name)) names.push(c.name)
  }
  // Úprava stavu při renderu (místo efektu): zapamatovat si nově zobrazená jména
  if (seen.join('\n') !== names.join('\n')) setSeen(names)

  const shown = names.map(name => allCharacters.find(c => c.name === name)).filter((c): c is CharacterOption => !!c)
  const selectedCount = selected.filter(exists).length
  const hiddenCount = allCharacters.length - shown.length

  /** Nově vybrané postavy, které nejsou postavou hráče, rovnou hraje AI (🤖 jde vypnout ručně) */
  const change = (next: string[], extra: readonly CharacterOption[] = []) => {
    onChange(next)
    if (!aiSelected || !onAiChange) return
    const options = [...allCharacters, ...extra]
    // Postava právě založená v dialogu výběru ještě nemusí být v `allCharacters` – bez příznaku hráče ji hraje AI
    const added = next.filter(name => !selected.includes(name) && !aiSelected.includes(name) && !options.some(c => c.name === name && c.player))
    if (added.length) onAiChange([...aiSelected, ...added])
  }
  const toggle = (name: string) => change(selected.includes(name) ? selected.filter(n => n !== name) : [...selected, name])
  const toggleAi = (name: string) => {
    if (!aiSelected || !onAiChange) return
    onAiChange(aiSelected.includes(name) ? aiSelected.filter(n => n !== name) : [...aiSelected, name])
  }

  const toggleRemote = (name: string) => onRemoteChange?.(remoteSelected.includes(name) ? remoteSelected.filter(n => n !== name) : [...remoteSelected, name])

  const handleCreate = async (values: CharacterFormValues) => {
    if (!onCreateCharacter) return
    const created = await onCreateCharacter(values)
    if (!selected.includes(created.name)) change([...selected, created.name], [created])
  }

  const buttonClass = 'px-2 py-1 rounded-md border border-dashed border-[var(--accent)]/70 text-xs text-[var(--accent)] hover:border-solid hover:bg-black/40 transition-all whitespace-nowrap'

  return (
    <fieldset className="flex flex-col gap-2 text-left text-sm text-[var(--text)]">
      <legend className="mb-1 flex items-center gap-2 w-full">
        <span>
          {label} <span className="opacity-60">({selectedCount} z {allCharacters.length})</span>
        </span>
        <button
          type="button"
          onClick={() => setDialogOpen(true)}
          title="Otevřít výběr ze všech postav hry – hledání podle jména a řazení"
          className={`ml-auto ${buttonClass}`}
        >
          🔍 Vybrat postavy…
        </button>
        {onCreateCharacter && (
          <button type="button" onClick={() => setCreating(true)} title="Vytvořit novou postavu a přidat ji do výběru" className={buttonClass}>
            ＋ Nová postava
          </button>
        )}
      </legend>
      {allCharacters.length === 0 ? (
        <p className="opacity-60 text-xs">Hra zatím nemá žádné postavy{onCreateCharacter ? ' – vytvoř první tlačítkem „Nová postava“.' : '.'}</p>
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-48 overflow-y-auto pr-1">
            {shown.map(c => {
              const checked = selected.includes(c.name)
              const ai = checked && (aiSelected?.includes(c.name) ?? false)
              const remote = checked && remoteSelected.includes(c.name)
              return (
                <label
                  key={c.name}
                  title={checked ? `Odebrat ${c.name}` : `Přidat ${c.name}`}
                  className={`flex items-center gap-2 px-2 py-1.5 rounded-lg border cursor-pointer select-none transition-colors ${
                    checked ? 'border-[var(--accent)] bg-[var(--accent)]/15' : 'border-[var(--accent)]/30 opacity-70 hover:opacity-100'
                  }`}
                >
                  <input type="checkbox" checked={checked} onChange={() => toggle(c.name)} className="accent-[var(--accent)]" />
                  <span className="w-8 h-8 rounded overflow-hidden bg-gray-800 flex-shrink-0 flex items-center justify-center text-xs">
                    {c.image ? <img src={c.image} alt="" className="w-full h-full object-cover object-top" /> : c.nickname.slice(0, 1)}
                  </span>
                  <span className="flex flex-col min-w-0 flex-1">
                    <span className="font-semibold truncate">{c.nickname}</span>
                    {c.name !== c.nickname && <span className="text-xs opacity-60 truncate">{c.name}</span>}
                  </span>
                  {priorityNames.includes(c.name) && <span className="text-xs flex-shrink-0" title="Patří k dějové lince scény">📖</span>}
                  {checked && onRemoteChange && (offerRemote || remote || initialRemote.includes(c.name)) && (
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); toggleRemote(c.name) }}
                      title={remote ? `${c.nickname} je ve scéně jen na dálku (telefon, zpráva…) – kliknutím bude na místě` : `${c.nickname} je na místě scény – kliknutím bude jen na dálku (telefon, zpráva…)`}
                      aria-pressed={remote}
                      className={`flex-shrink-0 px-1 rounded text-sm transition-opacity ${remote ? 'opacity-100 bg-[var(--accent)]/30' : 'opacity-30 grayscale hover:opacity-70'}`}
                    >
                      📞
                    </button>
                  )}
                  {checked && onAiChange && (
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); toggleAi(c.name) }}
                      title={ai ? `${c.nickname} hraje AI – kliknutím ji budeš hrát ty` : `${c.nickname} hraješ ty – kliknutím ji předáš AI`}
                      aria-pressed={ai}
                      className={`flex-shrink-0 px-1 rounded text-sm transition-opacity ${ai ? 'opacity-100 bg-[var(--accent)]/30' : 'opacity-30 grayscale hover:opacity-70'}`}
                    >
                      🤖
                    </button>
                  )}
                </label>
              )
            })}
          </div>
          {hiddenCount > 0 && (
            <p className="text-xs opacity-60">
              Zobrazeny jsou vybrané a naposledy použité postavy – dalších {hiddenCount} najdeš přes „Vybrat postavy“.
            </p>
          )}
        </>
      )}

      {dialogOpen && (
        <CharacterPickerModal
          game={game}
          allCharacters={allCharacters}
          selected={selected}
          priorityNames={priorityNames}
          onConfirm={names => change(names)}
          onCreateCharacter={onCreateCharacter}
          onClose={() => setDialogOpen(false)}
        />
      )}
      {/* Esc si řeší dialog postavy sám (neuložené změny potvrzuje) */}
      {creating && (
        <NestedDialog active={false} onEscape={() => setCreating(false)}>
          <CharacterModal game={game} character={null} image={null} onSubmit={handleCreate} onClose={() => setCreating(false)} />
        </NestedDialog>
      )}
    </fieldset>
  )
}
