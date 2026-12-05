import { useEffect, useRef, useState } from 'react'
import type { Note, SceneMeta, SceneMode, StoryLocation } from '@solo-rpg/shared'
import type { ModuleForm } from '@solo-rpg/module-sdk/client'
import ModuleSlot from '../moduleHost/ModuleSlot'
import { DEFAULT_PROSE_BACKGROUND, isDefaultSceneTitle } from '@solo-rpg/shared'
import ProseBackgroundModal, { type ProseBackgroundDraft } from './ProseBackgroundModal'
import CharacterPicker from './CharacterPicker'
import type { CharacterOption } from '../utils/characterOptions'
import type { CharacterFormValues } from './CharacterModal'
import { inputClass, selectAll } from '../utils/forms'
import { LOCATION_TYPE_ICONS } from '../utils/locations'
import { assetUrl, useAssetVersion } from '../utils/api'

/** Hodnoty formuláře; `image` = undefined → obrázek beze změny, null → odstranit, string → nový (data:/http URL, nebo odkaz z knihovny `assets/…`) */
export interface SceneFormValues {
  title: string
  description: string
  /** Celkové zhodnocení / shrnutí děje scény (markdown) */
  summary: string
  image: string | null | undefined
  /** Celá jména postav přítomných ve scéně */
  characters: string[]
  /** Název lokace, kde se scéna odehrává */
  location: string | null
  /** Pozice scény v pořadí (1 = první); ostatní scény se přečíslují */
  order: number
  /** Názvy scén, jejichž shrnutí dostane AI vypravěč jako kontext (prázdné = všechny předchozí) */
  contextScenes: string[]
  /** Režim scény: hraná (repliky postav) nebo próza (textový editor); vzhled prózy (pozadí, písmo) se nastavuje v editoru */
  mode: SceneMode
  /** Scéna obsahuje obsah pro dospělé (explicitní erotiku) – v seznamu scén se značí 🔞 */
  adult: boolean
  /** Názvy poznámkových listů připnutých ke scéně (výchozí v poznámkách, přikládají se k exportu) */
  notes: string[]
}

/** Postava hry nabízená ve výběru postav scény */
export type SceneCharacterOption = CharacterOption

interface SceneModalProps {
  /** Hra – pro knihovnu obrázků kampaně (výběr pozadí) */
  game: string
  /** Knihovna obrázků změnila odkazy (nahrazení / smazání) – rodič znovu načte scény */
  onLibraryChanged?: () => void | Promise<void>
  /** Upravovaná scéna; null = vytvoření nové */
  scene: SceneMeta | null
  /** Všechny scény hry v pořadí – pro výběr pozice nové/přesouvané scény */
  scenes: SceneMeta[]
  /** Aktuální obrázek scény jako URL použitelná v <img> */
  image: string | null
  /** Výchozí režim nové scény (typicky režim poslední scény) */
  defaultMode?: SceneMode
  /** Výchozí příznak 🔞 pro novou scénu (předvolba kampaně) */
  defaultAdult?: boolean
  /** Navržený název pro novou scénu */
  defaultTitle?: string
  /** Předvybrané postavy pro novou scénu (typicky postavy poslední scény) */
  defaultCharacters?: string[]
  /** Předvybraná lokace pro novou scénu (typicky lokace poslední scény) */
  defaultLocation?: string | null
  /** Všechny postavy hry, ze kterých scéna vybírá */
  allCharacters: SceneCharacterOption[]
  /** Lokace hry (výběr „odehrává se v“) */
  allLocations?: StoryLocation[]
  /** Poznámkové listy hry (výběr připnutých) */
  allNotes?: Note[]
  /** Předvybrané připnuté listy pro novou scénu (typicky listy poslední scény) */
  defaultNotes?: string[]
  /** Hra nemá žádnou scénu – dialog nelze zavřít bez vytvoření */
  required?: boolean
  /** Uloží scénu; při chybě (např. duplicitní název) vyhodí výjimku s hláškou pro uživatele */
  onSubmit: (values: SceneFormValues) => Promise<void>
  /** Vytvoří novou postavu hry (z výběru postav); vrátí ji pro výběr */
  onCreateCharacter?: (values: CharacterFormValues) => Promise<SceneCharacterOption>
  /**
   * Nechá AI shrnout děj scény (jen u existující scény); shrnutí se vloží do pole. `title` (nový název místo výchozího
   * „Scéna N“) se předvyplní, pokud má pole názvu pořád výchozí hodnotu – uloží se až tlačítkem Uložit.
   */
  onSummarize?: () => Promise<{ summary: string; title: string | null }>
  /** Nechá AI vybrat předchozí scény relevantní pro tuto scénu (jen u existující scény); vrací názvy scén */
  onSuggestContextScenes?: () => Promise<string[]>
  onDelete?: () => Promise<void>
  onClose: () => void
  /** Formulář pro sekce modulů ve slotu `scene.form` (uloží se po uložení scény) */
  moduleForm: ModuleForm
}

