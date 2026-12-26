import { useParams, useNavigate } from 'react-router-dom'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { campaignNarratorName } from '@solo-rpg/shared'
import type { Character, CharacterInput, GameSettings, GameSetup, ImageRef, Narrator, Note, ProseAiRequest, ProseBackground, ProseDoc, ProseFont, ProseFontPreset, ProsePromptEntry, SceneInput, SceneMeta, StoryEntry as ApiStoryEntry, StoryLocation } from '@solo-rpg/shared'
import { DEFAULT_CAMPAIGN_PREFERENCES, DEFAULT_PROSE_BACKGROUND, isPhotoStory, previousSceneWithSummary } from '@solo-rpg/shared'
import type { CampaignPreferences, GraphEntity, GraphEntityKind, GraphSnapshot } from '@solo-rpg/shared'
import CharacterBar from '../components/CharacterBar'
import StoryPanel from '../components/StoryPanel'
import BulkDeletePanel from '../components/BulkDeletePanel'
import { useBulkEntryDelete } from '../hooks/useBulkEntryDelete'
import InputArea from '../components/InputArea'
import ProseEditor, { type ProseEditorHandle } from '../components/ProseEditor'
import AudioPlayerWindow from '../components/AudioPlayerWindow'
import PortraitModal from '../components/PortraitModal'
import FloatingPortrait from '../components/FloatingPortrait'
import FloatingWindow from '../components/FloatingWindow'
import NotesView from '../components/NotesView'
import NotesPinModal from '../components/NotesPinModal'
import AiSettingsModal from '../components/AiSettingsModal'
import ProseImageLibraryModal from '../components/ProseImageLibraryModal'
import ProseSoundLibraryModal from '../components/ProseSoundLibraryModal'
import InteractiveBackdrop from '../components/InteractiveBackdrop'
import SceneGallery from '../components/SceneGallery'
import SceneGalleryColumn from '../components/SceneGalleryColumn'
import type { SceneGallerySource } from '../hooks/useGalleryEditor'
import { clampInteractiveTextWidth, useViewportWidth } from '../utils/interactiveView'
import RulesModal, { type RulesFormValues } from '../components/RulesModal'
import ImportTranscriptModal from '../components/ImportTranscriptModal'
import ExportGameModal from '../components/ExportGameModal'
import SessionModal from '../components/SessionModal'
import SessionOverrunDialog from '../components/SessionOverrunDialog'
import { useSessionTimer } from '../hooks/useSessionTimer'
import CharacterModal, { type CharacterFormValues } from '../components/CharacterModal'
import CharacterPickerModal from '../components/CharacterPickerModal'
import type { CharacterOption } from '../utils/characterOptions'
import SceneModal, { type SceneFormValues } from '../components/SceneModal'
import CampaignSettingsModal, { type CampaignSettingsValues } from '../components/CampaignSettingsModal'
import SceneSummariesModal from '../components/SceneSummariesModal'
import ImagePromptModal from '../components/ImagePromptModal'
import ProseBackgroundModal, { type ProseBackgroundDraft } from '../components/ProseBackgroundModal'
import SceneBar from '../components/SceneBar'
import SceneEndModal from '../components/SceneEndModal'
import { forgottenOpenScenes, isOpenScene, lastStoryScene } from '../utils/scenes'
import GraphPanel from '../components/graph/GraphPanel'
import GraphHistoryModal from '../components/graph/GraphHistoryModal'
import GraphMapModal from '../components/graph/GraphMapModal'
import { storylineCharacterNames } from '../utils/graph'
import GraphEntityModal from '../components/graph/GraphEntityModal'
import SceneEntityModal from '../components/graph/SceneEntityModal'
import GraphDialog, { type GraphDialogTab } from '../components/graph/GraphDialog'
import * as api from '../utils/api'
import { buildGameMarkdown, defaultExportNotes, downloadTextFile, exportFileName, proseToPlainMarkdown } from '../utils/exportGame'
import { assetUrl, useAssetVersion } from '../utils/api'
import ModuleHostProvider from '../moduleHost/ModuleHostProvider'
import { GenerationRunModal, GenerationRunsModal } from '../moduleHost/GenerationRunModal'
import ModuleSlot from '../moduleHost/ModuleSlot'
import { useModuleFormHost, useModuleRuntime } from '../moduleHost/runtime'
import { enabledClientModules } from '../moduleHost/registry'
import type { CampaignActions, CampaignSnapshot, SceneInsert, SceneInsertOptions, SceneInsertResult } from '@solo-rpg/module-sdk/client'
import type { GameModulesState } from '@solo-rpg/shared'

/** Postava s obrázkem převedeným na URL použitelnou v <img> */
interface DisplayCharacter {
  id: string
  name: string
  nickname: string
  image: string | null
  /** Odkaz na character sheet v externí aplikaci */
  link: string | null
  /** Postavu v aktuální scéně hraje AI */
  ai?: boolean
}

interface StoryEntry {
  id: string
  character: Character | null
  text: string
  timestamp: number
  /** Text je víceřádkový markdown */
  markdown?: boolean
  /** `background` = změna pozadí scény (`text` = ImageRef, bez mluvčího, není součást příběhu) */
  kind?: 'background'
  /** Text vygenerovala AI */
  ai?: boolean
  /** Neposílat AI – text vidí jen hráč */
  noAi?: boolean
}

type CharacterModalState = { mode: 'create' } | { mode: 'edit'; id: string }
/** Zástupné ID v seznamu plovoucích oken pro obrázek pozadí (ID postav začínají jinak) */
const BACKGROUND_FLOAT_ID = '__background__'

/** Výchozí poloha plovoucího okna s poznámkami: vpravo od scény (na širokém monitoru vedle hry), na menším displeji užší */
function notesFloatingDefaultBox() {
  const width = Math.min(560, Math.max(360, Math.round(window.innerWidth * 0.28)))
  const height = Math.max(320, window.innerHeight - 200)
  return { x: window.innerWidth - width - 24, y: 150, width, height }
}
type SceneModalState = { mode: 'create' } | { mode: 'edit'; id: string }
/** Nové místo může mít předvyplněného rodiče (z detailu rodiče) */
type GraphModalState = { mode: 'create'; kind: GraphEntityKind; parentId?: string | null } | { mode: 'edit'; id: string }

const SETUP_AUTOSAVE_MS = 600
/** Prázdný graf, než se načte */
const EMPTY_GRAPH: GraphSnapshot = { entities: [], links: [] }

/** Mluvčí dopsaný ručně ve scéně, který zatím nemá soubor postavy (není uložen, dokud ho uživatel nevytvoří) */
const isEphemeral = (character: Character) => character.id.startsWith('tmp-')

