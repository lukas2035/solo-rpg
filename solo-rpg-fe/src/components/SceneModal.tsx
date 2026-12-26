import { useEffect, useRef, useState } from 'react'
import type { GraphEntity, Note, SceneMeta, SceneMode, StoryLocation } from '@solo-rpg/shared'
import type { ModuleForm } from '@solo-rpg/module-sdk/client'
import ModuleSlot from '../moduleHost/ModuleSlot'
import { MODULE_MANIFESTS } from '../moduleHost/registry'
import { DEFAULT_PROSE_BACKGROUND, isDefaultSceneTitle, isPhotoStory, sceneParticipants } from '@solo-rpg/shared'
import ProseBackgroundModal, { type ProseBackgroundDraft } from './ProseBackgroundModal'
import CharacterPicker from './CharacterPicker'
import type { CharacterOption } from '../utils/characterOptions'
import type { CharacterFormValues } from './CharacterModal'
import { isCtrlEnter, useChangedSinceOpen, useUnsavedGuard } from '../hooks/useUnsavedGuard'
import UnsavedChangesDialog from './UnsavedChangesDialog'
import { inputClass, selectAll } from '../utils/forms'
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
  /** Celá jména postav scény hraných AI (podmnožina `characters`) */
  aiCharacters: string[]
  /** Celá jména postav, které jsou ve scéně jen na dálku (i těch, které v ní mluvily a už nejsou v `characters`) */
  remoteCharacters: string[]
  /** Název místa, kde se scéna odehrává */
  location: string | null
  /** Dějová linka, do které scéna patří */
  storylineId: string | null
  /** Pozice scény v pořadí (1 = první); ostatní scény se přečíslují */
  order: number
  /** Režim scény: hraná (repliky postav) nebo próza (textový editor); vzhled prózy (pozadí, písmo) se nastavuje v editoru */
  mode: SceneMode
  /** Próza je fotopříběh (galerie obrázků mimo text) */
  photoStory: boolean
  /** Scéna obsahuje obsah pro dospělé (explicitní erotiku) – v seznamu scén se značí 🔞 */
  adult: boolean
  /** Scéna je mimo příběh (test, odbočka) – bez shrnutí, aktualizace grafu i kontextu pro AI; v seznamu scén 🚫 */
  offStory: boolean
  /** Názvy poznámkových listů připnutých ke scéně (výchozí v poznámkách, přikládají se k exportu) */
  notes: string[]
  /** Zadání scény pro generátory AI; undefined = pole se nenabízí (žádný modul nemá generátor), hodnota beze změny */
  aiPrompt?: string
}

/** Zadání scény pro AI má smysl jen s generátory modulů (docs/ARCHITECTURE_AI_GENERATION.md §5b) */
const HAS_GENERATORS = MODULE_MANIFESTS.some(m => (m.generators?.length ?? 0) > 0)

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
  /** Nová scéna je předvybraná jako fotopříběh (typicky podle poslední scény) */
  defaultPhotoStory?: boolean
  /** Výchozí příznak 🔞 pro novou scénu (předvolba kampaně) */
  defaultAdult?: boolean
  /** Navržený název pro novou scénu */
  defaultTitle?: string
  /** Předvybrané postavy pro novou scénu (typicky postavy poslední scény) */
  defaultCharacters?: string[]
  /** Předvybrané postavy hrané AI pro novou scénu (typicky z poslední scény) */
  defaultAiCharacters?: string[]
  /** Předvybrané místo pro novou scénu (typicky místo poslední scény) */
  defaultLocation?: string | null
  /** Všechny postavy hry, ze kterých scéna vybírá */
  allCharacters: SceneCharacterOption[]
  /** Místa hry (výběr „odehrává se v“) */
  allLocations?: StoryLocation[]
  /** Založí nové místo z výběru místa; vrátí jeho název */
  onCreateLocation?: (name: string) => Promise<string>
  /** Dějové linky kampaně (výběr linky scény; nabízí neuzavřené a dosavadní linku scény) */
  storylines?: GraphEntity[]
  /** Založí novou dějovou linku z dialogu scény (`parentId` = linka, na kterou navazuje); vrátí její id */
  onCreateStoryline?: (name: string, parentId: string | null) => Promise<string>
  /** Linka nové scény (aktuální linka kampaně) */
  defaultStorylineId?: string | null
  /** Postavy dané linky (a nadřazených) – výběr postav je nabídne přednostně */
  storylineCharacters?: (storylineId: string | null) => string[]
  /** Poznámkové listy hry (výběr připnutých) */
  allNotes?: Note[]
  /** Předvybrané připnuté listy pro novou scénu (typicky listy poslední scény) */
  defaultNotes?: string[]
  /** Předvolba kampaně `remoteCharacters`: vypnutá = 📞 jen u postav, které ho už mají (aby šel zrušit) */
  offerRemote?: boolean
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
  onDelete?: () => Promise<void>
  onClose: () => void
  /** Formulář pro sekce modulů ve slotu `scene.form` (uloží se po uložení scény) */
  moduleForm: ModuleForm
}