/** Dialog pro vytvoření a úpravu scény (název, pozice, obrázek = pozadí scény, markdown popis, shrnutí děje, přítomné postavy) */
export default function SceneModal({ game, onLibraryChanged, scene, scenes, image, defaultMode = 'play', defaultAdult = false, defaultTitle = '', defaultCharacters = [], defaultLocation = null, allCharacters, allLocations = [], allNotes = [], defaultNotes = [], required = false, onSubmit, onCreateCharacter, onSummarize, onSuggestContextScenes, onDelete, onClose, moduleForm }: SceneModalProps) {
  const isEdit = scene !== null
  const sorted = [...scenes].sort((a, b) => a.order - b.order)
  // Pozice podle indexu v seřazeném seznamu (soubory ve vaultu mohou mít mezery v číslování)
  const currentPosition = scene ? Math.max(0, sorted.findIndex(s => s.id === scene.id)) + 1 : sorted.length + 1
  const positionCount = isEdit ? sorted.length : sorted.length + 1
  const [title, setTitle] = useState(scene?.title ?? defaultTitle)
  const [mode, setMode] = useState<SceneMode>(scene?.mode ?? defaultMode)
  const isProse = mode === 'prose'
  const [adult, setAdult] = useState(scene?.adult ?? defaultAdult)
  const [order, setOrder] = useState(currentPosition)
  const [description, setDescription] = useState(scene?.description ?? '')
  const [summary, setSummary] = useState(scene?.summary ?? '')
  const [summarizing, setSummarizing] = useState(false)
  const [contextScenes, setContextScenes] = useState<string[]>(scene?.contextScenes ?? [])
  const [suggestingContext, setSuggestingContext] = useState(false)
  const [selected, setSelected] = useState<string[]>(scene?.characters ?? defaultCharacters)
  const [location, setLocation] = useState<string | null>(scene ? scene.location : defaultLocation)
  const [notes, setNotes] = useState<string[]>(scene?.notes ?? defaultNotes)
  const sortedNotes = [...allNotes].sort((a, b) => a.title.localeCompare(b.title, 'cs'))
  const notesSelected = sortedNotes.filter(n => notes.includes(n.title))
  const notesAvailable = sortedNotes.filter(n => !notes.includes(n.title))
  // Nový obrázek platí až po změně (`imageChanged`); do té doby se ukazuje aktuální obrázek scény z props
  const [editImage, setEditImage] = useState<string | null>(null)
  const [imageChanged, setImageChanged] = useState(false)
  const [backgroundOpen, setBackgroundOpen] = useState(false)
  const assetVersion = useAssetVersion()
  // Odkaz z knihovny (`assets/…`) se na URL překládá až pro náhled
  const imagePreview = !imageChanged ? image : editImage && !/^(https?:|data:|blob:)/i.test(editImage) ? assetUrl(game, editImage, assetVersion) : editImage
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const titleRef = useRef<HTMLInputElement | null>(null)

  const close = () => { if (!required) onClose() }

  useEffect(() => {
    // Při otevřeném dialogu pozadí scény Esc zavírá jen ten (dialogy výběru postav si Esc odchytí samy)
    if (required || backgroundOpen) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, required, backgroundOpen])

  const handleImageChange = (next: string | null) => {
    setEditImage(next)
    setImageChanged(true)
  }

  /** Výběr z dialogu pozadí (stejný jako 🖼 u hrané scény): obrázek se jen připraví, uloží se až se scénou */
  const applyBackground = async (draft: ProseBackgroundDraft) => {
    if (draft.image === (imageChanged ? editImage : (scene?.image ?? null))) return
    if (!(draft.image instanceof File)) { handleImageChange(draft.image); return }
    const file = draft.image
    handleImageChange(await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result as string)
      reader.onerror = () => reject(new Error('Obrázek se nepodařilo načíst.'))
      reader.readAsDataURL(file)
    }))
  }

  const handleSummarize = async () => {
    if (!onSummarize || summarizing) return
    if (summary.trim() && !window.confirm('Nahradit stávající shrnutí novým od AI?')) return
    setSummarizing(true)
    setError(null)
    try {
      const result = await onSummarize()
      setSummary(result.summary)
      if (result.title) {
        const proposed = result.title
        setTitle(current => (isDefaultSceneTitle(current) ? proposed : current))
      }
    } catch (err) {
      setError(err instanceof Error ? `AI shrnutí selhalo: ${err.message}` : 'AI shrnutí selhalo.')
    } finally {
      setSummarizing(false)
    }
  }

  const handleSuggestContextScenes = async () => {
    if (!onSuggestContextScenes || suggestingContext) return
    setSuggestingContext(true)
    setError(null)
    try {
      setContextScenes(await onSuggestContextScenes())
    } catch (err) {
      setError(err instanceof Error ? `AI výběr scén selhal: ${err.message}` : 'AI výběr scén selhal.')
    } finally {
      setSuggestingContext(false)
    }
  }

  /** Ostatní scény hry (kandidáti pro kontext) v pořadí; samotná scéna se vynechá */
  const otherScenes = sorted.filter(s => s.id !== scene?.id)
  const contextSelected = otherScenes.filter(s => contextScenes.includes(s.title))
  const contextAvailable = otherScenes.filter(s => !contextScenes.includes(s.title))

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault()
    if (saving) return
    const trimmed = title.trim()
    if (!trimmed) {
      setError('Vyplň název scény.')
      titleRef.current?.focus()
      return
    }
    setSaving(true)
    setError(null)
    try {
      await onSubmit({
        title: trimmed,
        description,
        summary,
        image: imageChanged ? editImage : undefined,
        characters: selected.filter(n => allCharacters.some(c => c.name === n)),
        location: location && allLocations.some(l => l.title === location) ? location : null,
        order,
        contextScenes: contextSelected.map(s => s.title),
        mode,
        adult,
        notes: notesSelected.map(n => n.title),
      })
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Uložení scény selhalo.')
      titleRef.current?.focus()
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async () => {
    if (!onDelete || !scene) return
    if (!window.confirm(`Opravdu smazat scénu „${scene.title}“ včetně jejího souboru ve vaultu?`)) return
    setSaving(true)
    try {
      await onDelete()
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Smazání scény selhalo.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4" onClick={close}>
      <form
        onSubmit={handleSubmit}
        className="bg-[#111] border-2 border-[var(--accent)]/60 rounded-xl p-6 w-[720px] max-w-full max-h-full overflow-y-auto flex flex-col gap-4"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="text-xl font-bold text-[var(--accent)]">{isEdit ? 'Upravit scénu' : required ? 'První scéna' : 'Nová scéna'}</h2>
        {required && (
          <p className="text-sm text-[var(--text)] opacity-80">Hra zatím nemá žádnou scénu. Pojmenuj první scénu, ať je kam psát příběh.</p>
        )}

        <div className="flex gap-4 flex-col sm:flex-row">
          <div className="flex-1 flex flex-col gap-3">
            <label className="flex flex-col gap-1 text-left text-sm text-[var(--text)]">
              Název scény
              <input
                ref={titleRef}
                type="text"
                autoFocus
                value={title}
                onFocus={selectAll}
                onChange={(e) => setTitle(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void handleSubmit() } }}
                className={inputClass}
              />
            </label>
            <fieldset className="flex flex-col gap-1 text-left text-sm text-[var(--text)]">
              <legend className="mb-1">Režim scény</legend>
              <div className="flex gap-2">
                {([
                  ['play', '🎲 Hra', 'Repliky postav, hody kostkou a AI vypravěč'],
                  ['prose', '✍️ Próza', 'Textový editor – souvislý text s nadpisy a obrázky, bez replik postav'],
                ] as const).map(([value, label, hint]) => (
                  <label
                    key={value}
                    title={hint}
                    className={`flex-1 flex items-center justify-center gap-2 px-3 py-2 rounded-lg border cursor-pointer select-none transition-colors ${
                      mode === value ? 'border-[var(--accent)] bg-[var(--accent)]/15' : 'border-[var(--accent)]/30 opacity-70 hover:opacity-100'
                    }`}
                  >
                    <input type="radio" name="scene-mode" value={value} checked={mode === value} onChange={() => setMode(value)} className="accent-[var(--accent)]" />
                    {label}
                  </label>
                ))}
              </div>
            </fieldset>
            <label
              title="Scéna obsahuje explicitní erotiku a popis sexuálních scén. V seznamu scén se označí 🔞."
              className="flex items-center gap-2 text-left text-sm text-[var(--text)] cursor-pointer select-none"
            >
              <input type="checkbox" checked={adult} onChange={(e) => setAdult(e.target.checked)} className="w-4 h-4 accent-[var(--accent)] cursor-pointer" />
              🔞 Obsah pro dospělé <span className="opacity-60">(explicitní erotika)</span>
            </label>
            {positionCount > 1 && (
              <label className="flex flex-col gap-1 text-left text-sm text-[var(--text)]">
                Pozice v příběhu <span className="opacity-60">(následující scény se přečíslují)</span>
                <select value={order} onChange={(e) => setOrder(Number(e.target.value))} className={inputClass}>
                  {Array.from({ length: positionCount }, (_, i) => i + 1).map(pos => {
                    // U nové scény: „před“ scénou, která je teď na této pozici; u úpravy: scéna, s níž si vymění místo
                    const others = isEdit ? sorted.filter(s => s.id !== scene.id) : sorted
                    const before = others[pos - 1]
                    let label: string
                    if (isEdit && pos === currentPosition) label = `${pos} – současná pozice`
                    else if (!before) label = `${pos} – na konec`
                    else label = `${pos} – před „${before.title}“`
                    return <option key={pos} value={pos}>{label}</option>
                  })}
                </select>
              </label>
            )}
            {allLocations.length > 0 && (
              <label className="flex flex-col gap-1 text-left text-sm text-[var(--text)]">
                Odehrává se v
                <select value={location ?? ''} onChange={(e) => setLocation(e.target.value || null)} className={inputClass}>
                  <option value="">— neuvedeno —</option>
                  {[...allLocations].sort((a, b) => a.title.localeCompare(b.title, 'cs')).map(l => (
                    <option key={l.id} value={l.title}>{LOCATION_TYPE_ICONS[l.type]} {l.title}</option>
                  ))}
                </select>
              </label>
            )}
            <label className="flex flex-col gap-1 text-left text-sm text-[var(--text)] flex-1">
              Popis <span className="opacity-60">(markdown, uloží se do souboru scény nad záznamy)</span>
              <textarea
                rows={6}
                value={description}
                onFocus={selectAll}
                onChange={(e) => setDescription(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && e.ctrlKey) {
                    e.preventDefault()
                    void handleSubmit()
                  }
                }}
                placeholder="Kde se scéna odehrává, kdo je přítomen, co je ve hře…"
                className={`${inputClass} font-mono text-sm resize-y whitespace-pre-wrap flex-1`}
              />
            </label>
          </div>

          <div className="flex flex-col gap-1 sm:w-56 text-left text-sm text-[var(--text)]">
            <span className="flex items-center gap-2">
              Obrázek scény (pozadí)
              <button
                type="button"
                onClick={() => setBackgroundOpen(true)}
                title="Pozadí scény: obrázek ze souboru, z URL nebo z knihovny obrázků kampaně"
                className="text-lg leading-none cursor-pointer hover:scale-110 transition-transform"
              >
                🖼
              </button>
            </span>
            {/* Jen náhled – obrázek se mění přes dialog pozadí (🖼) */}
            <div className="relative aspect-square w-full flex items-center justify-center rounded-lg border-2 border-[var(--accent)]/30">
              {imagePreview ? (
                <img src={imagePreview} alt="Obrázek scény" className="absolute inset-3 w-[calc(100%-1.5rem)] h-[calc(100%-1.5rem)] object-contain" draggable={false} />
              ) : (
                <span className="text-xs opacity-60">bez obrázku</span>
              )}
            </div>
          </div>
        </div>

        <label className="flex flex-col gap-1 text-left text-sm text-[var(--text)]">
          <span className="flex items-center gap-3">
            <span>
              Shrnutí děje scény <span className="opacity-60">(markdown – rychlý kontext pro tebe i AI, uloží se za značku <code>&lt;!-- summary --&gt;</code>)</span>
            </span>
            {isEdit && scene?.summaryStale && (
              <span className="text-xs text-amber-300" title="Od posledního uložení shrnutí se změnily záznamy nebo popis scény">
                ⚠️ zastaralé
              </span>
            )}
            {isEdit && onSummarize && (
              <button
                type="button"
                onClick={handleSummarize}
                disabled={summarizing || saving}
                title="Nechat AI (OpenRouter) shrnout dosavadní záznamy scény – výsledek můžeš před uložením upravit"
                className="ml-auto px-2 py-1 rounded-md border border-dashed border-[var(--accent)]/70 text-xs text-[var(--accent)] hover:border-solid hover:bg-black/40 transition-all disabled:opacity-50 whitespace-nowrap"
              >
                {summarizing ? '🤖 Shrnuji…' : '🤖 Shrnout pomocí AI'}
              </button>
            )}
          </span>
          <textarea
            rows={6}
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && e.ctrlKey) {
                e.preventDefault()
                void handleSubmit()
              }
            }}
            placeholder="Co se ve scéně stalo, klíčová rozhodnutí, odhalení, otevřené otázky…"
            className={`${inputClass} font-mono text-sm resize-y whitespace-pre-wrap ${summarizing ? 'animate-pulse' : ''}`}
          />
        </label>

        <CharacterPicker
          game={game}
          label="Postavy ve scéně"
          allCharacters={allCharacters}
          selected={selected}
          onChange={setSelected}
          onCreateCharacter={onCreateCharacter}
        />

        {!isProse && otherScenes.length > 0 && (
          <fieldset className="flex flex-col gap-2 text-left text-sm text-[var(--text)]">
            <legend className="mb-1 flex items-center gap-3 w-full">
              <span>
                Kontext pro AI vypravěče{' '}
                <span className="opacity-60">
                  (shrnutí těchto scén dostane AI; {contextSelected.length === 0 ? 'prázdné = všechny předchozí scény do rozpočtu' : `${contextSelected.length} vybráno`})
                </span>
              </span>
              {isEdit && onSuggestContextScenes && (
                <button
                  type="button"
                  onClick={handleSuggestContextScenes}
                  disabled={suggestingContext || saving}
                  title="Nechat AI vybrat podle postav, názvu a popisu této scény relevantní předchozí scény – nahradí aktuální seznam, uloží se tlačítkem „Uložit“"
                  className="ml-auto px-2 py-1 rounded-md border border-dashed border-[var(--accent)]/70 text-xs text-[var(--accent)] hover:border-solid hover:bg-black/40 transition-all disabled:opacity-50 whitespace-nowrap"
                >
                  {suggestingContext ? '🤖 Vybírám…' : contextSelected.length ? '🤖 Vybrat znovu pomocí AI' : '🤖 Vybrat pomocí AI'}
                </button>
              )}
            </legend>
            <div className={`flex flex-wrap gap-2 items-center ${suggestingContext ? 'animate-pulse' : ''}`}>
              {contextSelected.map(s => (
                <span key={s.id} className="flex items-center gap-1 px-2 py-1 rounded-lg border border-[var(--accent)] bg-[var(--accent)]/15 text-xs">
                  {String(s.order).padStart(2, '0')} · {s.title}
                  <button
                    type="button"
                    onClick={() => setContextScenes(prev => prev.filter(t => t !== s.title))}
                    title="Odebrat z kontextu"
                    className="ml-1 opacity-60 hover:opacity-100"
                  >
                    ✕
                  </button>
                </span>
              ))}
              {contextAvailable.length > 0 && (
                <select
                  value=""
                  onChange={(e) => { if (e.target.value) setContextScenes(prev => [...prev, e.target.value]) }}
                  className={`${inputClass} text-xs w-auto py-1`}
                  title="Přidat scénu do kontextu ručně"
                >
                  <option value="">＋ přidat scénu…</option>
                  {contextAvailable.map(s => (
                    <option key={s.id} value={s.title}>{String(s.order).padStart(2, '0')} · {s.title}{s.summary.trim() ? '' : ' (bez shrnutí)'}</option>
                  ))}
                </select>
              )}
            </div>
          </fieldset>
        )}

        {allNotes.length > 0 && (
          <fieldset className="flex flex-col gap-2 text-left text-sm text-[var(--text)]">
            <legend className="mb-1">
              📝 Připnuté poznámkové listy{' '}
              <span className="opacity-60">(výchozí list v poznámkách u této scény; přikládají se k exportu scény)</span>
            </legend>
            <div className="flex flex-wrap gap-2 items-center">
              {notesSelected.map(n => (
                <span key={n.id} className="flex items-center gap-1 px-2 py-1 rounded-lg border border-[var(--accent)] bg-[var(--accent)]/15 text-xs">
                  📌 {n.title}
                  <button
                    type="button"
                    onClick={() => setNotes(prev => prev.filter(t => t !== n.title))}
                    title="Odepnout"
                    className="ml-1 opacity-60 hover:opacity-100"
                  >
                    ✕
                  </button>
                </span>
              ))}
              {notesAvailable.length > 0 && (
                <select
                  value=""
                  onChange={(e) => { if (e.target.value) setNotes(prev => [...prev, e.target.value]) }}
                  className={`${inputClass} text-xs w-auto py-1`}
                  title="Připnout poznámkový list"
                >
                  <option value="">＋ připnout list…</option>
                  {notesAvailable.map(n => (
                    <option key={n.id} value={n.title}>{n.title}</option>
                  ))}
                </select>
              )}
            </div>
          </fieldset>
        )}

        <ModuleSlot name="scene.form" sceneId={scene?.id ?? null} form={moduleForm} />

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
            {!required && (
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-lg border border-[var(--accent)]/40 text-[var(--text)] hover:border-[var(--accent)] transition-colors"
              >
                Zrušit
              </button>
            )}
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

      {backgroundOpen && (
        <div onClick={(e) => e.stopPropagation()}>
          <ProseBackgroundModal
            variant="play"
            game={game}
            value={{ ...DEFAULT_PROSE_BACKGROUND, image: imageChanged ? editImage : (scene?.image ?? null) }}
            saveLabel="Použít"
            onSave={applyBackground}
            onLibraryChanged={onLibraryChanged}
            onClose={() => setBackgroundOpen(false)}
          />
        </div>
      )}
    </div>
  )
}