export default function StoryEditor() {
  const { storyId } = useParams()
  const navigate = useNavigate()
  // Jméno hry z URL = název složky ve vaultu
  const gameName = decodeURIComponent(storyId ?? 'Bez názvu')

  const [characters, setCharacters] = useState<Character[]>([])
  /** Jediný vypravěč kampaně (portrét); null = ještě nenačteno */
  const [narrator, setNarrator] = useState<Narrator | null>(null)
  const [storyEntries, setStoryEntries] = useState<StoryEntry[]>([])
  const [scenes, setScenes] = useState<SceneMeta[]>([])
  const [currentSceneId, setCurrentSceneId] = useState<string | null>(null)

  const [selectedPortrait, setSelectedPortrait] = useState<{ image: string; character: string } | null>(null)
  /** ID postav otevřených v plovoucích oknech (poslední v poli je nahoře); `BACKGROUND_FLOAT_ID` = obrázek pozadí */
  const [floatingPortraitIds, setFloatingPortraitIds] = useState<string[]>([])
  const [backgroundImage, setBackgroundImage] = useState<ImageRef>(null)
  const [showRulesModal, setShowRulesModal] = useState(false)
  const [showAiProvidersModal, setShowAiProvidersModal] = useState(false)
  const [showExportModal, setShowExportModal] = useState(false)
  const [showImportModal, setShowImportModal] = useState(false)
  /** Poznámkové listy hry (nezávislé na scénách; připnutí je uložené u scén) */
  const [notes, setNotes] = useState<Note[]>([])
  /** 📝 poznámky místo scény / 🗒 poznámky v plovoucím okně / 🗂 hromadné připnutí ke scénám */
  const [showNotesInPlace, setShowNotesInPlace] = useState(false)
  const [showNotesFloating, setShowNotesFloating] = useState(false)
  const [showNotesPinModal, setShowNotesPinModal] = useState(false)
  /** Pravidla pod příběhem (popis systému) – součást nastavení hry */
  const [rules, setRules] = useState('')
  const [proseFonts, setProseFonts] = useState<ProseFontPreset[]>([])
  /** Předvolby kampaně (šířka textu v interaktivním pohledu, automatické přepínání pozadí, výchozí 🔞…) – součást nastavení hry */
  const [preferences, setPreferences] = useState<CampaignPreferences>(DEFAULT_CAMPAIGN_PREFERENCES)
  /** Graf entit (bez tajemství) – zatím jen pro moduly (`CampaignSnapshot.graph`) */
  const [graph, setGraph] = useState<GraphSnapshot>(EMPTY_GRAPH)
  const [showCampaignSettings, setShowCampaignSettings] = useState(false)
  /** Jednotný název vypravěče kampaně (DM, Storyteller…) – součást nastavení hry; prázdné = výchozí „Vypravěč“ */
  const [campaignNarrator, setCampaignNarrator] = useState('')
  /** Název, pod kterým vypravěč vystupuje v exportech a jako první část jména ve scéně */
  const narratorLabel = campaignNarratorName(campaignNarrator)
  /** Chyba hromadného doplňování shrnutí scén (lišta stavu nad vstupem) */
  const [summaryError, setSummaryError] = useState<string | null>(null)
  /** Průběh hromadného doplňování shrnutí scén (null = neběží) */
  const [bulkSummary, setBulkSummary] = useState<{ done: number; total: number; title: string } | null>(null)
  const [showSessionModal, setShowSessionModal] = useState(false)
  /** Stopky herního sezení (persistované v localStorage, běží i se zavřeným dialogem) */
  const sessionTimer = useSessionTimer(gameName)
  const [characterModal, setCharacterModal] = useState<CharacterModalState | null>(null)
  const [characterPickerOpen, setCharacterPickerOpen] = useState(false)
  const [showSceneSummaries, setShowSceneSummaries] = useState(false)
  /** Historie změn grafu za kampaň (🕘 v prohlížeči grafu) */
  const [graphHistoryOpen, setGraphHistoryOpen] = useState(false)
  const [graphMapOpen, setGraphMapOpen] = useState(false)
  // Dialog 🎨 pro prompt obrázku; zadání se pamatuje mezi otevřeními
  const [showImagePrompt, setShowImagePrompt] = useState(false)
  /** Historie běhů AI prózy (🔍 v dialogu AI v próze) a otevřená stopa běhu */
  const [proseRuns, setProseRuns] = useState<{ sceneId: string; runId: string | null } | null>(null)
  const [imagePromptRequest, setImagePromptRequest] = useState('')
  const [sceneModal, setSceneModal] = useState<SceneModalState | null>(null)
  /** Ukončení scény (🏁, nebo před založením nové scény – pak `beforeCreate`) */
  const [sceneEnd, setSceneEnd] = useState<{ sceneId: string; beforeCreate: boolean } | null>(null)
  const [graphDialog, setGraphDialog] = useState<GraphDialogTab | null>(null)
  const [locations, setLocations] = useState<StoryLocation[]>([])
  /** Detail entity grafu (prohlížeč grafu) */
  const [graphModal, setGraphModal] = useState<GraphModalState | null>(null)
  /** „Entita do scény“ (🧩 v pásu scény) */
  const [sceneEntityOpen, setSceneEntityOpen] = useState(false)
  const [showShortcutNumbers, setShowShortcutNumbers] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  /** Cesty souborů změněných mimo aplikaci; null = žádné nevyřízené změny */
  const [vaultChanges, setVaultChanges] = useState<string[] | null>(null)
  /** Stav modulů kampaně (mění se jen dialogem „Moduly“, ne autosavem nastavení) */
  const [modules, setModules] = useState<GameModulesState>({})
  /** Hláška modulu (`useCampaignActions().notify`) */
  const [moduleNotice, setModuleNotice] = useState<{ message: string; kind: 'info' | 'error' } | null>(null)
  const moduleRuntime = useModuleRuntime()
  const sceneFormHost = useModuleFormHost()
  const characterFormHost = useModuleFormHost()
  const graphFormHost = useModuleFormHost()

  // Sledování změn ve složce hry (SSE z BE)
  useEffect(() => {
    return api.subscribeVaultChanges(gameName, paths => {
      setVaultChanges(prev => [...new Set([...(prev ?? []), ...paths])])
    })
  }, [gameName])

  // Autosave nastavení spouštíme až po prvním načtení ze serveru
  const setupLoadedRef = useRef(false)
  const lastSavedSetupRef = useRef<string>('')

  const assetVersion = useAssetVersion()
  const toDisplay = useCallback(
    (c: Character): DisplayCharacter => ({ id: c.id, name: c.name,     nickname: c.nickname, image: assetUrl(gameName, c.image, assetVersion), link: c.link }),
    [gameName, assetVersion]
  )
  const currentScene = useMemo(() => scenes.find(s => s.id === currentSceneId) ?? null, [scenes, currentSceneId])
  /** Ztmavené pozadí aktuální scény (per scéna, dědí se do nové; false = původní jas obrázku) */
  const darkBackground = currentScene?.darkBackground ?? false
  /** Scéna v režimu prózy: místo replik a AI se zobrazí textový editor */
  const isProse = currentScene?.mode === 'prose'
  // Dokument prózy aktuální scény (načítá se při přepnutí na prózovou scénu)
  const [proseDoc, setProseDoc] = useState<{ sceneId: string; doc: ProseDoc | null } | null>(null)
  useEffect(() => {
    if (!isProse || !currentSceneId) return
    if (proseDoc?.sceneId === currentSceneId) return
    let cancelled = false
    api.getSceneProse(gameName, currentSceneId)
      .then(result => { if (!cancelled) setProseDoc({ sceneId: currentSceneId, doc: result.doc }) })
      .catch(error => { if (!cancelled) setLoadError(error instanceof Error ? error.message : 'Načtení textu scény selhalo.') })
    return () => { cancelled = true }
  }, [isProse, currentSceneId, gameName, proseDoc?.sceneId])

  const proseDocRef = useRef(proseDoc)
  useEffect(() => { proseDocRef.current = proseDoc })
  const handleProseSave = useCallback(async (sceneId: string, doc: ProseDoc) => {
    const previous = proseDocRef.current?.sceneId === sceneId ? proseDocRef.current.doc : undefined
    await api.saveSceneProse(gameName, sceneId, doc)
    setProseDoc(prev => (prev?.sceneId === sceneId ? { sceneId, doc } : prev))
    // BE při změně textu označí shrnutí za zastaralé (jako u záznamů hrané scény) – promítnout bez dalšího načítání
    if (JSON.stringify(previous) === JSON.stringify(doc)) return
    const entryCount = proseToPlainMarkdown(doc).trim() ? 1 : 0
    setScenes(prev => prev.map(s => (s.id === sceneId && (!s.summaryStale || s.entryCount !== entryCount) ? { ...s, summaryStale: true, entryCount } : s)))
  }, [gameName])

  const handleProseUploadImage = useCallback(
    (image: File | string) => api.storeImage(gameName, 'illustration', image, currentScene?.title),
    [gameName, currentScene?.title]
  )

  /** Uloží vzhled prózy (pozadí / písmo) do scény */
  const handleProseAppearance = async (patch: { proseBackground?: ProseBackground; proseFont?: ProseFont }) => {
    if (!currentScene) throw new Error('Není vybraná scéna.')
    const saved = await api.updateScene(gameName, currentScene.id, { title: currentScene.title, ...patch })
    setScenes(prev => prev.map(s => (s.id === saved.id ? saved : s)))
  }
  /** Pozadí z dialogu: nový soubor / URL nejdřív nahrát do knihovny (druh `texture`), odkaz z knihovny se použije rovnou */
  const handleProseBackgroundChange = async (draft: ProseBackgroundDraft) => {
    if (!currentScene) throw new Error('Není vybraná scéna.')
    const image = draft.image instanceof File || (typeof draft.image === 'string' && /^https?:/i.test(draft.image))
      ? await api.storeImage(gameName, 'texture', draft.image, currentScene.title)
      : draft.image
    await handleProseAppearance({ proseBackground: { image, mode: draft.mode, color: draft.color } })
  }
  /** Pozadí hrané scény (= obrázek scény): nový soubor / URL se nahraje do knihovny (druh `scene`), odkaz z knihovny se použije rovnou */
  const [sceneBackgroundOpen, setSceneBackgroundOpen] = useState(false)
  const handleSceneBackgroundChange = async (draft: ProseBackgroundDraft) => {
    if (!currentScene) throw new Error('Není vybraná scéna.')
    if (draft.image === currentScene.image) return
    const image = draft.image instanceof File || (typeof draft.image === 'string' && /^https?:/i.test(draft.image))
      ? await api.storeImage(gameName, 'scene', draft.image, currentScene.title)
      : draft.image
    const saved = await api.updateScene(gameName, currentScene.id, { title: currentScene.title, image })
    setScenes(prev => prev.map(s => (s.id === saved.id ? saved : s)))
  }
  /** Změna pozadí uvnitř hrané scény (záznam `background`): id právě platné změny hlásí StoryPanel podle scrollování */
  const [activeBackgroundId, setActiveBackgroundId] = useState<string | null>(null)
  /** Zapnutý interaktivní pohled (tlačítko 📺); skutečně se použije jen u otevřené scény – viz `interactiveView` */
  const [interactive, setInteractive] = useState(false)
  /**
   * Interaktivní pohled: šířka sloupce s textem v px – pamatuje si ji kampaň (předvolby, mění se tažením předělu i v nastavení
   * kampaně); v užším okně se zúží tak, aby vlevo zůstalo místo na obrázek
   */
  const viewportWidth = useViewportWidth()
  const interactiveTextWidth = clampInteractiveTextWidth(preferences.interactiveTextWidth, viewportWidth)
  const setInteractiveTextWidth = useCallback(
    (width: number) => setPreferences(prev => (prev.interactiveTextWidth === width ? prev : { ...prev, interactiveTextWidth: width })),
    []
  )
  /** Interaktivní pohled prózy: obrázek z textu, na který autor klikl nebo který je vidět při scrollování (platí jen pro scénu, ve které byl vybrán) */
  const [interactiveImage, setInteractiveImage] = useState<{ sceneId: string; url: string } | null>(null)
  /** Otevřený fotopříběh (próza s galerií obrázků mimo text); null = jiný druh scény */
  const photoStory = currentScene && isPhotoStory(currentScene) ? currentScene : null
  // Při vstupu do fotopříběhu (i přepnutím druhu scény) začít obrázkem z galerie, ne dříve zvoleným obrázkem z textu
  const [prevPhotoStoryId, setPrevPhotoStoryId] = useState<string | null>(null)
  if (prevPhotoStoryId !== (photoStory?.id ?? null)) {
    setPrevPhotoStoryId(photoStory?.id ?? null)
    setInteractiveImage(null)
  }
  /** Kde v galerii prohlížení stojí (id scény → odkaz na obrázek); bez záznamu nebo po odebrání obrázku první */
  const [galleryPositions, setGalleryPositions] = useState<Record<string, string>>({})
  const galleryPosition = photoStory ? galleryPositions[photoStory.id] : undefined
  const galleryImage = photoStory ? (galleryPosition && photoStory.gallery.includes(galleryPosition) ? galleryPosition : photoStory.gallery[0] ?? null) : null
  const photoStoryId = photoStory?.id ?? null
  const showGalleryImage = useCallback((ref: string) => {
    if (!photoStoryId) return
    setInteractiveImage(null)
    setGalleryPositions(prev => ({ ...prev, [photoStoryId]: ref }))
  }, [photoStoryId, setInteractiveImage])
  const scenesRef = useRef(scenes)
  useEffect(() => { scenesRef.current = scenes })
  /**
   * Ukládání galerií: změny jdou po sobě a každá vychází z nejnovějšího stavu – i když se předchozí teprve ukládá
   * (`pending` = stav, který ještě není potvrzený serverem) nebo se mezitím dlouho nahrávaly obrázky
   */
  const gallerySaves = useRef({ queue: Promise.resolve(), pending: new Map<string, string[]>() })
  const changeGallery = (sceneId: string, change: (gallery: readonly string[]) => string[]) => {
    const saves = gallerySaves.current
    const sceneNow = () => scenesRef.current.find(s => s.id === sceneId)
    const base = saves.pending.get(sceneId) ?? sceneNow()?.gallery
    if (!base) return
    const next = change(base)
    saves.pending.set(sceneId, next)
    setScenes(prev => prev.map(s => (s.id === sceneId ? { ...s, gallery: next } : s)))
    saves.queue = saves.queue.then(async () => {
      try {
        const scene = sceneNow()
        if (scene) await api.updateScene(gameName, sceneId, { title: scene.title, gallery: next })
      } catch (error) {
        setLoadError(`Galerii se nepodařilo uložit: ${error instanceof Error ? error.message : 'neznámá chyba'}`)
        await api.listScenes(gameName).then(setScenes).catch(() => undefined)
      } finally {
        if (saves.pending.get(sceneId) === next) saves.pending.delete(sceneId)
      }
    })
  }
  /** Knihovna obrázků kampaně otevřená tlačítkem 🗂 v horní liště */
  const [imageLibraryOpen, setImageLibraryOpen] = useState(false)
  const [soundLibraryOpen, setSoundLibraryOpen] = useState(false)
  /** Dialog výběru obrázku pro změnu pozadí: nový záznam na konec scény, nebo úprava existujícího */
  const [backgroundEntryModal, setBackgroundEntryModal] = useState<{ mode: 'create' } | { mode: 'edit'; id: string } | null>(null)
  const handleProseFontPresets = async (presets: ProseFontPreset[]) => {
    const next: GameSettings = { ...currentSettings, proseFonts: presets }
    await api.saveSetup(gameName, next)
    lastSavedSetupRef.current = JSON.stringify(next)
    setProseFonts(presets)
  }
  /** Knihovna obrázků změnila odkazy (nahrazení / smazání) → znovu načíst postavy (portréty), scény i text aktuální scény */
  const handleProseLibraryChanged = async () => {
    api.bumpAssetVersion()
    const detail = await api.getGame(gameName)
    setScenes(detail.scenes)
    setProseDoc(null)
    // Portréty postav mohly být přemapovány nebo odebrány; dočasné postavy (bez souboru) zůstávají
    const freshCharacters = [...detail.setup.characters, ...characters.filter(isEphemeral)]
    setCharacters(freshCharacters)
    // Hraná scéna: změny pozadí (záznamy `background`) mohly být přemapovány nebo smazány spolu s obrázkem
    if (currentSceneId && !isProse) {
      const resolved = resolveEntries(await api.getSceneEntries(gameName, currentSceneId), freshCharacters)
      setCharacters(resolved.characters)
      setStoryEntries(resolved.entries)
    } else {
      // Záznamy drží odkaz na postavu – přepojit na čerstvé postavy
      setStoryEntries(prev => prev.map(e => (e.character ? { ...e, character: freshCharacters.find(c => c.id === e.character!.id) ?? e.character } : e)))
    }
  }
  /** AI v editoru prózy: BE uloží pokyn i odpověď do historie scény, text se vrátí editoru (připsání / diff k potvrzení) */
  const handleProseAi = async (body: ProseAiRequest): Promise<string> => {
    if (!currentScene) throw new Error('Není vybraná scéna.')
    const sceneId = currentScene.id
    const result = await api.proseAi(gameName, sceneId, body)
    setScenes(prev => prev.map(s => (s.id === sceneId ? { ...s, prosePrompts: result.prompts } : s)))
    return result.text
  }
  const handleProseDeletePrompt = async (entry: ProsePromptEntry) => {
    if (!currentScene) return
    const prosePrompts = currentScene.prosePrompts.filter(p => !(p.createdAt === entry.createdAt && p.prompt === entry.prompt && p.response === entry.response))
    try {
      const saved = await api.updateScene(gameName, currentScene.id, { title: currentScene.title, prosePrompts })
      setScenes(prev => prev.map(s => (s.id === saved.id ? saved : s)))
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'Prompt se nepodařilo smazat.')
    }
  }

  // ---------- poznámkové listy ----------

  /** Listy se změnily (vytvoření / přejmenování / smazání) → znovu načíst listy i scény (BE přepisuje názvy v připnutí) */
  const reloadNotes = async () => {
    const [nextNotes, nextScenes] = await Promise.all([api.listNotes(gameName), api.listScenes(gameName)])
    setNotes(nextNotes)
    setScenes(nextScenes)
  }
  /** Uloží připnuté listy aktuální scény */
  const handlePinnedNotesChange = async (noteTitles: string[]) => {
    if (!currentScene) throw new Error('Není vybraná scéna.')
    const saved = await api.updateScene(gameName, currentScene.id, { title: currentScene.title, notes: noteTitles })
    setScenes(prev => prev.map(s => (s.id === saved.id ? saved : s)))
  }
  /** Hromadné připnutí z dialogu: uloží jen změněné scény */
  const handleBulkPinNotes = async (changes: Record<string, string[]>) => {
    for (const [sceneId, noteTitles] of Object.entries(changes)) {
      const scene = scenes.find(s => s.id === sceneId)
      if (!scene) continue
      await api.updateScene(gameName, sceneId, { title: scene.title, notes: noteTitles })
    }
    setScenes(await api.listScenes(gameName))
  }
  const notesViewProps = {
    game: gameName,
    notes,
    scene: currentScene,
    onNotesChanged: reloadNotes,
    onPinnedChange: handlePinnedNotesChange,
    onOpenBulkPin: () => setShowNotesPinModal(true),
    onUploadImage: handleProseUploadImage,
    onLibraryChanged: handleProseLibraryChanged,
  }
  // V pásu a při psaní jen postavy aktuální scény (+ dočasní mluvčí, kteří v ní mluví); AI postavy označené
  const displayCharacters = useMemo(() => {
    const inScene = new Set(currentScene?.characters ?? [])
    const aiSet = new Set(currentScene?.aiCharacters ?? [])
    const remoteSet = new Set(currentScene?.remoteCharacters ?? [])
    const speaking = new Set(storyEntries.map(e => e.character?.id))
    return characters
      .filter(c => inScene.has(c.name) || (isEphemeral(c) && speaking.has(c.id)))
      .map(c => ({ ...toDisplay(c), ai: aiSet.has(c.name) || undefined, remote: remoteSet.has(c.name) || undefined, inScene: inScene.has(c.name) }))
  }, [characters, currentScene, storyEntries, toDisplay])
  /** Portrét vypravěče kampaně pro záznamy scény */
  const narratorImage = narrator?.image ?? null
  const narratorPortrait = useMemo(() => ({ image: assetUrl(gameName, narratorImage, assetVersion) }), [gameName, narratorImage, assetVersion])
  const displayEntries = useMemo(
    () => storyEntries
      .map(e => ({
        ...e,
        character: e.character ? toDisplay(e.character) : null,
        narrator: e.character || e.kind ? null : narratorPortrait,
        backgroundImage: e.kind === 'background' ? assetUrl(gameName, e.text, assetVersion) : undefined,
      })),
    [storyEntries, toDisplay, gameName, assetVersion, narratorPortrait]
  )
  const toCharacterOption = useCallback(
    (c: Character): CharacterOption => ({ name: c.name, firstName: c.firstName, lastName: c.lastName, nickname: c.nickname, image: assetUrl(gameName, c.image, assetVersion), sceneAddedAt: c.sceneAddedAt ?? null, player: c.player === true }),
    [gameName, assetVersion]
  )
  const sceneCharacterOptions = useMemo(
    () => characters.filter(c => !isEphemeral(c)).map(toCharacterOption),
    [characters, toCharacterOption]
  )
  const editingScene = useMemo(
    () => (sceneModal?.mode === 'edit' ? scenes.find(s => s.id === sceneModal.id) ?? null : null),
    [sceneModal, scenes]
  )
  const graphEntityImage = useCallback((entity: GraphEntity) => assetUrl(gameName, entity.image, assetVersion), [gameName, assetVersion])
  const editingGraphEntity = useMemo(
    () => (graphModal?.mode === 'edit' ? graph.entities.find(e => e.id === graphModal.id) ?? null : null),
    [graphModal, graph]
  )
  const storylines = useMemo(() => graph.entities.filter(e => e.kind === 'storyline'), [graph])
  /** Aktuální linka = linka aktuální scény (graf a mapa ji zvýrazní) */
  const activeStorylineId = currentScene?.storylineId ?? null
  // Nová scéna navazuje na poslední: převezme její linku, není‑li uzavřená
  const lastSceneStorylineId = scenes.length > 0 ? scenes[scenes.length - 1].storylineId : null
  const newSceneStorylineId = lastSceneStorylineId && storylines.some(s => s.id === lastSceneStorylineId && s.status !== 'closed') ? lastSceneStorylineId : null
  /**
   * Interaktivní pohled: obrázek celý vlevo, scéna ve sloupci vpravo, horní lišty skryté. Hraná scéna ukazuje pozadí,
   * próza obrázek z textu (podle scrollování, nebo na který autor klikl).
   */
  const interactiveView = interactive && !showNotesInPlace && !!currentScene
  /** Pozadí hrané scény se přepíná podle scrollování (předvolba kampaně – zvlášť pro běžný a interaktivní pohled) */
  const autoBackground = interactiveView ? preferences.interactiveAutoBackground : preferences.autoBackground
  /** Ručně zvolená změna pozadí (automatika vypnutá) – platí jen pro scénu, ve které byla zvolena; null = obrázek scény */
  const [manualBackground, setManualBackground] = useState<{ sceneId: string | null; id: string | null }>({ sceneId: null, id: null })
  // Vypnutí automatiky ponechá právě zobrazené pozadí, dokud ho autor klikem nezmění
  const [prevAutoBackground, setPrevAutoBackground] = useState(autoBackground)
  if (prevAutoBackground !== autoBackground) {
    setPrevAutoBackground(autoBackground)
    if (!autoBackground) setManualBackground({ sceneId: currentSceneId, id: activeBackgroundId })
  }
  const shownBackgroundId = autoBackground ? activeBackgroundId : manualBackground.sceneId === currentSceneId ? manualBackground.id : null
  const handleBackgroundImageClick = (entryId: string) =>
    setManualBackground({ sceneId: currentSceneId, id: shownBackgroundId === entryId ? null : entryId })
  // Obrázek scény má přednost před pozadím hry; uvnitř hrané scény ho přebíjí právě platná změna pozadí (záznam `background`)
  const activeBackgroundEntry = !isProse && !showNotesInPlace ? storyEntries.find(e => e.kind === 'background' && e.id === shownBackgroundId) : undefined
  const displayBackground = assetUrl(gameName, activeBackgroundEntry?.text ?? currentScene?.image ?? backgroundImage, assetVersion)
  /** Próza: obrázek z textu; ve fotopříběhu má přednost před galerií, dokud se v ní nepřepne */
  const textImage = isProse && interactiveImage && interactiveImage.sceneId === currentSceneId ? interactiveImage.url : null
  /** Galerie fotopříběhu pro interaktivní pohled i sloupec vedle textu */
  const gallerySource: SceneGallerySource | null = photoStory && {
    game: gameName,
    gallery: photoStory.gallery,
    current: galleryImage,
    textImageShown: textImage !== null,
    onShow: showGalleryImage,
    onChange: change => changeGallery(photoStory.id, change),
    onUpload: handleProseUploadImage,
    onLibraryChanged: handleProseLibraryChanged,
  }
  const interactiveViewImage = !isProse ? displayBackground : textImage ?? assetUrl(gameName, galleryImage, assetVersion)

  // Při držení Ctrl nebo Alt zobrazit u jmen postav jejich pořadové číslo (klávesová zkratka)
  useEffect(() => {
    const update = (e: KeyboardEvent) =>
      setShowShortcutNumbers(e.ctrlKey || e.altKey || e.getModifierState('AltGraph'))
    const reset = () => setShowShortcutNumbers(false)
    window.addEventListener('keydown', update)
    window.addEventListener('keyup', update)
    window.addEventListener('blur', reset)
    return () => {
      window.removeEventListener('keydown', update)
      window.removeEventListener('keyup', update)
      window.removeEventListener('blur', reset)
    }
  }, [])

  /** Položky scény z API → položky s odkazem na postavu (neznámí mluvčí dostanou dočasnou postavu bez souboru); bez postavy = vypravěč kampaně */
  const resolveEntries = useCallback((stored: ApiStoryEntry[], knownCharacters: Character[]) => {
    const updated = [...knownCharacters]
    const entries: StoryEntry[] = stored.map(e => {
      let character: Character | null = null
      if (e.characterName !== null) {
        const speaker = e.characterName
        character = updated.find(c => c.name === speaker) ?? updated.find(c => c.nickname === speaker) ?? null
        if (!character) {
          character = { id: `tmp-${speaker}`, name: speaker, firstName: speaker, lastName: '', nickname: speaker, image: null, link: null, sceneAddedAt: null, player: false, notes: '' }
          updated.push(character)
        }
      }
      return { id: e.id, character, text: e.text, timestamp: e.timestamp, markdown: e.markdown, kind: e.kind, ai: e.ai, noAi: e.noAi }
    })
    return { entries, characters: updated }
  }, [])

  const applySetup = useCallback((setup: GameSetup) => {
    setBackgroundImage(setup.backgroundImage)
    setNarrator(setup.narrator)
    setRules(setup.rules)
    setProseFonts(setup.proseFonts)
    setCampaignNarrator(setup.narratorName)
    setPreferences(setup.preferences)
    setModules(setup.modules)
    const settings: GameSettings = { backgroundImage: setup.backgroundImage, rules: setup.rules, narratorName: setup.narratorName, proseFonts: setup.proseFonts, preferences: setup.preferences }
    lastSavedSetupRef.current = JSON.stringify(settings)
  }, [])

  // Při otevření hry načíst nastavení, scény a poslední scénu
  useEffect(() => {
    let cancelled = false
    setupLoadedRef.current = false
    ;(async () => {
      try {
        const [detail, loadedGraph] = await Promise.all([api.getGame(gameName), api.getGraph(gameName)])
        if (cancelled) return
        const scene = detail.scenes[detail.scenes.length - 1] ?? null
        const stored = scene ? await api.getSceneEntries(gameName, scene.id) : []
        if (cancelled) return

        const resolved = resolveEntries(stored, detail.setup.characters)
        setCharacters(resolved.characters)
        setStoryEntries(resolved.entries)
        setScenes(detail.scenes)
        setLocations(detail.locations)
        setNotes(detail.notes)
        setGraph(loadedGraph)
        setCurrentSceneId(scene?.id ?? null)
        // Hra bez scén → nejdřív vytvořit první scénu
        if (!scene) setSceneModal({ mode: 'create' })
        applySetup({ ...detail.setup, characters: resolved.characters })
        setLoadError(null)
        setupLoadedRef.current = true
      } catch (error) {
        console.error('Načtení hry selhalo:', error)
        setLoadError(error instanceof Error ? error.message : 'Načtení hry selhalo.')
      }
    })()
    return () => { cancelled = true }
  }, [gameName, resolveEntries, applySetup])

  const currentSettings = useMemo<GameSettings>(
    () => ({ backgroundImage, rules, narratorName: campaignNarrator.trim(), proseFonts, preferences }),
    [backgroundImage, rules, campaignNarrator, proseFonts, preferences]
  )

  // Automatické ukládání nastavení (pozadí, pravidla) do vaultu – postavy a vypravěči mají vlastní endpointy
  useEffect(() => {
    if (!setupLoadedRef.current) return
    const serialized = JSON.stringify(currentSettings)
    if (serialized === lastSavedSetupRef.current) return
    const timer = setTimeout(() => {
      api.saveSetup(gameName, currentSettings)
        .then(() => { lastSavedSetupRef.current = serialized })
        .catch(error => console.error('Automatické uložení nastavení selhalo:', error))
    }, SETUP_AUTOSAVE_MS)
    return () => clearTimeout(timer)
  }, [currentSettings, gameName])

  const toApiEntries = (entries: StoryEntry[]): ApiStoryEntry[] =>
    entries.map(e => ({
      id: e.id,
      characterName: e.character ? e.character.name : null,
      narratorName: e.character ? undefined : e.kind ? null : narratorLabel,
      text: e.text,
      timestamp: e.timestamp,
      markdown: e.markdown,
      kind: e.kind,
      ai: e.ai,
      noAi: e.noAi,
    }))

  /** Poslední probíhající uložení scény – AI se spouští až po něm (BE čte scénu z vaultu) */
  const pendingSaveRef = useRef<Promise<void>>(Promise.resolve())

  const persistStory = (entries: StoryEntry[]): Promise<void> => {
    if (!currentSceneId) return Promise.resolve()
    const sceneId = currentSceneId
    // Obsah scény pro shrnutí = všechny záznamy kromě změn pozadí (ty na děj nemají vliv); BE to počítá stejně
    const content = (list: StoryEntry[]) => list.filter(e => e.kind !== 'background')
    const contentKey = (list: StoryEntry[]) => JSON.stringify(content(list).map(e => [e.id, e.text, e.noAi === true]))
    const changed = contentKey(entries) !== contentKey(storyEntries)
    const entryCount = content(entries).length
    // Mluvčí scény (`SceneMeta.speakers`) – BE je dopočítává stejně; dočasné postavy se nepočítají
    const speakers = [...new Set(entries.flatMap(e => (e.character && !isEphemeral(e.character) ? [e.character.name] : [])))]
    const saving = api.saveSceneEntries(gameName, sceneId, toApiEntries(entries))
      // BE při změně obsahu označí shrnutí za zastaralé – promítnout bez dalšího načítání
      .then(() => {
        setScenes(prev => prev.map(s => {
          if (s.id !== sceneId) return s
          const staleChanged = changed && (s.entryCount !== entryCount || !s.summaryStale)
          const speakersChanged = s.speakers.join('\n') !== speakers.join('\n')
          if (!staleChanged && !speakersChanged) return s
          return { ...s, speakers, ...(staleChanged ? { summaryStale: true, entryCount } : {}) }
        }))
      })
      .catch(error => console.error('Uložení scény selhalo:', error))
    pendingSaveRef.current = saving
    return saving
  }

  /** Ohlásí modulům uložené repliky scény, která byla aktuální při volání (`scene.entriesWritten`) */
  const emitEntriesWritten = (entryIds: string[], change: 'added' | 'edited', by: 'player' | 'ai') => {
    if (currentSceneId && entryIds.length) moduleRuntime.emit('scene.entriesWritten', { sceneId: currentSceneId, entryIds, change, by })
  }

  // „+“ v pásu postav: výběr postav aktuální scény (odtud jde vytvořit i nová); bez scény rovnou nová postava
  const handleAddCharacter = () => {
    if (currentScene) setCharacterPickerOpen(true)
    else setCharacterModal({ mode: 'create' })
  }

  /** BE při přidání postavy do scény zapíše čas přidání (historie naposledy použitých) – promítnout do stavu bez načítání */
  const markAddedToScene = (names: readonly string[]) => {
    if (names.length === 0) return
    const now = Date.now()
    setCharacters(prev => prev.map(c => (names.includes(c.name) ? { ...c, sceneAddedAt: now } : c)))
  }

  /**
   * Potvrzení výběru postav z dialogu u pásu postav: nastaví postavy aktuální scény. Bez seznamu 🤖 – server odebraným
   * postavám 🤖 zruší a nově přidané (kromě postav hráče) dá AI.
   */
  const handleCharacterPickerConfirm = async (names: string[]) => {
    const scene = currentScene
    if (!scene) return
    const saved = await api.updateScene(gameName, scene.id, { title: scene.title, characters: names })
    setScenes(prev => prev.map(s => (s.id === saved.id ? saved : s)))
    markAddedToScene(saved.characters.filter(n => !scene.characters.includes(n)))
  }

  const editingCharacter = useMemo(
    () => (characterModal?.mode === 'edit' ? characters.find(c => c.id === characterModal.id) ?? null : null),
    [characterModal, characters]
  )

  /** Nahradí postavu ve stavu i v položkách příběhu (po úpravě / vytvoření z dočasné postavy) */
  const replaceCharacter = (oldId: string, saved: Character): StoryEntry[] => {
    setCharacters(prev => prev.map(c => (c.id === oldId ? saved : c)))
    const updatedEntries = storyEntries.map(e => (e.character?.id === oldId ? { ...e, character: saved } : e))
    setStoryEntries(updatedEntries)
    return updatedEntries
  }

  /** Přidá postavu do seznamu postav aktuální scény (uloží do souboru scény) */
  const addCharacterToCurrentScene = async (name: string) => {
    const scene = currentScene
    if (!scene || scene.characters.includes(name)) return
    const saved = await api.updateScene(gameName, scene.id, { title: scene.title, characters: [...scene.characters, name] })
    setScenes(prev => prev.map(s => (s.id === saved.id ? saved : s)))
    markAddedToScene([name])
  }

  /** Odebere postavu jen z aktuální scény – postava, její repliky i vše ostatní ve hře zůstávají */
  const removeCharacterFromCurrentScene = async (characterId: string) => {
    const scene = currentScene
    const character = characters.find(c => c.id === characterId)
    if (!scene || !character || !scene.characters.includes(character.name)) return
    const saved = await api.updateScene(gameName, scene.id, {
      title: scene.title,
      characters: scene.characters.filter(n => n !== character.name),
      aiCharacters: scene.aiCharacters.filter(n => n !== character.name),
    })
    setScenes(prev => prev.map(s => (s.id === saved.id ? saved : s)))
  }

  /** Přepne, jestli je postava na místě aktuální scény, nebo je v ní jen na dálku (telefon, zpráva…) */
  const toggleCharacterRemote = async (characterId: string) => {
    const scene = currentScene
    const name = characters.find(c => c.id === characterId)?.name
    if (!scene || !name || !scene.characters.includes(name)) return
    const remoteCharacters = scene.remoteCharacters.includes(name) ? scene.remoteCharacters.filter(n => n !== name) : [...scene.remoteCharacters, name]
    const saved = await api.updateScene(gameName, scene.id, { title: scene.title, remoteCharacters })
    setScenes(prev => prev.map(s => (s.id === saved.id ? saved : s)))
  }

  /** Submit dialogu postavy: vytvoří/aktualizuje soubor postavy a uloží portrét */
  const handleCharacterSubmit = async (values: CharacterFormValues) => {
    const editing = editingCharacter
    const persisted = editing !== null && !isEphemeral(editing)
    const base: CharacterInput = { firstName: values.firstName, lastName: values.lastName, nickname: values.nickname, notes: values.notes, link: values.link, player: values.player }

    // Nejdřív postava (kontrola duplicitního jména), teprve pak portrét pod jejím celým jménem
    let saved = persisted
      ? await api.updateCharacter(gameName, editing.id, { ...base, image: values.image === null ? null : undefined })
      : await api.createCharacter(gameName, base)

    if (values.image) {
      const ref = await api.storeImage(gameName, 'portrait', values.image, saved.name)
      saved = await api.updateCharacter(gameName, saved.id, { ...base, image: ref })
    }

    if (editing) {
      const updatedEntries = replaceCharacter(editing.id, saved)
      // Dočasná postava vznikla z ručně dopsané repliky – scénu přepsat na odkaz na nový soubor
      if (!persisted) persistStory(updatedEntries)
      // BE přepsal jméno i v seznamech postav scén → promítnout do stavu
      if (persisted && editing.name !== saved.name) {
        setScenes(prev => prev.map(s => ({
          ...s,
          characters: s.characters.map(n => (n === editing.name ? saved.name : n)),
          aiCharacters: s.aiCharacters.map(n => (n === editing.name ? saved.name : n)),
          remoteCharacters: s.remoteCharacters.map(n => (n === editing.name ? saved.name : n)),
          speakers: s.speakers.map(n => (n === editing.name ? saved.name : n)),
        })))
      }
    } else {
      setCharacters(prev => [...prev, saved])
    }
    // Postava právě označená jako postava hráče ztratí 🤖 v aktuální scéně (v dalších scénách ho už nepřebírá)
    // (`scene` je stav před uložením – případné přejmenování v něm ještě není, proto staré jméno)
    const scene = currentScene
    if (persisted && saved.player && !editing.player && scene?.aiCharacters.includes(editing.name)) {
      const updated = await api.updateScene(gameName, scene.id, { title: scene.title, aiCharacters: scene.aiCharacters.filter(n => n !== editing.name) })
      setScenes(prev => prev.map(s => (s.id === updated.id ? updated : s)))
    }
    // Nová postava (i z dočasné) patří do scény, ve které vznikla
    if (!persisted) await addCharacterToCurrentScene(saved.name)
    // Sekce modulů v dialogu (chyba nezastaví zavření dialogu, jen se ohlásí)
    const moduleErrors = await characterFormHost.submit(saved.id)
    if (moduleErrors.length) setModuleNotice({ message: `Data modulů se nepodařilo uložit: ${moduleErrors.join('; ')}`, kind: 'error' })
  }

  /** Nová postava z dialogu scény – do scény ji přidá checklist při submitu, ne aktuální scéna */
  const createCharacterFromSceneModal = async (values: CharacterFormValues) => {
    const base: CharacterInput = { firstName: values.firstName, lastName: values.lastName, nickname: values.nickname, notes: values.notes, link: values.link, player: values.player }
    let saved = await api.createCharacter(gameName, base)
    if (values.image) {
      const ref = await api.storeImage(gameName, 'portrait', values.image, saved.name)
      saved = await api.updateCharacter(gameName, saved.id, { ...base, image: ref })
    }
    setCharacters(prev => [...prev, saved])
    void refreshGraphSilently()
    return toCharacterOption(saved)
  }

  const deleteCharacter = async (characterId: string) => {
    const character = characters.find(c => c.id === characterId)
    if (!character) return
    if (!isEphemeral(character)) await api.deleteCharacter(gameName, characterId)
    setCharacters(prev => prev.filter(c => c.id !== characterId))
    setScenes(prev => prev.map(s => ({
      ...s,
      characters: s.characters.filter(n => n !== character.name),
      aiCharacters: s.aiCharacters.filter(n => n !== character.name),
      remoteCharacters: s.remoteCharacters.filter(n => n !== character.name),
      speakers: s.speakers.filter(n => n !== character.name),
    })))
  }

  const handleCharacterImageDrop = async (characterId: string, file: File) => {
    const character = characters.find(c => c.id === characterId)
    if (!character) return
    if (isEphemeral(character)) {
      setCharacterModal({ mode: 'edit', id: characterId })
      return
    }
    try {
      const ref = await api.storeImage(gameName, 'portrait', file, character.name)
      const saved = await api.updateCharacter(gameName, characterId, {
        firstName: character.firstName,
        lastName: character.lastName,
        nickname: character.nickname,
        notes: character.notes,
        image: ref,
      })
      replaceCharacter(characterId, saved)
    } catch (error) {
      console.error('Nahrání portrétu selhalo:', error)
    }
  }

  // Aktuální scéna a postavy v ref – odpověď AI přijde po dlouhé době a nesmí se připsat do jiné, mezitím otevřené scény
  const currentSceneIdRef = useRef<string | null>(null)
  const charactersRef = useRef<Character[]>(characters)
  useEffect(() => {
    currentSceneIdRef.current = currentSceneId
    charactersRef.current = characters
  }, [currentSceneId, characters])

  /** Import odehraného přepisu: BE záznamy uložil (a případně doplnil postavy do scény), tady je jen přidáme do stavu */
  const handleImportTranscript = async (text: string, resolutions?: Record<string, string>) => {
    if (!currentSceneId) throw new Error('Nejdřív vyber scénu.')
    const sceneId = currentSceneId
    const result = await api.importSceneTranscript(gameName, sceneId, text, resolutions)
    // Nejednoznačná jména → nic se neuložilo, dialog nechá hráče vybrat
    if (result.ambiguous.length || currentSceneIdRef.current !== sceneId) return result
    const resolved = resolveEntries(result.entries, charactersRef.current)
    setCharacters(resolved.characters)
    setStoryEntries(prev => [...prev, ...resolved.entries])
    setScenes(prev => prev.map(s => (s.id === sceneId
      ? { ...s, summaryStale: true, entryCount: s.entryCount + result.entries.length, characters: [...s.characters, ...result.addedCharacters.filter(n => !s.characters.includes(n))], speakers: [...new Set([...s.speakers, ...resolved.entries.flatMap(e => (e.character && !isEphemeral(e.character) ? [e.character.name] : []))])] }
      : s)))
    if (resolved.entries.length) {
      moduleRuntime.emit('scene.entriesWritten', { sceneId, entryIds: resolved.entries.map(e => e.id), change: 'added', by: 'import' })
    }
    return result
  }

  const handleAddEntry = (text: string, selectedCharacterId: string | null, markdown?: boolean) => {
    const selectedCharacter = selectedCharacterId
      ? characters.find(c => c.id === selectedCharacterId)
      : null

    const newEntry: StoryEntry = {
      id: Date.now().toString(),
      character: selectedCharacter || null,
      text,
      timestamp: Date.now(),
      markdown,
    }

    const newEntries = [...storyEntries, newEntry]
    setStoryEntries(newEntries)
    void persistStory(newEntries).then(() => emitEntriesWritten([newEntry.id], 'added', 'player'))
  }

  /** Smaže záznamy scény; data modulů k nim (nahrávky) uklidí BE po uložení (`lifecycle.onEntriesDeleted`) */
  const deleteEntries = (entryIds: readonly string[]) => {
    const removed = new Set(entryIds)
    const newEntries = storyEntries.filter(entry => !removed.has(entry.id))
    setStoryEntries(newEntries)
    persistStory(newEntries)
  }
  const storyTextIds = useMemo(() => storyEntries.filter(e => !e.kind).map(e => e.id), [storyEntries])
  const bulkDelete = useBulkEntryDelete(isProse ? null : currentSceneId, storyTextIds)

  /** Uloží změnu pozadí z dialogu: nový soubor / URL se nahraje do knihovny (druh `scene`), odkaz z knihovny se použije rovnou */
  const handleBackgroundEntrySave = async (draft: ProseBackgroundDraft) => {
    const modal = backgroundEntryModal
    if (!currentScene || !modal) throw new Error('Není vybraná scéna.')
    if (!draft.image) throw new Error('Vyber obrázek, na který se má pozadí změnit.')
    const image = draft.image instanceof File || /^https?:/i.test(draft.image)
      ? await api.storeImage(gameName, 'scene', draft.image, `${currentScene.title} – pozadí`)
      : draft.image
    if (!image) throw new Error('Obrázek se nepodařilo uložit.')
    const newEntries: StoryEntry[] = modal.mode === 'edit'
      ? storyEntries.map(entry => (entry.id === modal.id ? { ...entry, text: image } : entry))
      : [...storyEntries, { id: Date.now().toString(), character: null, text: image, timestamp: Date.now(), kind: 'background' }]
    setStoryEntries(newEntries)
    await persistStory(newEntries)
  }

  const handleEntryEdit = (entryId: string, newText: string) => {
    const before = storyEntries.find(entry => entry.id === entryId)
    const newEntries = storyEntries.map(entry =>
      entry.id === entryId ? { ...entry, text: newText } : entry
    )
    setStoryEntries(newEntries)
    const saving = persistStory(newEntries)
    if (before && before.text !== newText) void saving.then(() => emitEntriesWritten([entryId], 'edited', 'player'))
  }

  /** Přepne u repliky „neposílat AI“ (vypravěč, shrnutí ani graf ji pak nečtou) */
  const handleEntryNoAiChange = (entryId: string, noAi: boolean) => {
    const newEntries = storyEntries.map(entry => (entry.id === entryId ? { ...entry, noAi: noAi || undefined } : entry))
    setStoryEntries(newEntries)
    persistStory(newEntries)
  }

  /** Ruční korekce hrané scény (🩹): korektor opraví repliky a opravy se rovnou uloží; výsledek hlásí pruh nad vstupem */
  const [sceneCorrection, setSceneCorrection] = useState<{ sceneId: string; busy: boolean; message: string; error?: boolean } | null>(null)
  const storyEntriesRef = useRef(storyEntries)
  useEffect(() => { storyEntriesRef.current = storyEntries })
  /** Editor prózy aktuální scény – vkládání textu od generátorů modulů */
  const proseEditorRef = useRef<ProseEditorHandle>(null)
  const handleCorrectScene = async () => {
    const sceneId = currentSceneId
    if (!sceneId || sceneCorrection?.busy) return
    const targets = storyEntries.filter(e => !e.kind && !e.noAi && e.text.trim())
    if (targets.length === 0) {
      setSceneCorrection({ sceneId, busy: false, message: 'Scéna zatím nemá žádný text k opravě.' })
      return
    }
    setSceneCorrection({ sceneId, busy: true, message: `Korektor opravuje ${targets.length} ${targets.length === 1 ? 'repliku' : targets.length < 5 ? 'repliky' : 'replik'}…` })
    try {
      const result = await api.correctScene(gameName, sceneId, targets.map(e => ({ text: e.text, label: e.character?.name ?? narratorLabel })))
      if (currentSceneIdRef.current !== sceneId) return
      const fixes = new Map<string, { original: string; corrected: string }>()
      targets.forEach((e, i) => {
        const corrected = result.blocks[i]
        if (corrected !== undefined && corrected !== e.text) fixes.set(e.id, { original: e.text, corrected })
      })
      // Repliky upravené během korekce se přeskočí (opravuje se jen text, který korektor dostal)
      let changed = 0
      const next = storyEntriesRef.current.map(e => {
        const fix = fixes.get(e.id)
        if (!fix || e.text !== fix.original) return e
        changed++
        return { ...e, text: fix.corrected }
      })
      if (changed > 0) {
        setStoryEntries(next)
        await persistStory(next)
        emitEntriesWritten(next.filter(e => fixes.get(e.id)?.corrected === e.text).map(e => e.id), 'edited', 'ai')
      }
      const failed = result.failed > 0 ? ` ${result.failed} ${result.failed === 1 ? 'replika se nepodařila' : result.failed < 5 ? 'repliky se nepodařily' : 'replik se nepodařilo'} opravit: ${result.errors.join(' · ')}` : ''
      setSceneCorrection({
        sceneId,
        busy: false,
        error: result.failed > 0,
        message: `${changed > 0 ? `Opraveno ${changed} z ${targets.length} replik.` : 'Korektor nenašel nic k opravě.'}${failed}`,
      })
    } catch (error) {
      setSceneCorrection({ sceneId, busy: false, error: true, message: error instanceof Error ? error.message : 'Korekce selhala.' })
    }
  }

  /** Změna mluvčího záznamu (klik na jméno nad textem) – na postavu scény nebo vypravěče kampaně */
  const handleEntrySpeakerChange = (entryId: string, speaker: { characterId: string } | { narrator: true }) => {
    const character = 'characterId' in speaker ? characters.find(c => c.id === speaker.characterId) ?? null : null
    if ('characterId' in speaker && !character) return
    const newEntries = storyEntries.map(entry => (entry.id === entryId ? { ...entry, character } : entry))
    setStoryEntries(newEntries)
    persistStory(newEntries)
  }

  const handlePortraitClick = (image: string, characterName: string) => {
    setSelectedPortrait({ image, character: characterName })
  }

  /** Otevře (nebo přenese nahoru) plovoucí okno s portrétem postavy (nebo s pozadím při `BACKGROUND_FLOAT_ID`) */
  const handlePortraitFloat = (characterId: string) => {
    setFloatingPortraitIds(prev => [...prev.filter(id => id !== characterId), characterId])
  }
  const floatingPortraits = useMemo(
    () => floatingPortraitIds
      .map(id => {
        if (id === BACKGROUND_FLOAT_ID) {
          return displayBackground ? { id, image: displayBackground, name: currentScene ? `Pozadí – ${currentScene.title}` : 'Pozadí' } : null
        }
        const c = characters.find(ch => ch.id === id)
        if (!c?.image) return null
        const display = toDisplay(c)
        return display.image ? { id, image: display.image, name: display.name } : null
      })
      .filter((c): c is { id: string; image: string; name: string } => c !== null),
    [floatingPortraitIds, characters, toDisplay, displayBackground, currentScene]
  )

  /** Uloží portrét vypravěče kampaně (null = odebrat) */
  const handleNarratorPortrait = async (image: string | null) => {
    const ref = image ? await api.storeImage(gameName, 'narrator', image, narratorLabel) : null
    setNarrator(await api.updateNarrator(gameName, { image: ref }))
  }

  /** Po uložení scény uloží i sekce modulů ve formuláři (chyba nezastaví zavření dialogu, jen se ohlásí) a dá vědět modulům */
  const submitModuleForms = async (formHost: typeof sceneFormHost, sceneId: string) => {
    const errors = await formHost.submit(sceneId)
    if (errors.length) setModuleNotice({ message: `Data modulů se nepodařilo uložit: ${errors.join('; ')}`, kind: 'error' })
    moduleRuntime.emit('scene.saved', { sceneId })
  }

  /** Přepne ztmavení pozadí aktuální scény (optimisticky, pak PATCH scény) */
  const handleDarkBackgroundChange = async (value: boolean) => {
    if (!currentScene) return
    setScenes(prev => prev.map(s => (s.id === currentScene.id ? { ...s, darkBackground: value } : s)))
    try {
      const saved = await api.updateScene(gameName, currentScene.id, { title: currentScene.title, darkBackground: value })
      setScenes(prev => prev.map(s => (s.id === saved.id ? saved : s)))
    } catch (error) {
      setScenes(prev => prev.map(s => (s.id === currentScene.id ? { ...s, darkBackground: !value } : s)))
      setLoadError(error instanceof Error ? error.message : 'Ztmavení pozadí se nepodařilo uložit.')
    }
  }
  const handleRulesSave = async (values: RulesFormValues) => {
    const next: GameSettings = { ...currentSettings, rules: values.rules }
    await api.saveSetup(gameName, next)
    lastSavedSetupRef.current = JSON.stringify(next)
    setRules(values.rules)
  }
  /** Nastavení kampaně (⚙️) – uloží se hned */
  const handleCampaignSettingsSave = async (values: CampaignSettingsValues) => {
    const next: GameSettings = { ...currentSettings, narratorName: values.narratorName, preferences: values.preferences }
    await api.saveSetup(gameName, next)
    lastSavedSetupRef.current = JSON.stringify(next)
    setCampaignNarrator(values.narratorName)
    setPreferences(values.preferences)
    if (values.narratorImage !== undefined) await handleNarratorPortrait(values.narratorImage)
  }

  const handleExportMarkdown = () =>
    // Próza: souvislý text scény (bez obrázků) místo replik
    isProse
      ? proseToPlainMarkdown(proseDoc?.sceneId === currentSceneId ? proseDoc.doc : null)
      : storyEntries
          // Prompty pro AI ani změny pozadí nejsou součást příběhu
          .filter(entry => !entry.kind)
          // U víceřádkového markdownu začíná text na novém řádku pod jménem mluvčího
          .map(entry => `**${entry.character ? entry.character.nickname : narratorLabel}**:${entry.markdown ? '\n' : ' '}${entry.text}`)
          .join('\n\n')

  /**
   * Export hry do jednoho textového .md souboru (čerstvá data z vaultu); `selectedSceneIds` = jen vybrané scény jako kontext,
   * `extraNoteIds` = poznámkové listy, které hráč ručně přidal nad rámec výchozího výběru
   */
  const handleExportGame = async (selectedSceneIds?: string[], extraNoteIds: string[] = []): Promise<boolean> => {
    try {
      const detail = await api.getGame(gameName)
      // Sekce o kostkách/pravidlech stejná jako pro AI; při chybě (např. chybějící soubor promptu) se použije záložní text z FE
      const rulesPrompt = await api.getRulesPrompt(gameName).then(r => r.text).catch((error: unknown) => {
        console.warn('Nepodařilo se načíst prompt o pravidlech, export použije záložní text:', error)
        return undefined
      })
      const wanted = selectedSceneIds ? new Set(selectedSceneIds) : null
      const entriesByScene: Record<string, ApiStoryEntry[]> = {}
      const proseByScene: Record<string, ProseDoc | null> = {}
      // Obsah se načítá jen pro scény, které budou v exportu
      for (const scene of detail.scenes) {
        if (wanted && !wanted.has(scene.id)) continue
        if (scene.mode === 'prose') proseByScene[scene.id] = (await api.getSceneProse(gameName, scene.id)).doc
        else entriesByScene[scene.id] = await api.getSceneEntries(gameName, scene.id)
      }
      const isSelection = wanted !== null && detail.scenes.some(s => !wanted.has(s.id))
      // Poznámkové listy: připnuté k exportovaným scénám; když některá nemá žádný, přiloží se všechny
      const exportedScenes = detail.scenes.filter(s => !wanted || wanted.has(s.id))
      const { notes: defaultNotes, includeAll: notesIncludeAll } = defaultExportNotes(exportedScenes, detail.notes)
      // Ručně přidané listy (z dialogu exportu) nad rámec výchozího výběru
      const defaultNoteIds = new Set(defaultNotes.map(n => n.id))
      const extraIds = new Set(extraNoteIds.filter(id => !defaultNoteIds.has(id)))
      const exportNotes = detail.notes.filter(n => defaultNoteIds.has(n.id) || extraIds.has(n.id))
      const notesWithDocs = await Promise.all(
        exportNotes.map(async note => ({ note, doc: (await api.getNoteDoc(gameName, note.id)).doc, extra: extraIds.has(note.id) }))
      )
      const markdown = buildGameMarkdown({
        gameName: detail.meta.name,
        settings: { rules: detail.setup.rules, narratorName: detail.setup.narratorName },
        rulesPrompt,
        characters: detail.setup.characters,
        narrator: detail.setup.narrator,
        scenes: detail.scenes,
        selectedSceneIds,
        entriesByScene,
        proseByScene,
        locations: detail.locations,
        notes: notesWithDocs,
        notesIncludeAll,
      })
      downloadTextFile(exportFileName(detail.meta.name, isSelection), markdown)
      return true
    } catch (error) {
      console.error('Export hry selhal:', error)
      return false
    }
  }

  /** Znovu načte celou hru z vaultu (nastavení, postavy, scény i záznamy aktuální scény) – po změnách v Obsidianu */
  const reloadFromVault = async (): Promise<boolean> => {
    try {
      const [detail, loadedGraph] = await Promise.all([api.getGame(gameName), api.getGraph(gameName)])
      const scene = detail.scenes.find(s => s.id === currentSceneId) ?? detail.scenes[detail.scenes.length - 1] ?? null
      const stored = scene ? await api.getSceneEntries(gameName, scene.id) : []
      const resolved = resolveEntries(stored, detail.setup.characters)
      setCharacters(resolved.characters)
      setStoryEntries(resolved.entries)
      setScenes(detail.scenes)
      setLocations(detail.locations)
      setNotes(detail.notes)
      setGraph(loadedGraph)
      setCurrentSceneId(scene?.id ?? null)
      applySetup({ ...detail.setup, characters: resolved.characters })
      setVaultChanges(null)
      // obrázky mohly být přepsány v Obsidianu se stejným názvem
      api.bumpAssetVersion()
      if (!scene) setSceneModal({ mode: 'create' })
      moduleRuntime.emit('campaign.reloaded', {})
      moduleRuntime.emit('graph.changed', {})
      return true
    } catch (error) {
      console.error('Načtení z vaultu selhalo:', error)
      return false
    }
  }

  /** Přejmenování kampaně z nastavení kampaně (přejmenuje i složku ve vaultu); chyba se ukáže v dialogu */
  const handleRenameGame = async (newName: string) => {
    await api.renameGame(gameName, newName)
    navigate(`/story/${encodeURIComponent(newName)}`, { replace: true })
  }

  const handleClearStory = async (): Promise<boolean> => {
    if (!currentSceneId) return false
    try {
      await api.saveSceneEntries(gameName, currentSceneId, [])
      setStoryEntries([])
      setScenes(prev => prev.map(s => (s.id === currentSceneId ? { ...s, summaryStale: true, entryCount: 0, speakers: [] } : s)))
      return true
    } catch (error) {
      console.error('Vymazání scény selhalo:', error)
      return false
    }
  }

  const handleSelectScene = async (sceneId: string) => {
    if (sceneId === currentSceneId) return
    try {
      const stored = await api.getSceneEntries(gameName, sceneId)
      const resolved = resolveEntries(stored, characters)
      setCharacters(resolved.characters)
      setStoryEntries(resolved.entries)
      setCurrentSceneId(sceneId)
    } catch (error) {
      console.error('Načtení scény selhalo:', error)
    }
  }

  /** Nová scéna: je‑li ta právě hraná (poslední) ještě otevřená, napřed nabídne její ukončení (hlídá‑li to kampaň) */
  const handleCreateScene = () => {
    const playing = lastStoryScene(scenes)
    if (preferences.trackSceneEnd && playing && isOpenScene(playing)) setSceneEnd({ sceneId: playing.id, beforeCreate: true })
    else setSceneModal({ mode: 'create' })
  }
  const endingScene = sceneEnd ? scenes.find(s => s.id === sceneEnd.sceneId) ?? null : null

  /** Hromadné ukončení: starším neukončeným scénám (kromě právě hrané) nechá AI napsat shrnutí a rovnou ho uloží */
  const fillMissingSummaries = async () => {
    if (bulkSummary) return
    const missing = forgottenOpenScenes(scenes)
    if (missing.length === 0) return
    if (!window.confirm(`Ukončit ${missing.length === 1 ? '1 starší scénu' : `${missing.length} starších scén`}? AI jim napíše shrnutí a rovnou ho uloží (bez kontroly), scény se zpracují postupně.`)) return
    setSummaryError(null)
    let filled = 0
    let skipped = 0
    const failed: string[] = []
    try {
      for (const [i, scene] of missing.entries()) {
        setBulkSummary({ done: i, total: missing.length, title: scene.title })
        try {
          const { summary, title } = await api.summarizeScene(gameName, scene.id)
          // Scéna s výchozím názvem „Scéna N“ dostane název z nadpisu H1 prózy / od AI
          const saved = await api.updateScene(gameName, scene.id, { title: title ?? scene.title, summary })
          setScenes(prev => prev.map(s => (s.id === saved.id ? saved : s)))
          filled++
        } catch (error) {
          // 400 = scéna bez záznamů; 503 (bez klíče) nemá smysl zkoušet dál
          if (error instanceof api.ApiError && error.status === 400) { skipped++; continue }
          failed.push(scene.title)
          if (error instanceof api.ApiError && error.status === 503) {
            setSummaryError(error.message)
            return
          }
        }
      }
    } finally {
      setBulkSummary(null)
    }
    if (failed.length) setSummaryError(`Shrnutí se nepodařilo u scén: ${failed.join(', ')} (doplněno ${filled}, přeskočeno bez záznamů ${skipped}).`)
  }

  /** Submit dialogu scény: vytvoří/aktualizuje soubor scény a uloží její obrázek pod jejím názvem */
  const handleSceneSubmit = async (values: SceneFormValues) => {
    const editing = editingScene
    const base: SceneInput = {
      title: values.title,
      description: values.description,
      summary: values.summary,
      characters: values.characters,
      aiCharacters: values.aiCharacters,
      remoteCharacters: values.remoteCharacters,
      location: values.location,
      storylineId: values.storylineId,
      order: values.order,
      mode: values.mode,
      photoStory: values.photoStory,
      adult: values.adult,
      offStory: values.offStory,
      notes: values.notes,
      ...(values.aiPrompt !== undefined ? { aiPrompt: values.aiPrompt } : {}),
    }

    // Nejdřív scéna (kontrola duplicitního názvu), teprve pak obrázek pojmenovaný podle ní
    let saved = editing
      ? await api.updateScene(gameName, editing.id, { ...base, image: values.image === null ? null : undefined })
      : await api.createScene(gameName, base)

    if (values.image) {
      saved = await api.updateScene(gameName, saved.id, { ...base, image: await api.storeImage(gameName, 'scene', values.image, saved.title) })
    }

    // Vložení/přesun přečísluje i ostatní scény → načíst aktuální seznam z BE
    setScenes(await api.listScenes(gameName))
    markAddedToScene(editing ? saved.characters.filter(n => !editing.characters.includes(n)) : saved.characters)
    if (!editing) {
      setStoryEntries([])
      setCurrentSceneId(saved.id)
    }
    await submitModuleForms(sceneFormHost, saved.id)
  }

  const deleteScene = async (sceneId: string) => {
    await api.deleteScene(gameName, sceneId)
    // BE po smazání přečísluje následující scény
    const remaining = await api.listScenes(gameName)
    setScenes(remaining)
    if (sceneId === currentSceneId) {
      const fallback = remaining[remaining.length - 1]
      setCurrentSceneId(null)
      setStoryEntries([])
      if (fallback) await handleSelectScene(fallback.id)
    }
  }

  /** Z detailu entity přeskočit na jinou entitu (zavře aktuální dialog) */
  const closeEntityModals = () => { setGraphModal(null); setSceneModal(null) }
  const openGraphEntity = (entity: GraphEntity) => { closeEntityModals(); setGraphModal({ mode: 'edit', id: entity.id }) }
  const openScene = (scene: SceneMeta) => { closeEntityModals(); setSceneModal({ mode: 'edit', id: scene.id }) }

  // ---------- graf entit (docs/ARCHITECTURE_ENTITY_GRAPH.md §7) ----------

  /**
   * Po změně grafu: znovu načíst graf a s ním i to, co se v editoru odvozuje z entit (místa, scény – jejich místo
   * a linka, postavy – jména a sloučení). Dočasné postavy (bez souboru) zůstávají.
   */
  /** Hromadné přiřazení linky scénám (přehled scén) */
  const assignScenesStoryline = async (sceneIds: string[], storylineId: string | null) => {
    await api.setScenesStoryline(gameName, sceneIds, storylineId)
    await refreshGraph()
  }

  const refreshGraph = async () => {
    const [detail, loadedGraph] = await Promise.all([api.getGame(gameName), api.getGraph(gameName)])
    setGraph(loadedGraph)
    setLocations(detail.locations)
    setScenes(detail.scenes)
    setCharacters(prev => [...detail.setup.characters, ...prev.filter(c => isEphemeral(c) && !detail.setup.characters.some(d => d.name === c.name))])
    moduleRuntime.emit('graph.changed', {})
  }

  /** Jen graf – po změnách postav mimo graf (jméno, portrét, smazání); chyba se jen zaloguje */
  const refreshGraphSilently = () => api.getGraph(gameName).then(g => { setGraph(g); moduleRuntime.emit('graph.changed', {}) }).catch(error => console.error('Načtení grafu selhalo:', error))

  /** Nové místo z dialogu scény; vrací jeho název (scéna se na místo odkazuje názvem) */
  const createLocationFromSceneModal = async (name: string): Promise<string> => {
    await api.createGraphEntity(gameName, { kind: 'location', name })
    await refreshGraph()
    return name
  }

  /** Nová dějová linka z dialogu scény; vrací její id */
  const createStorylineFromSceneModal = async (name: string, parentId: string | null): Promise<string> => {
    const { entityId } = await api.createGraphEntity(gameName, { kind: 'storyline', name, parentId })
    if (!entityId) throw new Error('Dějovou linku se nepodařilo založit.')
    await refreshGraph()
    return entityId
  }

  // ---------- moduly (docs/ARCHITECTURE_MODULES.md §8) ----------

  /** Vypravěč kampaně pro moduly – jméno podle aktuálního (i dosud neuloženého) nastavení */
  const setupNarrator = useMemo<Narrator>(
    () => ({ id: narrator?.id ?? '', description: narrator?.description ?? '', image: narrator?.image ?? null, name: narratorLabel }),
    [narrator, narratorLabel]
  )
  const campaignSnapshot = useMemo<CampaignSnapshot>(() => ({
    gameName,
    setup: { ...currentSettings, characters, narrator: setupNarrator, modules },
    scenes,
    locations,
    currentScene,
    currentEntries: toApiEntries(storyEntries),
    currentProse: isProse && proseDoc?.sceneId === currentSceneId ? proseDoc.doc : null,
    graph,
    currentStorylineId: currentScene?.storylineId ?? null,
  }), [gameName, currentSettings, characters, setupNarrator, modules, scenes, locations, currentScene, storyEntries, isProse, proseDoc, currentSceneId, graph])

  useEffect(() => { moduleRuntime.emit('scene.changed', { sceneId: currentSceneId }) }, [moduleRuntime, currentSceneId])

  const moduleActions: Omit<CampaignActions, 'openPanel' | 'closePanel' | 'showGenerationRun'> = {
    reload: async () => {
      if (!(await reloadFromVault())) throw new Error('Kampaň se nepodařilo znovu načíst.')
    },
    notify: (message, kind = 'info') => setModuleNotice({ message, kind }),
    insertIntoScene: (content, options) => insertIntoScene(content, options),
    updateSceneEntry: (entryId, change) => updateSceneEntry(entryId, change),
    saveProse: async () => { if (isProse) await proseEditorRef.current?.save() },
    clearProseBlockIds: async () => { if (isProse) await proseEditorRef.current?.clearBlockIds() },
    truncateProse: async fromBlockId => (isProse && (await proseEditorRef.current?.truncateFrom(fromBlockId))) || false,
    openSceneEnd: async () => {
      if (!currentScene) throw new Error('Není otevřená žádná scéna.')
      if (isProse) await proseEditorRef.current?.save()
      setSceneEnd({ sceneId: currentScene.id, beforeCreate: false })
    },
    refreshGraph: () => refreshGraph(),
    revertGraphChange: async changeId => {
      const result = await api.revertGraphChange(gameName, changeId)
      await refreshGraph()
      return result
    },
    revertGraphRun: async runId => {
      const result = await api.revertGraphRun(gameName, runId)
      await refreshGraph()
      return result
    },
  }

  /** Vložení textu od generátoru modulu do aktuální scény (docs/ARCHITECTURE_AI_GENERATION.md §8.2) */
  const insertIntoScene = async (content: SceneInsert, options?: SceneInsertOptions): Promise<SceneInsertResult> => {
    const scene = currentScene
    if (!scene) throw new Error('Není otevřená žádná scéna.')
    if (scene.mode === 'prose') {
      if (!('markdown' in content)) throw new Error('Do prózy jde vložit jen souvislý text, ne repliky postav.')
      const editor = proseEditorRef.current
      if (!editor) throw new Error('Editor prózy není otevřený.')
      return { entryIds: [], blockIds: editor.insertMarkdown(content.markdown, options?.at) }
    }
    const items = ('markdown' in content ? [{ character: null, text: content.markdown }] : content.entries)
      .map(item => ({ ...item, text: item.text.trim() }))
      .filter(item => item.text)
    const now = Date.now()
    const newEntries = items.map((item, i): StoryEntry => {
      let character: Character | null = null
      if (item.character !== null) {
        character = scene.characters.includes(item.character) ? characters.find(c => c.name === item.character) ?? null : null
        if (!character) throw new Error(`Postava „${item.character}“ ve scéně není.`)
      }
      return {
        id: (now + i).toString(),
        character,
        text: item.text,
        timestamp: now,
        markdown: item.text.includes('\n') || undefined,
        ai: true,
        noAi: options?.noAi || undefined,
      }
    })
    if (newEntries.length === 0) return { entryIds: [], blockIds: [] }
    const next = [...storyEntriesRef.current, ...newEntries]
    setStoryEntries(next)
    await persistStory(next)
    emitEntriesWritten(newEntries.map(e => e.id), 'added', 'ai')
    return { entryIds: newEntries.map(e => e.id), blockIds: [] }
  }

  /** Nahrazení textu repliky textem od generátoru modulu (docs/ARCHITECTURE_AI_GENERATION.md §8.2) */
  const updateSceneEntry = async (entryId: string, change: { text: string }): Promise<void> => {
    const text = change.text.trim()
    if (!text) throw new Error('Nový text repliky je prázdný.')
    if (!currentScene || currentScene.mode === 'prose') throw new Error('Není otevřená žádná hraná scéna.')
    const entries = storyEntriesRef.current
    if (!entries.some(e => e.id === entryId && !e.kind)) throw new Error('Replika v aktuální scéně není.')
    const next = entries.map(entry =>
      entry.id === entryId ? { ...entry, text, markdown: text.includes('\n') || undefined, ai: true } : entry,
    )
    setStoryEntries(next)
    await persistStory(next)
    emitEntriesWritten([entryId], 'edited', 'ai')
  }

  /** Prázdný Enter v hrané scéně: akce prvního zapnutého modulu, který ji má; false = žádná */
  const handleEmptySubmit = (): boolean => {
    const sceneId = currentSceneId
    if (!sceneId) return false
    const action = moduleRuntime.emptySubmitAction(enabledClientModules(modules).map(m => m.manifest.id))
    if (!action) return false
    const fail = (error: unknown) => setModuleNotice({ message: `Akce modulu selhala: ${error instanceof Error ? error.message : String(error)}`, kind: 'error' })
    try {
      const result = action({ sceneId })
      if (result instanceof Promise) result.catch(fail)
    } catch (error) {
      fail(error)
    }
    return true
  }

  return (
    <ModuleHostProvider
      gameName={gameName}
      modules={modules}
      onModulesChange={setModules}
      snapshot={campaignSnapshot}
      actions={moduleActions}
      runtime={moduleRuntime}
    >
    {/* Aplikace je jinak vycentrovaný sloupec (#root má pevnou šířku) – interaktivní pohled zabírá celé okno prohlížeče */}
    <div className={`flex flex-col bg-black ${interactiveView ? 'fixed inset-0 z-30' : 'h-screen relative'}`}>
      {/* Pozadí celé aplikace; v interaktivním pohledu samostatný prohlížeč obrázku vlevo vedle sloupce se scénou (zvětšení kolečkem, posun tažením) */}
      {interactiveView ? (
        <InteractiveBackdrop
          image={interactiveViewImage}
          textWidth={interactiveTextWidth}
          onTextWidthChange={setInteractiveTextWidth}
          hint={photoStory ? undefined : isProse ? (preferences.interactiveAutoProseImage ? 'Obrázek z textu, ke kterému doscrolluješ, se zobrazí tady.' : 'Klikni na obrázek v textu – zobrazí se tady.') : undefined}
          frame={photoStory && gallerySource ? picture => (
            <SceneGallery
              key={photoStory.id}
              {...gallerySource}
              onExit={() => setInteractive(false)}
            >
              {picture}
            </SceneGallery>
          ) : undefined}
        />
      ) : (
      <div
        className={`absolute inset-0 bg-no-repeat bg-center bg-cover pointer-events-none transition-[background-image] duration-700 ${darkBackground ? 'opacity-40' : 'opacity-90'}`}
        style={{
          backgroundImage: displayBackground
            ? `url('${displayBackground}')`
            : `url('data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 600"><rect fill="%23222" width="1200" height="600"/></svg>')`,
        }}
      />
      )}

      {/* Horní pás s postavami (v interaktivním pohledu skrytý – obrázek má celou výšku) */}
      {!interactiveView && (
      <CharacterBar
        onToggleInteractive={currentScene ? () => setInteractive(true) : undefined}
        characters={displayCharacters}
        showShortcutNumbers={showShortcutNumbers}
        onAddCharacter={handleAddCharacter}
        onCharacterClick={(id) => setCharacterModal({ mode: 'edit', id })}
        onPortraitClick={handlePortraitClick}
        onPortraitFloat={handlePortraitFloat}
        onCharacterImageDrop={handleCharacterImageDrop}
        onCharacterRemoveFromScene={(id) => void removeCharacterFromCurrentScene(id).catch(error => console.error('Odebrání postavy ze scény selhalo:', error))}
        onCharacterToggleRemote={(id) => void toggleCharacterRemote(id).catch(error => console.error('Přepnutí postavy na dálku selhalo:', error))}
        offerRemote={preferences.remoteCharacters}
        onExportMarkdown={handleExportMarkdown}
        onExportGame={() => setShowExportModal(true)}
        onOpenCampaignSettings={() => setShowCampaignSettings(true)}
        onOpenAiProviders={() => setShowAiProvidersModal(true)}
        onOpenBackground={currentScene ? () => setSceneBackgroundOpen(true) : undefined}
        onOpenImageLibrary={() => setImageLibraryOpen(true)}
        onOpenSoundLibrary={() => setSoundLibraryOpen(true)}
        onOpenSession={() => setShowSessionModal(true)}
        sessionRunning={sessionTimer.running}
        sessionPaused={!sessionTimer.running && sessionTimer.elapsed > 0}
        onToggleGraph={() => setGraphDialog(p => (p ? null : 'storyline'))}
        graphOpen={graphDialog !== null}
        onOpenGraphMap={() => setGraphMapOpen(true)}
        onClearStory={handleClearStory}
        onImportTranscript={currentSceneId ? () => setShowImportModal(true) : undefined}
        onShowBackground={() => {
          if (displayBackground) {
            setSelectedPortrait({ image: displayBackground, character: 'Pozadí' })
          }
        }}
        onFloatBackground={displayBackground ? () => handlePortraitFloat(BACKGROUND_FLOAT_ID) : undefined}
        onToggleNotesInPlace={() => { setShowNotesInPlace(v => !v); setShowNotesFloating(false) }}
        notesInPlaceOpen={showNotesInPlace}
        onToggleNotesFloating={() => { setShowNotesFloating(v => !v); setShowNotesInPlace(false) }}
        notesFloatingOpen={showNotesFloating}
      />
      )}

      {!interactiveView && (
      <SceneBar
        scenes={scenes}
        currentSceneId={currentSceneId}
        onSelect={handleSelectScene}
        onCreate={handleCreateScene}
        onEdit={(id) => setSceneModal({ mode: 'edit', id })}
        onEnd={preferences.trackSceneEnd ? (id) => setSceneEnd({ sceneId: id, beforeCreate: false }) : undefined}
        onShowSummaries={() => setShowSceneSummaries(true)}
        onFillSummaries={preferences.trackSceneEnd ? fillMissingSummaries : undefined}
        summaryProgress={bulkSummary}
        trackSceneEnd={preferences.trackSceneEnd}
        onImagePrompt={() => setShowImagePrompt(true)}
        storylines={storylines}
        onAddEntity={() => setSceneEntityOpen(true)}
      />
      )}

      {loadError && (
        <div className="relative z-10 mx-4 mt-2 px-4 py-2 rounded-lg bg-red-900/70 border border-red-500 text-sm text-red-100">
          {loadError}
        </div>
      )}

      {/* Hláška modulu (notify) */}
      {moduleNotice && (
        <div
          className={`relative z-10 mx-4 mt-2 px-4 py-2 rounded-lg border text-sm flex items-center gap-3 ${
            moduleNotice.kind === 'error' ? 'bg-red-900/70 border-red-500 text-red-100' : 'bg-black/70 border-[var(--accent)]/60 text-[var(--text)]'
          }`}
        >
          <span className="flex-1">🧩 {moduleNotice.message}</span>
          <button type="button" onClick={() => setModuleNotice(null)} title="Skrýt" className="px-2 py-1 rounded-md border border-current/40 hover:border-current transition-colors">
            ✕
          </button>
        </div>
      )}

      {/* Soubory hry se změnily mimo aplikaci (Obsidian, průzkumník…) */}
      {vaultChanges && (
        <div
          className="relative z-10 mx-4 mt-2 px-4 py-2 rounded-lg bg-amber-900/70 border border-amber-500 text-sm text-amber-100 flex items-center gap-3"
          title={vaultChanges.join('\n')}
        >
          <span className="flex-1">
            Došlo ke změně v souborech hry ve vaultu ({vaultChanges.length}{' '}
            {vaultChanges.length === 1 ? 'soubor' : vaultChanges.length < 5 ? 'soubory' : 'souborů'}). Neuložené úpravy v aplikaci se načtením přepíšou.
          </span>
          <button
            type="button"
            onClick={() => void reloadFromVault()}
            className="px-3 py-1 rounded-md bg-amber-500 text-black font-semibold hover:opacity-80 transition-opacity"
          >
            Načíst aktuální stav
          </button>
          <button
            type="button"
            onClick={() => setVaultChanges(null)}
            title="Skrýt upozornění"
            className="px-2 py-1 rounded-md border border-amber-400/60 hover:border-amber-300 transition-colors"
          >
            ✕
          </button>
        </div>
      )}

      {/* Panel příběhu; v interaktivním pohledu sloupec vpravo bez obrázku pod textem (šířku mění předěl v InteractiveBackdrop) */}
      <div
        className={`flex-1 flex overflow-hidden relative ${interactiveView ? 'bg-black border-l border-[var(--accent)]/40' : ''}`}
        style={interactiveView ? { marginLeft: `calc(100% - ${interactiveTextWidth}px)` } : undefined}
      >
        {/* Obsah */}
        <div className="relative flex-1 min-w-0 flex flex-col">
          {showNotesInPlace ? (
            <NotesView variant="inplace" {...notesViewProps} />
          ) : isProse && currentScene ? (
            <>
            <ProseEditor
              ref={proseEditorRef}
              game={gameName}
              sceneId={currentScene.id}
              doc={proseDoc?.sceneId === currentScene.id ? proseDoc.doc : undefined}
              background={currentScene.proseBackground}
              font={currentScene.proseFont}
              fontPresets={proseFonts}
              onSave={handleProseSave}
              onUploadImage={handleProseUploadImage}
              onBackgroundChange={handleProseBackgroundChange}
              onFontChange={font => handleProseAppearance({ proseFont: font })}
              onFontPresetsChange={handleProseFontPresets}
              onLibraryChanged={handleProseLibraryChanged}
              aiPrompts={currentScene.prosePrompts}
              onGenerateAi={handleProseAi}
              onDeleteAiPrompt={handleProseDeletePrompt}
              onShowAiRuns={() => setProseRuns({ sceneId: currentScene.id, runId: null })}
              onCorrect={blocks => api.correctScene(gameName, currentScene.id, blocks)}
              speakers={[narratorLabel, ...displayCharacters.map(c => c.nickname)]}
              onToggleInteractive={() => setInteractive(v => !v)}
              interactive={interactiveView}
              onImageClick={url => setInteractiveImage({ sceneId: currentScene.id, url })}
              onVisibleImageChange={preferences.interactiveAutoProseImage && !photoStory ? url => setInteractiveImage(url ? { sceneId: currentScene.id, url } : null) : undefined}
              imageIcons={preferences.interactiveProseImageIcons}
              shownImage={interactiveViewImage}
              onImageIconsChange={icons => setPreferences(prev => ({ ...prev, interactiveProseImageIcons: icons }))}
              soundsEnabled
              imageIconLayout
              moduleBlocks
              toolbarEnd={<ModuleSlot name="scene.proseToolbar" sceneId={currentScene.id} />}
              pageEnd={<ModuleSlot name="scene.proseEnd" sceneId={currentScene.id} />}
              aside={!interactiveView && photoStory && gallerySource ? <SceneGalleryColumn key={photoStory.id} {...gallerySource} /> : undefined}
              blockBadges={blockId => <ModuleSlot name="scene.proseBlockBadges" sceneId={currentScene.id} blockId={blockId} />}
              className={interactiveView ? 'flex-1 min-h-0 flex flex-col overflow-hidden' : undefined}
            />
            {/* Panely modulů ukotvené k próze */}
            <ModuleSlot name="scene.proseDock" sceneId={currentScene.id} />
            </>
          ) : (
          <>
          <StoryPanel
            entries={displayEntries}
            onPortraitClick={handlePortraitClick}
            onEntryDelete={entryId => deleteEntries([entryId])}
            entryPicker={bulkDelete.picker}
            onEntryEdit={handleEntryEdit}
            onEntryNoAiChange={handleEntryNoAiChange}
            speakerOptions={{ characters: displayCharacters }}
            narratorName={narratorLabel}
            onEntrySpeakerChange={handleEntrySpeakerChange}
            darkenEntries={!darkBackground}
            onActiveBackgroundChange={setActiveBackgroundId}
            onBackgroundEntryClick={id => setBackgroundEntryModal({ mode: 'edit', id })}
            onBackgroundImageClick={autoBackground ? undefined : handleBackgroundImageClick}
            shownBackgroundId={shownBackgroundId}
            onBackgroundClick={displayBackground ? () => setSelectedPortrait({ image: displayBackground, character: 'Pozadí' }) : undefined}
            entryActions={currentSceneId ? entryId => <ModuleSlot name="scene.entryActions" sceneId={currentSceneId} entryId={entryId} /> : undefined}
            entryBadges={currentSceneId ? entryId => <ModuleSlot name="scene.entryBadges" sceneId={currentSceneId} entryId={entryId} /> : undefined}
          />
          {/* Panely modulů ukotvené ke scéně */}
          {/* Při hromadném mazání jen skryté – výběr replik patří mazání, stav modulů zůstane */}
          <div className={bulkDelete.open ? 'hidden' : 'contents'}>
            {currentSceneId && <ModuleSlot name="scene.dock" sceneId={currentSceneId} />}
          </div>
          {bulkDelete.open && (
            <BulkDeletePanel
              bulk={bulkDelete}
              onDelete={entryIds => {
                deleteEntries(entryIds)
                bulkDelete.close()
              }}
            />
          )}
          {/* Hromadné doplňování shrnutí: chyba */}
          {summaryError && (
            <div className="flex-shrink-0 mx-4 mb-2 px-4 py-2 rounded-lg border text-sm flex items-center gap-3 bg-red-900/70 border-red-500 text-red-100">
              <span className="flex-1">🤖 Shrnutí: {summaryError}</span>
              <button type="button" onClick={() => setSummaryError(null)} title="Skrýt" className="px-2 py-1 rounded-md border border-red-300/60 hover:border-red-200 transition-colors">
                ✕
              </button>
            </div>
          )}
          {/* Ruční korekce scény (🩹): průběh / výsledek */}
          {sceneCorrection && sceneCorrection.sceneId === currentSceneId && (
            <div
              className={`flex-shrink-0 mx-4 mb-2 px-4 py-2 rounded-lg border text-sm flex items-center gap-3 ${
                sceneCorrection.error ? 'bg-red-900/70 border-red-500 text-red-100' : 'bg-emerald-950/80 border-emerald-500 text-emerald-100'
              }`}
            >
              <span className={`flex-1 ${sceneCorrection.busy ? 'animate-pulse' : ''}`}>🩹 {sceneCorrection.message}</span>
              {!sceneCorrection.busy && (
                <button type="button" onClick={() => setSceneCorrection(null)} title="Skrýt" className="px-2 py-1 rounded-md border border-current/40 hover:border-current transition-colors">
                  ✕
                </button>
              )}
            </div>
          )}
          <InputArea
            sceneId={currentSceneId}
            characters={displayCharacters}
            showShortcutNumbers={showShortcutNumbers}
            narratorName={narratorLabel}
            onAddEntry={handleAddEntry}
            onEmptySubmit={handleEmptySubmit}
            darkBackground={darkBackground}
            onDarkBackgroundChange={currentScene ? value => void handleDarkBackgroundChange(value) : undefined}
            onOpenBackground={currentScene ? () => setSceneBackgroundOpen(true) : undefined}
            onInsertBackground={currentScene ? () => setBackgroundEntryModal({ mode: 'create' }) : undefined}
            onToggleInteractive={currentScene ? () => setInteractive(v => !v) : undefined}
            interactive={interactiveView}
            onCorrectScene={currentScene ? () => void handleCorrectScene() : undefined}
            correctionBusy={!!sceneCorrection?.busy && sceneCorrection.sceneId === currentSceneId}
            onToggleBulkDelete={currentScene ? bulkDelete.toggle : undefined}
            bulkDeleteOpen={bulkDelete.open}
          />
          </>
          )}
        </div>

        {/* Prohlížeč grafu entit kampaně (dialog) */}
        {graphDialog && (
          <GraphDialog
            tab={graphDialog}
            onTabChange={setGraphDialog}
            counts={{
              storyline: storylines.length,
              character: graph.entities.filter(e => e.kind === 'character').length,
              location: graph.entities.filter(e => e.kind === 'location').length,
              other: graph.entities.filter(e => e.kind === 'other').length,
            }}
            onClose={() => setGraphDialog(null)}
            escapeActive={!graphModal && !sceneModal && !characterModal && !graphHistoryOpen}
          >
            <GraphPanel
              key={graphDialog}
              kind={graphDialog}
              graph={graph}
              scenes={scenes}
              currentStorylineId={activeStorylineId}
              imageUrl={graphEntityImage}
              onOpen={openGraphEntity}
              onCreate={(kind) => setGraphModal({ mode: 'create', kind })}
              onHistory={() => setGraphHistoryOpen(true)}
              onMap={() => setGraphMapOpen(true)}
            />
          </GraphDialog>
        )}
      </div>

      {/* Plovoucí okna s portréty */}
      {floatingPortraits.map((c, i) => (
        <FloatingPortrait
          key={c.id}
          image={c.image}
          name={c.name}
          index={i}
          active={i === floatingPortraits.length - 1}
          onFocus={() => setFloatingPortraitIds(prev => (prev[prev.length - 1] === c.id ? prev : [...prev.filter(id => id !== c.id), c.id]))}
          onClose={() => setFloatingPortraitIds(prev => prev.filter(id => id !== c.id))}
          onFullscreen={() => handlePortraitClick(c.image, c.name)}
        />
      ))}

      {/* Poznámkové listy v plovoucím okně (na širokém monitoru vpravo od scény) */}
      {showNotesFloating && (
        <FloatingWindow
          title="📝 Poznámky"
          defaultBox={notesFloatingDefaultBox()}
          minWidth={360}
          minHeight={260}
          onClose={() => setShowNotesFloating(false)}
        >
          <NotesView variant="floating" {...notesViewProps} />
        </FloatingWindow>
      )}

      {/* Hromadné připnutí poznámkových listů ke scénám */}
      {showNotesPinModal && (
        <NotesPinModal
          scenes={scenes}
          notes={notes}
          currentSceneId={currentSceneId}
          onSave={handleBulkPinNotes}
          onClose={() => setShowNotesPinModal(false)}
        />
      )}

      {/* Portrait Modal */}
      {selectedPortrait && (
        <PortraitModal
          image={selectedPortrait.image}
          character={selectedPortrait.character}
          onClose={() => setSelectedPortrait(null)}
        />
      )}

      {/* Herní sezení: stopky, hodnocení, historie */}
      {showSessionModal && (
        <SessionModal game={gameName} timer={sessionTimer} scenes={scenes} currentSceneId={currentSceneId} onClose={() => setShowSessionModal(false)} />
      )}

      {/* Stopky při načtení kampaně běží déle než hodinu → rozdělit čas na hraní a pauzu (nad dialogem sezení) */}
      {sessionTimer.overrun && (
        <SessionOverrunDialog
          key={sessionTimer.overrun.since}
          overrun={sessionTimer.overrun}
          onResolve={(keepMs, resume) => sessionTimer.overrun && sessionTimer.resolveOverrun(sessionTimer.overrun, keepMs, resume)}
          onKeepAll={sessionTimer.dismissOverrun}
        />
      )}

      {/* Nastavení kampaně – přehled všeho, co se ukládá pro celou kampaň; pravidla a AI se otevírají nad ním */}
      {showCampaignSettings && (
        <CampaignSettingsModal
          gameName={gameName}
          onRename={handleRenameGame}
          narratorImageUrl={assetUrl(gameName, narratorImage, assetVersion)}
          settings={currentSettings}
          backgroundImageUrl={assetUrl(gameName, backgroundImage, assetVersion)}
          onSubmit={handleCampaignSettingsSave}
          onOpenRules={() => setShowRulesModal(true)}
          onOpenAi={() => setShowAiProvidersModal(true)}
          covered={showRulesModal || showAiProvidersModal}
          onClose={() => setShowCampaignSettings(false)}
        />
      )}

      {/* Pravidla pod příběhem – uloží se hned (ne přes debounce autosave), aby zavření dialogu potvrdilo zápis */}
      {showAiProvidersModal && <AiSettingsModal game={gameName} scene={currentScene ? { id: currentScene.id, title: currentScene.title } : null} onClose={() => setShowAiProvidersModal(false)} />}

      {showRulesModal && (
        <RulesModal
          rules={rules}
          onSubmit={handleRulesSave}
          onClose={() => setShowRulesModal(false)}
        />
      )}

      {/* Export hry do Markdownu – výběr scén, jejichž obsah půjde do souboru */}
      {showExportModal && (
        <ExportGameModal
          scenes={scenes}
          notes={notes}
          currentSceneId={currentSceneId}
          onExport={handleExportGame}
          onClose={() => setShowExportModal(false)}
        />
      )}

      {/* Import odehraného přepisu (Notion…) do aktuální scény */}
      {showImportModal && currentScene && (
        <ImportTranscriptModal
          sceneTitle={currentScene.title}
          onImport={handleImportTranscript}
          onClose={() => setShowImportModal(false)}
        />
      )}

      {/* Vytvoření / úprava postavy */}
      {characterModal && (
        <CharacterModal
          key={characterModal.mode === 'edit' ? characterModal.id : 'new'}
          game={gameName}
          onLibraryChanged={handleProseLibraryChanged}
          character={editingCharacter}
          image={editingCharacter ? assetUrl(gameName, editingCharacter.image, assetVersion) : null}
          onSubmit={async (values) => { await handleCharacterSubmit(values); void refreshGraphSilently() }}
          onDelete={editingCharacter ? async () => { await deleteCharacter(editingCharacter.id); void refreshGraphSilently() } : undefined}
          onClose={() => setCharacterModal(null)}
          moduleSlot={{ form: characterFormHost.form, entityId: editingCharacter && !isEphemeral(editingCharacter) ? editingCharacter.id : null }}
        />
      )}
      {/* Výběr postav aktuální scény („+“ v pásu postav) */}
      {characterPickerOpen && currentScene && (
        <CharacterPickerModal
          game={gameName}
          title={`Postavy ve scéně „${currentScene.title}“`}
          allCharacters={sceneCharacterOptions}
          selected={currentScene.characters}
          priorityNames={storylineCharacterNames(graph, currentScene.storylineId)}
          onConfirm={handleCharacterPickerConfirm}
          onCreateCharacter={createCharacterFromSceneModal}
          onClose={() => setCharacterPickerOpen(false)}
        />
      )}
      {graphMapOpen && (
        <GraphMapModal
          game={gameName}
          graph={graph}
          scenes={scenes}
          currentStorylineId={activeStorylineId}
          currentSceneId={currentSceneId}
          imageUrl={graphEntityImage}
          sceneImageUrl={(scene) => assetUrl(gameName, scene.image, assetVersion)}
          onOpenEntity={openGraphEntity}
          onOpenScene={(scene) => { setGraphMapOpen(false); setGraphDialog(null); void handleSelectScene(scene.id) }}
          onChanged={refreshGraph}
          escapeActive={!graphModal && !sceneModal && !characterModal}
          onClose={() => setGraphMapOpen(false)}
        />
      )}
      {graphHistoryOpen && (
        <GraphHistoryModal game={gameName} graph={graph} scenes={scenes} onChanged={refreshGraph} onClose={() => setGraphHistoryOpen(false)} />
      )}
      {/* Detail / založení entity grafu */}
      {graphModal && (graphModal.mode === 'create' || editingGraphEntity) && (
        <GraphEntityModal
          key={graphModal.mode === 'edit' ? graphModal.id : `new-${graphModal.kind}-${graphModal.parentId ?? ''}`}
          game={gameName}
          graph={graph}
          scenes={scenes}
          entity={editingGraphEntity}
          createKind={graphModal.mode === 'create' ? graphModal.kind : editingGraphEntity!.kind}
          createParentId={graphModal.mode === 'create' ? graphModal.parentId ?? null : null}
          imageUrl={graphEntityImage}
          currentStorylineId={activeStorylineId}
          onChanged={refreshGraph}
          onCreated={(id) => setGraphModal({ mode: 'edit', id })}
          onOpenEntity={openGraphEntity}
          onOpenScene={openScene}
          onCreateChild={(parent) => setGraphModal({ mode: 'create', kind: parent.kind, parentId: parent.id })}
          onEditCharacter={(id) => { setGraphModal(null); setCharacterModal({ mode: 'edit', id }) }}
          moduleForm={graphFormHost}
          onModuleErrors={(errors) => setModuleNotice({ message: `Data modulů se nepodařilo uložit: ${errors.join('; ')}`, kind: 'error' })}
          onClose={() => setGraphModal(null)}
        />
      )}
      {/* Entita do scény (🧩 v pásu scény) */}
      {sceneEntityOpen && currentScene && (
        <SceneEntityModal game={gameName} graph={graph} scene={currentScene} onChanged={refreshGraph} onClose={() => setSceneEntityOpen(false)} />
      )}
      {/* Přehled shrnutí všech scén (📚 v pásu scén); úprava scény se otevře nad ním */}
      {showSceneSummaries && (
        <SceneSummariesModal
          scenes={scenes}
          currentSceneId={currentSceneId}
          onOpenScene={handleSelectScene}
          onEditScene={(id) => setSceneModal({ mode: 'edit', id })}
          storylines={storylines}
          onAssignStoryline={assignScenesStoryline}
          suspended={sceneModal !== null}
          trackSceneEnd={preferences.trackSceneEnd}
          onClose={() => setShowSceneSummaries(false)}
        />
      )}
      {/* Stopa AI prózy: historie běhů scény → jeden běh (co odešlo AI a co přišlo zpět) */}
      {proseRuns && (
        <GenerationRunsModal
          game={gameName}
          sceneId={proseRuns.sceneId}
          onOpenRun={runId => setProseRuns(prev => (prev ? { ...prev, runId } : prev))}
          onClose={() => setProseRuns(null)}
        />
      )}
      {proseRuns?.runId && (
        <GenerationRunModal
          key={proseRuns.runId}
          game={gameName}
          runId={proseRuns.runId}
          onClose={() => setProseRuns(prev => (prev ? { ...prev, runId: null } : prev))}
        />
      )}
      {/* Příprava promptu obrázku pro Midjourney (🎨 v pásu scén) */}
      {showImagePrompt && currentScene && (
        <ImagePromptModal
          gameName={gameName}
          scene={currentScene}
          previousScene={previousSceneWithSummary(scenes, currentScene)}
          initialRequest={imagePromptRequest}
          onRequestChange={setImagePromptRequest}
          onClose={() => setShowImagePrompt(false)}
        />
      )}
      {sceneEnd && endingScene && (
        <SceneEndModal
          key={endingScene.id}
          game={gameName}
          scene={endingScene}
          beforeCreate={sceneEnd.beforeCreate}
          onEnded={saved => {
            setScenes(prev => prev.map(s => (s.id === saved.id ? saved : s)))
            setSceneEnd(null)
            if (sceneEnd.beforeCreate) setSceneModal({ mode: 'create' })
          }}
          onSkip={() => { setSceneEnd(null); setSceneModal({ mode: 'create' }) }}
          onClose={() => setSceneEnd(null)}
        />
      )}
      {/* Vytvoření / úprava scény; bez scén je dialog povinný */}
      {sceneModal && (
        <SceneModal
          key={sceneModal.mode === 'edit' ? sceneModal.id : 'new'}
          moduleForm={sceneFormHost.form}
          game={gameName}
          onLibraryChanged={handleProseLibraryChanged}
          scene={editingScene}
          scenes={scenes}
          image={editingScene ? assetUrl(gameName, editingScene.image, assetVersion) : null}
          defaultMode={scenes.length > 0 ? scenes[scenes.length - 1].mode : 'play'}
          defaultPhotoStory={scenes.length > 0 && scenes[scenes.length - 1].photoStory}
          defaultAdult={preferences.newSceneAdult}
          offerRemote={preferences.remoteCharacters}
          defaultTitle={`Scéna ${scenes.length + 1}`}
          defaultCharacters={scenes.length > 0 ? scenes[scenes.length - 1].characters : sceneCharacterOptions.map(c => c.name)}
          defaultAiCharacters={scenes.length > 0 ? scenes[scenes.length - 1].aiCharacters.filter(n => !characters.some(c => c.name === n && c.player)) : []}
          defaultLocation={scenes.length > 0 ? scenes[scenes.length - 1].location : null}
          allCharacters={sceneCharacterOptions}
          allLocations={locations}
          onCreateLocation={createLocationFromSceneModal}
          storylines={storylines}
          onCreateStoryline={createStorylineFromSceneModal}
          defaultStorylineId={newSceneStorylineId}
          storylineCharacters={(id) => storylineCharacterNames(graph, id)}
          allNotes={notes}
          defaultNotes={scenes.length > 0 ? scenes[scenes.length - 1].notes : []}
          required={scenes.length === 0}
          onSubmit={handleSceneSubmit}
          onCreateCharacter={createCharacterFromSceneModal}
          onSummarize={editingScene ? () => api.summarizeScene(gameName, editingScene.id) : undefined}
          onDelete={editingScene ? () => deleteScene(editingScene.id) : undefined}
          onClose={() => setSceneModal(null)}
        />
      )}
      {/* Knihovna obrázků kampaně otevřená z horní lišty (jen prohlížení a správa, bez výběru) */}
      {imageLibraryOpen && (
        <ProseImageLibraryModal game={gameName} onChanged={handleProseLibraryChanged} onClose={() => setImageLibraryOpen(false)} />
      )}
      {/* Knihovna zvuků z horní lišty: přehrání kteréhokoli zvuku v libovolné scéně (přehrávač je globální) */}
      {soundLibraryOpen && (
        <ProseSoundLibraryModal game={gameName} onChanged={handleProseLibraryChanged} onClose={() => setSoundLibraryOpen(false)} />
      )}
      {backgroundEntryModal && currentScene && !isProse && (
        <ProseBackgroundModal
          variant="play"
          title="🎞️ Změna pozadí ve scéně"
          description="Obrázek, na který se pozadí změní od tohoto místa scény dál – až do další změny pozadí nebo do konce scény. Nad touto položkou zůstává původní pozadí."
          saveLabel={backgroundEntryModal.mode === 'edit' ? 'Uložit obrázek' : 'Vložit změnu pozadí'}
          game={gameName}
          value={{ ...DEFAULT_PROSE_BACKGROUND, image: backgroundEntryModal.mode === 'edit' ? (storyEntries.find(e => e.id === backgroundEntryModal.id)?.text ?? null) : null }}
          onSave={handleBackgroundEntrySave}
          onLibraryChanged={handleProseLibraryChanged}
          onClose={() => setBackgroundEntryModal(null)}
        />
      )}
      {sceneBackgroundOpen && currentScene && (isProse ? (
        <ProseBackgroundModal
          game={gameName}
          value={currentScene.proseBackground}
          onSave={handleProseBackgroundChange}
          onLibraryChanged={handleProseLibraryChanged}
          onClose={() => setSceneBackgroundOpen(false)}
        />
      ) : (
        <ProseBackgroundModal
          variant="play"
          game={gameName}
          value={{ ...DEFAULT_PROSE_BACKGROUND, image: currentScene.image }}
          onSave={handleSceneBackgroundChange}
          onLibraryChanged={handleProseLibraryChanged}
          onClose={() => setSceneBackgroundOpen(false)}
        />
      ))}
      {/* Přehrávač zvuků z prózy – mimo editor, aby hrál dál i po přepnutí scény */}
      <AudioPlayerWindow game={gameName} />
    </div>
    </ModuleHostProvider>
  )
}