/**
 * Dialog pro vytvoření a úpravu scény (název, pozice, obrázek = pozadí scény, markdown popis, shrnutí děje, přítomné
 * postavy). Ctrl+Enter ukládá odkudkoli, Enter v jednořádkových polích; zavření s neuloženými změnami se potvrzuje.
 */
export default function SceneModal({ game, onLibraryChanged, scene, scenes, image, defaultMode = 'play', defaultPhotoStory = false, defaultAdult = false, defaultTitle = '', defaultCharacters = [], defaultAiCharacters = [], defaultLocation = null, allCharacters, allLocations = [], onCreateLocation, storylines = [], onCreateStoryline, defaultStorylineId = null, storylineCharacters, allNotes = [], defaultNotes = [], offerRemote = true, required = false, onSubmit, onCreateCharacter, onSummarize, onDelete, onClose, moduleForm }: SceneModalProps) {
  const isEdit = scene !== null
  const sorted = [...scenes].sort((a, b) => a.order - b.order)
  // Pozice podle indexu v seřazeném seznamu (soubory ve vaultu mohou mít mezery v číslování)
  const currentPosition = scene ? Math.max(0, sorted.findIndex(s => s.id === scene.id)) + 1 : sorted.length + 1
  const positionCount = isEdit ? sorted.length : sorted.length + 1
  const [title, setTitle] = useState(scene?.title ?? defaultTitle)
  /** Druh scény tak, jak ho vidí hráč; fotopříběh je uvnitř próza s příznakem */
  const [sceneType, setSceneType] = useState<'play' | 'prose' | 'photo'>(() => {
    const source = scene ?? { mode: defaultMode, photoStory: defaultPhotoStory }
    return isPhotoStory(source) ? 'photo' : source.mode
  })
  const [adult, setAdult] = useState(scene?.adult ?? defaultAdult)
  const [offStory, setOffStory] = useState(scene?.offStory ?? false)
  const [order, setOrder] = useState(currentPosition)
  const [description, setDescription] = useState(scene?.description ?? '')
  const [aiPrompt, setAiPrompt] = useState(scene?.aiPrompt ?? '')
  const [summary, setSummary] = useState(scene?.summary ?? '')
  const [summarizing, setSummarizing] = useState(false)
  const [selected, setSelected] = useState<string[]>(scene?.characters ?? defaultCharacters)
  const [aiSelected, setAiSelected] = useState<string[]>(scene?.aiCharacters ?? defaultAiCharacters)
  // „Na dálku“ platí pro konkrétní scénu – do nové se nedědí
  const [remoteSelected, setRemoteSelected] = useState<string[]>(scene?.remoteCharacters ?? [])
  /** Postavy, které ve scéně mluvily, ale v seznamu už nejsou – dál se počítají mezi její účastníky */
  const departed = scene && sceneType === 'play' ? sceneParticipants({ ...scene, mode: 'play', characters: selected }).filter(n => !selected.includes(n)) : []
  /** Řádek „také mluvili“ slouží hlavně k přepnutí 📞 – s vypnutou předvolbou jen postavy, které ho už mají */
  const departedShown = offerRemote ? departed : departed.filter(n => remoteSelected.includes(n) || scene?.remoteCharacters.includes(n))
  const toggleRemote = (name: string) => setRemoteSelected(prev => (prev.includes(name) ? prev.filter(n => n !== name) : [...prev, name]))
  const [location, setLocation] = useState<string | null>(scene ? scene.location : defaultLocation)
  /** Název nového místa (null = vybírá se z existujících) */
  const [newLocation, setNewLocation] = useState<string | null>(null)
  const [storylineId, setStorylineId] = useState<string | null>(scene ? scene.storylineId : defaultStorylineId)
  /** Název nové dějové linky (null = vybírá se z existujících) */
  const [newStoryline, setNewStoryline] = useState<string | null>(null)
  /** Na co nová linka navazuje (její nadřazená linka); null = samostatný příběh */
  const [newStorylineParent, setNewStorylineParent] = useState<string | null>(null)
  const storylineOptions = storylines.filter(s => s.status !== 'closed' || s.id === storylineId).sort((a, b) => a.name.localeCompare(b.name, 'cs'))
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
  const submitRef = useRef<HTMLButtonElement | null>(null)
  const summarizeRef = useRef<HTMLButtonElement | null>(null)

  const dirty = useChangedSinceOpen([
    title, sceneType, adult, offStory, order, description, aiPrompt, summary, [...selected].sort(), [...aiSelected].sort(), [...remoteSelected].sort(),
    location, newLocation?.trim() || null, storylineId, newStoryline?.trim() || null, newStoryline === null ? null : newStorylineParent, [...notes].sort(), imageChanged,
  ])
  const guard = useUnsavedGuard({ dirty: dirty || summarizing, blocked: required || saving, onClose, onSave: () => void handleSubmit() })
  const { requestClose, confirming } = guard

  useEffect(() => {
    // Při otevřeném dialogu pozadí scény Esc zavírá jen ten (dialogy výběru postav si Esc odchytí samy)
    if (required || backgroundOpen) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') requestClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [requestClose, required, backgroundOpen])

  // Tlačítko AI se během shrnování vypne a zaměření se ztratí → po dokončení na Uložit, ať Enter rovnou uloží
  const wasSummarizingRef = useRef(false)
  useEffect(() => {
    const finished = wasSummarizingRef.current && !summarizing
    wasSummarizingRef.current = summarizing
    if (!finished || confirming) return
    const active = document.activeElement
    if (!active || active === document.body || active === summarizeRef.current) submitRef.current?.focus()
  }, [summarizing, confirming])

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

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault()
    if (saving || summarizing) return
    const trimmed = title.trim()
    if (!trimmed) {
      setError('Vyplň název scény.')
      titleRef.current?.focus()
      return
    }
    setSaving(true)
    setError(null)
    try {
      const createdLocation = newLocation?.trim() && onCreateLocation ? await onCreateLocation(newLocation.trim()) : null
      // Založená linka se hned vybere – když pak uložení scény selže, opakování ji nezaloží podruhé
      const createdStoryline = newStoryline?.trim() && onCreateStoryline ? await onCreateStoryline(newStoryline.trim(), newStorylineParent) : null
      if (createdStoryline) {
        setStorylineId(createdStoryline)
        setNewStoryline(null)
      }
      await onSubmit({
        title: trimmed,
        description,
        summary,
        image: imageChanged ? editImage : undefined,
        characters: selected.filter(n => allCharacters.some(c => c.name === n)),
        aiCharacters: aiSelected.filter(n => selected.includes(n) && allCharacters.some(c => c.name === n)),
        remoteCharacters: remoteSelected.filter(n => allCharacters.some(c => c.name === n)),
        location: createdLocation ?? (location && allLocations.some(l => l.title === location) ? location : null),
        storylineId: createdStoryline ?? (storylineId && storylines.some(s => s.id === storylineId) ? storylineId : null),
        order,
        mode: sceneType === 'play' ? 'play' : 'prose',
        photoStory: sceneType === 'photo',
        adult,
        offStory,
        notes: notesSelected.map(n => n.title),
        ...(HAS_GENERATORS ? { aiPrompt } : {}),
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
    <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4" {...guard.backdropProps}>
      <form
        {...guard.formProps}
        onSubmit={handleSubmit}
        onKeyDown={(e) => { if (isCtrlEnter(e)) void handleSubmit() }}
        className="bg-[#111] border-2 border-[var(--accent)]/60 rounded-xl p-6 w-[720px] outline-none max-w-full max-h-full overflow-y-auto flex flex-col gap-4"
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
                className={inputClass}
              />
            </label>
            <fieldset className="flex flex-col gap-1 text-left text-sm text-[var(--text)]">
              <legend className="mb-1">Režim scény</legend>
              <div className="flex gap-2">
                {([
                  ['play', '🎲 Hra', 'Repliky postav a hody kostkou'],
                  ['prose', '✍️ Próza', 'Textový editor – souvislý text s nadpisy a obrázky, bez replik postav'],
                  ['photo', '📸 Fotopříběh', 'Próza s galerií obrázků mimo text: obrázky jsou ve sloupci vedle textu, v interaktivním pohledu 📺 velké vlevo; přepínáš je sám'],
                ] as const).map(([value, label, hint]) => (
                  <label
                    key={value}
                    title={hint}
                    className={`flex-auto flex items-center justify-center gap-1.5 px-2 py-2 rounded-lg border whitespace-nowrap cursor-pointer select-none transition-colors ${
                      sceneType === value ? 'border-[var(--accent)] bg-[var(--accent)]/15' : 'border-[var(--accent)]/30 opacity-70 hover:opacity-100'
                    }`}
                  >
                    <input type="radio" name="scene-mode" value={value} checked={sceneType === value} onChange={() => setSceneType(value)} className="accent-[var(--accent)]" />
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
            <label
              title="Test, odbočka nebo pokus, který na hru nemá vliv: scéna nepotřebuje shrnutí, aktualizace grafu ji nezpracuje a AI ji nebere do kontextu. V seznamu scén se označí 🚫."
              className="flex items-center gap-2 text-left text-sm text-[var(--text)] cursor-pointer select-none"
            >
              <input type="checkbox" checked={offStory} onChange={(e) => setOffStory(e.target.checked)} className="w-4 h-4 accent-[var(--accent)] cursor-pointer" />
              🚫 Mimo příběh <span className="opacity-60">(bez shrnutí, grafu a kontextu pro AI)</span>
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
            {(storylineOptions.length > 0 || onCreateStoryline) && (
              <div className="flex flex-col gap-1 text-left text-sm text-[var(--text)]">
                Dějová linka
                <div className="flex gap-2">
                  {newStoryline === null ? (
                    <select aria-label="Dějová linka" value={storylineId ?? ''} onChange={(e) => setStorylineId(e.target.value || null)} className={`${inputClass} flex-1 min-w-0`}>
                      <option value="">— žádná —</option>
                      {storylineOptions.map(s => <option key={s.id} value={s.id}>{s.name}{s.status === 'closed' ? ' (uzavřená)' : ''}</option>)}
                    </select>
                  ) : (
                    <input
                      type="text"
                      autoFocus
                      aria-label="Název nové dějové linky"
                      value={newStoryline}
                      maxLength={100}
                      onChange={(e) => setNewStoryline(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setNewStoryline(null) } }}
                      placeholder="Název nové dějové linky"
                      className={`${inputClass} flex-1 min-w-0`}
                    />
                  )}
                  {onCreateStoryline && (
                    <button
                      type="button"
                      onClick={() => {
                        // Předvybere se případ dosavadní linky – bez návaznosti by AI z předchozího děje nic nevěděla
                        const previous = [...scenes].filter(s => !scene || s.order < scene.order).sort((a, b) => b.order - a.order)[0]
                        const current = storylines.find(s => s.id === (storylineId ?? previous?.storylineId))
                        setNewStorylineParent(current?.parentId ?? current?.id ?? null)
                        setNewStoryline(prev => (prev === null ? '' : null))
                      }}
                      title={newStoryline === null ? 'Založit novou dějovou linku – vytvoří se a přiřadí scéně při uložení' : 'Zpět na výběr existující linky'}
                      className="px-3 rounded-lg border border-dashed border-[var(--accent)]/70 text-xs text-[var(--accent)] hover:border-solid hover:bg-black/40 transition-all whitespace-nowrap"
                    >
                      {newStoryline === null ? '＋ Nová linka' : '✕ Zrušit'}
                    </button>
                  )}
                </div>
                {newStoryline !== null && storylines.length > 0 && (
                  <label className="flex flex-col gap-1 mt-1">
                    Navazuje na
                    <select value={newStorylineParent ?? ''} onChange={(e) => setNewStorylineParent(e.target.value || null)} className={inputClass}>
                      <option value="">— na nic, je to samostatný příběh —</option>
                      {[...storylines].sort((a, b) => a.name.localeCompare(b.name, 'cs')).map(s => <option key={s.id} value={s.id}>{s.name}{s.status === 'closed' ? ' (uzavřená)' : ''}</option>)}
                    </select>
                    <span className="text-xs opacity-70">
                      {newStorylineParent
                        ? 'AI bude znát poslední scény celého tohoto případu. Pro další den nebo hovor ve stejném případu nová linka není potřeba.'
                        : 'AI dostane jen postavy a místo scény; z předchozího děje nebude vědět nic.'}
                    </span>
                  </label>
                )}
              </div>
            )}
            {(allLocations.length > 0 || onCreateLocation) && (
              <label className="flex flex-col gap-1 text-left text-sm text-[var(--text)]">
                Odehrává se v
                <select
                  value={newLocation !== null ? '__new__' : location ?? ''}
                  onChange={(e) => { if (e.target.value === '__new__') setNewLocation(''); else { setNewLocation(null); setLocation(e.target.value || null) } }}
                  className={inputClass}
                >
                  <option value="">— neuvedeno —</option>
                  {[...allLocations].sort((a, b) => a.title.localeCompare(b.title, 'cs')).map(l => (
                    <option key={l.id} value={l.title}>{l.title}</option>
                  ))}
                  {onCreateLocation && <option value="__new__">＋ Nové místo…</option>}
                </select>
                {newLocation !== null && (
                  <input type="text" autoFocus value={newLocation} onChange={(e) => setNewLocation(e.target.value)} placeholder="Název nového místa" className={inputClass} />
                )}
              </label>
            )}
            <label className="flex flex-col gap-1 text-left text-sm text-[var(--text)] flex-1">
              Popis <span className="opacity-60">(markdown, uloží se do souboru scény nad záznamy)</span>
              <textarea
                rows={6}
                value={description}
                onFocus={selectAll}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Kde se scéna odehrává, kdo je přítomen, co je ve hře…"
                className={`${inputClass} font-mono text-sm resize-y whitespace-pre-wrap flex-1`}
              />
            </label>
            {HAS_GENERATORS && (
              <label className="flex flex-col gap-1 text-left text-sm text-[var(--text)]">
                Zadání scény pro AI <span className="opacity-60">(co mají generátory v této scéně vědět nebo dodržet)</span>
                <textarea
                  rows={3}
                  value={aiPrompt}
                  maxLength={5000}
                  onChange={(e) => setAiPrompt(e.target.value)}
                  placeholder="Např. „Scéna má vyvrcholit soubojem na mostě, tón temný.“"
                  className={`${inputClass} text-sm resize-y whitespace-pre-wrap`}
                />
              </label>
            )}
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
                ref={summarizeRef}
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
            placeholder="Co se ve scéně stalo, klíčová rozhodnutí, odhalení, otevřené otázky…"
            className={`${inputClass} font-mono text-sm resize-y whitespace-pre-wrap ${summarizing ? 'animate-pulse' : ''}`}
          />
        </label>

        <CharacterPicker
          game={game}
          label={<>Postavy ve scéně <span className="opacity-60">– 🤖 u vybrané postavy = hraje ji AI{offerRemote || remoteSelected.length > 0 ? ', 📞 = je tu jen na dálku' : ''}</span></>}
          allCharacters={allCharacters}
          selected={selected}
          onChange={setSelected}
          aiSelected={aiSelected}
          onAiChange={setAiSelected}
          remoteSelected={remoteSelected}
          onRemoteChange={setRemoteSelected}
          offerRemote={offerRemote}
          onCreateCharacter={onCreateCharacter}
          priorityNames={storylineCharacters?.(storylineId) ?? []}
        />
        {departedShown.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text)]">
            <span className="opacity-60" title="Mají ve scéně repliky, proto se dál počítají do shrnutí, grafu i exportu">Ve scéně také mluvili:</span>
            {departedShown.map(name => {
              const remote = remoteSelected.includes(name)
              return (
                <button
                  key={name}
                  type="button"
                  onClick={() => toggleRemote(name)}
                  aria-pressed={remote}
                  title={remote ? `${name}: jen na dálku (telefon, zpráva…) – kliknutím přepneš na „byl(a) na místě“` : `${name}: na místě scény – kliknutím přepneš na „jen na dálku“ (telefon, zpráva…)`}
                  className="flex items-center gap-1 px-2 py-1 rounded-lg border border-[var(--accent)]/30 hover:border-[var(--accent)] transition-colors"
                >
                  {name}
                  <span className={remote ? 'rounded px-1 bg-[var(--accent)]/30' : 'px-1 opacity-30 grayscale'}>📞</span>
                </button>
              )
            })}
          </div>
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
          <div className="ml-auto flex gap-3 items-center">
            <span className="text-xs text-[var(--text)] opacity-60">Ctrl+Enter {isEdit ? 'uloží' : 'vytvoří'} scénu</span>
            {!required && (
              <button
                type="button"
                onClick={requestClose}
                className="px-4 py-2 rounded-lg border border-[var(--accent)]/40 text-[var(--text)] hover:border-[var(--accent)] transition-colors"
              >
                Zrušit
              </button>
            )}
            <button
              ref={submitRef}
              type="submit"
              disabled={saving || summarizing}
              title={summarizing ? 'Počkej, až AI dokončí shrnutí' : undefined}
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

      <UnsavedChangesDialog
        guard={guard}
        title={summarizing ? 'AI ještě shrnuje děj' : isEdit ? 'Scéna má neuložené změny' : 'Scéna ještě není vytvořená'}
        message={summarizing
          ? 'Když dialog zavřeš, o shrnutí i ostatní neuložené změny přijdeš. Uložit půjde, až AI skončí.'
          : 'Když dialog zavřeš bez uložení, o vyplněné údaje přijdeš.'}
        saveLabel={isEdit ? 'Uložit' : 'Vytvořit'}
        canSave={!summarizing}
      />
    </div>
  )
}
