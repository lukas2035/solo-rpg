import { useParams, useNavigate } from 'react-router-dom'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { campaignNarratorName, narratorDisplayName } from '@solo-rpg/shared'
import type { AiReview, AiSuggestion, BriefPatch, Character, CharacterInput, DirectorState, Faction, FactionInput, FactionStance, GameSettings, GameSetup, ImageRef, LocationInput, LocationStatus, LoreEntry, LoreInput, LoreKnowledge, LoreTruth, Narrator, NarratorInput, Note, ProseAiRequest, ProseBackground, ProseDoc, ProseFont, ProseFontPreset, ProsePromptEntry, PulseOverride, Quest, QuestInput, QuestProposal, QuestStatus, RollOutcome, RulesSystem, SceneInput, SceneMeta, StoryEntry as ApiStoryEntry, StoryLocation, StoryThread, ThreadInput, ThreadStatus } from '@solo-rpg/shared'
import { DEFAULT_CAMPAIGN_PREFERENCES, DEFAULT_PROSE_BACKGROUND, OPEN_THREAD_STATUSES, locationPath, previousSceneWithSummary } from '@solo-rpg/shared'
import type { CampaignPreferences } from '@solo-rpg/shared'
import CharacterBar from '../components/CharacterBar'
import StoryPanel from '../components/StoryPanel'
import InputArea from '../components/InputArea'
import ProseEditor from '../components/ProseEditor'
import AudioPlayerWindow from '../components/AudioPlayerWindow'
import PortraitModal from '../components/PortraitModal'
import FloatingPortrait from '../components/FloatingPortrait'
import FloatingWindow from '../components/FloatingWindow'
import NotesView from '../components/NotesView'
import NotesPinModal from '../components/NotesPinModal'
import NarratorPickerModal from '../components/NarratorPickerModal'
import NarratorModal, { type NarratorFormValues } from '../components/NarratorModal'
import AiSceneModal, { type AiSceneSettings } from '../components/AiSceneModal'
import AiPromptModal from '../components/AiPromptModal'
import AiSettingsModal from '../components/AiSettingsModal'
import ProseImageLibraryModal from '../components/ProseImageLibraryModal'
import InteractiveBackdrop from '../components/InteractiveBackdrop'
import { clampInteractiveTextWidth, useViewportWidth } from '../utils/interactiveView'
import AiSuggestionPanel from '../components/AiSuggestionPanel'
import AiInlineReview from '../components/AiInlineReview'
import DirectorPanel from '../components/DirectorPanel'
import QuestProposalsPanel, { type PendingQuestProposal } from '../components/QuestProposalsPanel'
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
import { needsSummary } from '../utils/scenes'
import ThreadsPanel from '../components/ThreadsPanel'
import ThreadModal from '../components/ThreadModal'
import FactionsPanel, { type DisplayFaction } from '../components/FactionsPanel'
import FactionModal, { type FactionFormValues, type IncomingRelation } from '../components/FactionModal'
import QuestsPanel, { type DisplayQuest } from '../components/QuestsPanel'
import QuestModal from '../components/QuestModal'
import LocationsPanel, { type DisplayLocation } from '../components/LocationsPanel'
import LocationModal, { type LocationFormValues } from '../components/LocationModal'
import LorePanel from '../components/LorePanel'
import LoreModal from '../components/LoreModal'
import SidePanel, { type SidePanelTab } from '../components/SidePanel'
import type { EntityOption } from '../components/EntityChecklist'
import * as api from '../utils/api'
import { buildGameMarkdown, defaultExportNotes, downloadTextFile, exportFileName, proseToPlainMarkdown } from '../utils/exportGame'
import { assetUrl, useAssetVersion } from '../utils/api'
import ModuleHostProvider from '../moduleHost/ModuleHostProvider'
import ModuleSlot from '../moduleHost/ModuleSlot'
import { useModuleFormHost, useModuleRuntime } from '../moduleHost/runtime'
import type { CampaignActions, CampaignSnapshot } from '@solo-rpg/module-sdk/client'
import type { GameModulesState } from '@solo-rpg/shared'
import { FACTION_TYPE_ICONS } from '../utils/factions'
import { LOCATION_TYPE_ICONS } from '../utils/locations'
import { QUEST_TYPE_ICONS } from '../utils/quests'
import { THREAD_TYPE_ICONS } from '../utils/threads'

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
  /** Vypravěč záznamu (jen když `character` je null); null = starý zápis bez odkazu na vypravěče */
  narrator: Narrator | null
  text: string
  timestamp: number
  /** Text je víceřádkový markdown */
  markdown?: boolean
  /** `prompt` = jednorázový pokyn hráče pro AI (bez mluvčího, není součást příběhu); `background` = změna pozadí scény (`text` = ImageRef) */
  kind?: 'prompt' | 'background'
  /** Text vygenerovala AI */
  ai?: boolean
  /** Id záznamu typu prompt, podle kterého AI text napsala */
  promptId?: string | null
}

/** Klíč v localStorage pro zobrazení promptů AI mezi texty scény */
const SHOW_AI_PROMPTS_KEY = 'solo-rpg:showAiPrompts'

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
type NarratorModalState = { mode: 'create' } | { mode: 'edit'; id: string }
type ThreadModalState = { mode: 'create' } | { mode: 'edit'; id: string }
type FactionModalState = { mode: 'create' } | { mode: 'edit'; id: string }
type QuestModalState = { mode: 'create' } | { mode: 'edit'; id: string }
/** Nová lokace může mít předvyplněného rodiče (z detailu rodiče) */
type LocationModalState = { mode: 'create'; parent?: string | null } | { mode: 'edit'; id: string }
type LoreModalState = { mode: 'create' } | { mode: 'edit'; id: string }

const SETUP_AUTOSAVE_MS = 600

/** Mluvčí dopsaný ručně ve scéně, který zatím nemá soubor postavy (není uložen, dokud ho uživatel nevytvoří) */
const isEphemeral = (character: Character) => character.id.startsWith('tmp-')

export default function StoryEditor() {
  const { storyId } = useParams()
  const navigate = useNavigate()
  // Jméno hry z URL = název složky ve vaultu
  const gameName = decodeURIComponent(storyId ?? 'Bez názvu')

  const [characters, setCharacters] = useState<Character[]>([])
  const [narrators, setNarrators] = useState<Narrator[]>([])
  const [storyEntries, setStoryEntries] = useState<StoryEntry[]>([])
  const [scenes, setScenes] = useState<SceneMeta[]>([])
  const [currentSceneId, setCurrentSceneId] = useState<string | null>(null)

  const [selectedPortrait, setSelectedPortrait] = useState<{ image: string; character: string } | null>(null)
  /** ID postav otevřených v plovoucích oknech (poslední v poli je nahoře); `BACKGROUND_FLOAT_ID` = obrázek pozadí */
  const [floatingPortraitIds, setFloatingPortraitIds] = useState<string[]>([])
  const [backgroundImage, setBackgroundImage] = useState<ImageRef>(null)
  const [showNarratorPicker, setShowNarratorPicker] = useState(false)
  const [narratorModal, setNarratorModal] = useState<NarratorModalState | null>(null)
  const [showAiModal, setShowAiModal] = useState(false)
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
  /** Pravidla pod příběhem (popis systému) – součást nastavení hry; zda se posílají AI je per scéna (`SceneMeta.rulesInAi`) */
  const [rules, setRules] = useState('')
  /** Systém pravidel pro překlad obtížnosti v režii a ruční korekce pulsu kampaně – součást nastavení hry */
  const [rulesSystem, setRulesSystem] = useState<RulesSystem>('none')
  const [pulseOverride, setPulseOverride] = useState<PulseOverride>({ tension: null, phase: null })
  const [proseFonts, setProseFonts] = useState<ProseFontPreset[]>([])
  /** Předvolby kampaně (šířka textu v interaktivním pohledu, automatické přepínání pozadí, výchozí 🔞…) – součást nastavení hry */
  const [preferences, setPreferences] = useState<CampaignPreferences>(DEFAULT_CAMPAIGN_PREFERENCES)
  const [showCampaignSettings, setShowCampaignSettings] = useState(false)
  /** Jednotný název vypravěče kampaně (DM, Storyteller…) – součást nastavení hry; prázdné = výchozí „Vypravěč“ */
  const [campaignNarrator, setCampaignNarrator] = useState('')
  /** Název, pod kterým vypravěč vystupuje v exportech a jako první část jména ve scéně */
  const narratorLabel = campaignNarratorName(campaignNarrator)
  /** Director: puls kampaně + rozpracovaný brief, klíčované scénou (po přepnutí scény se stav předchozí nezobrazí) */
  const [directorBySceneId, setDirectorBySceneId] = useState<{ sceneId: string; state: DirectorState } | null>(null)
  const [directorBusy, setDirectorBusy] = useState(false)
  /** Scéna, pro kterou je panel režie otevřený ručně (bez briefu) */
  const [directorOpenFor, setDirectorOpenFor] = useState<string | null>(null)
  /** AI právě generuje odpověď (jen jedna najednou) */
  const [aiBusy, setAiBusy] = useState(false)
  /** Právě probíhá přijetí návrhu AI (bez volání AI) – v inline režimu se hláška „píše…“ nezobrazuje */
  const [aiAccepting, setAiAccepting] = useState(false)
  /** Dialog „Zadat prompt“ (jednorázový pokyn pro AI); string = předvyplněný text */
  const [aiPromptModal, setAiPromptModal] = useState<string | null>(null)
  /** Zobrazovat mezi texty scény i prompty pro AI (persistováno) */
  const [showAiPrompts, setShowAiPrompts] = useState(() => localStorage.getItem(SHOW_AI_PROMPTS_KEY) !== '0')
  useEffect(() => { localStorage.setItem(SHOW_AI_PROMPTS_KEY, showAiPrompts ? '1' : '0') }, [showAiPrompts])
  const [aiError, setAiError] = useState<string | null>(null)
  /** Nepřijatý návrh AI pro aktuální scénu (kánonem se stane až po „Přijmout“) */
  const [aiSuggestion, setAiSuggestion] = useState<AiSuggestion | null>(null)
  /** Průběh hromadného doplňování shrnutí scén (null = neběží) */
  const [bulkSummary, setBulkSummary] = useState<{ done: number; total: number; title: string } | null>(null)
  /** Nové questy navržené AI při shrnutí scén – čekají na schválení/zamítnutí hráčem */
  const [questProposals, setQuestProposals] = useState<PendingQuestProposal[]>([])
  const [showSessionModal, setShowSessionModal] = useState(false)
  /** Stopky herního sezení (persistované v localStorage, běží i se zavřeným dialogem) */
  const sessionTimer = useSessionTimer(gameName)
  const [characterModal, setCharacterModal] = useState<CharacterModalState | null>(null)
  const [characterPickerOpen, setCharacterPickerOpen] = useState(false)
  const [showSceneSummaries, setShowSceneSummaries] = useState(false)
  // Dialog 🎨 pro prompt obrázku; zadání se pamatuje mezi otevřeními
  const [showImagePrompt, setShowImagePrompt] = useState(false)
  const [imagePromptRequest, setImagePromptRequest] = useState('')
  const [sceneModal, setSceneModal] = useState<SceneModalState | null>(null)
  const [threads, setThreads] = useState<StoryThread[]>([])
  const [sidePanel, setSidePanel] = useState<SidePanelTab | null>(null)
  const [threadModal, setThreadModal] = useState<ThreadModalState | null>(null)
  const [factions, setFactions] = useState<Faction[]>([])
  const [factionModal, setFactionModal] = useState<FactionModalState | null>(null)
  const [quests, setQuests] = useState<Quest[]>([])
  const [questModal, setQuestModal] = useState<QuestModalState | null>(null)
  const [locations, setLocations] = useState<StoryLocation[]>([])
  const [locationModal, setLocationModal] = useState<LocationModalState | null>(null)
  const [lore, setLore] = useState<LoreEntry[]>([])
  const [loreModal, setLoreModal] = useState<LoreModalState | null>(null)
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
  const aiSceneFormHost = useModuleFormHost()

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
  /** Knihovna obrázků kampaně otevřená tlačítkem 🗂 v horní liště */
  const [imageLibraryOpen, setImageLibraryOpen] = useState(false)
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
      const resolved = resolveEntries(await api.getSceneEntries(gameName, currentSceneId), freshCharacters, narrators)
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
    const aiSet = new Set(currentScene?.ai ? currentScene.aiCharacters : [])
    const speaking = new Set(storyEntries.map(e => e.character?.id))
    return characters
      .filter(c => inScene.has(c.name) || (isEphemeral(c) && speaking.has(c.id)))
      .map(c => ({ ...toDisplay(c), ai: aiSet.has(c.name) || undefined, inScene: inScene.has(c.name) }))
  }, [characters, currentScene, storyEntries, toDisplay])
  const displayEntries = useMemo(
    () => storyEntries
      .filter(e => showAiPrompts || e.kind !== 'prompt')
      .map(e => ({
        ...e,
        character: e.character ? toDisplay(e.character) : null,
        narrator: e.narrator ? { id: e.narrator.id, name: e.narrator.name, label: narratorDisplayName(campaignNarrator, e.narrator.name), image: assetUrl(gameName, e.narrator.image, assetVersion) } : null,
        backgroundImage: e.kind === 'background' ? assetUrl(gameName, e.text, assetVersion) : undefined,
      })),
    [storyEntries, showAiPrompts, toDisplay, gameName, assetVersion, campaignNarrator]
  )
  /** Scéna má prompty pro AI (zaškrtávátko 💬 se nabízí i při vypnuté AI) */
  const hasAiPrompts = useMemo(() => storyEntries.some(e => e.kind === 'prompt'), [storyEntries])
  const displayNarrators = useMemo(
    () => narrators.map(n => ({ id: n.id, name: n.name, label: narratorDisplayName(campaignNarrator, n.name), description: n.description, image: assetUrl(gameName, n.image, assetVersion) })),
    [narrators, gameName, assetVersion, campaignNarrator]
  )
  /** Vypravěč aktuální scény (per scéna, nová scéna ho dědí z předchozí); null = scéna vypravěče nemá */
  const sceneNarratorName = currentScene?.narrator ?? null
  const currentNarrator = useMemo(() => narrators.find(n => n.name === sceneNarratorName) ?? null, [narrators, sceneNarratorName])
  /** Jméno vypravěče zobrazované ve scéně: název vypravěče kampaně + jméno konkrétního vypravěče */
  const currentNarratorLabel = currentNarrator ? narratorDisplayName(campaignNarrator, currentNarrator.name) : null
  const editingNarrator = useMemo(
    () => (narratorModal?.mode === 'edit' ? narrators.find(n => n.id === narratorModal.id) ?? null : null),
    [narratorModal, narrators]
  )
  const toCharacterOption = useCallback(
    (c: Character): CharacterOption => ({ name: c.name, firstName: c.firstName, lastName: c.lastName, nickname: c.nickname, image: assetUrl(gameName, c.image, assetVersion), sceneAddedAt: c.sceneAddedAt ?? null }),
    [gameName, assetVersion]
  )
  const sceneCharacterOptions = useMemo(
    () => characters.filter(c => !isEphemeral(c)).map(toCharacterOption),
    [characters, toCharacterOption]
  )
  const editingThread = useMemo(
    () => (threadModal?.mode === 'edit' ? threads.find(t => t.id === threadModal.id) ?? null : null),
    [threadModal, threads]
  )
  const openThreadCount = useMemo(() => threads.filter(t => t.status === 'latent' || t.status === 'active' || t.status === 'escalated').length, [threads])
  /** Postavy pro checklisty v dialozích nití a frakcí */
  const characterOptions = useMemo<EntityOption[]>(
    () => sceneCharacterOptions.map(c => ({ name: c.name, label: c.nickname, image: c.image })),
    [sceneCharacterOptions]
  )
  const factionOptions = useMemo<EntityOption[]>(
    () => factions.map(f => ({ name: f.title, label: f.title, image: assetUrl(gameName, f.emblem, assetVersion), icon: FACTION_TYPE_ICONS[f.type] })),
    [factions, gameName, assetVersion]
  )
  const displayFactions = useMemo<DisplayFaction[]>(
    () => factions.map(f => ({
      ...f,
      emblemUrl: assetUrl(gameName, f.emblem, assetVersion),
      openThreadCount: threads.filter(t => t.factions.includes(f.title) && (t.status === 'latent' || t.status === 'active' || t.status === 'escalated')).length,
      leaderLabel: f.leader ? characters.find(c => c.name === f.leader)?.nickname ?? f.leader : null,
    })),
    [factions, threads, characters, gameName, assetVersion]
  )
  const activeFactionCount = useMemo(() => factions.filter(f => f.status === 'active').length, [factions])
  const editingFaction = useMemo(
    () => (factionModal?.mode === 'edit' ? factions.find(f => f.id === factionModal.id) ?? null : null),
    [factionModal, factions]
  )
  // Dopočítané vazby pro detail frakce (nikam se neukládají)
  const factionSubfactions = useMemo(() => (editingFaction ? factions.filter(f => f.parentFaction === editingFaction.title) : []), [factions, editingFaction])
  const factionIncomingRelations = useMemo<IncomingRelation[]>(
    () => (editingFaction
      ? factions.flatMap(f => f.relations.filter(r => r.faction === editingFaction.title).map(relation => ({ from: f, relation })))
      : []),
    [factions, editingFaction]
  )
  const factionThreads = useMemo(() => (editingFaction ? threads.filter(t => t.factions.includes(editingFaction.title)) : []), [threads, editingFaction])
  const displayQuests = useMemo<DisplayQuest[]>(
    () => quests.map(q => ({ ...q, questGiverLabel: q.questGiver ? characters.find(c => c.name === q.questGiver)?.nickname ?? q.questGiver : null })),
    [quests, characters]
  )
  const activeQuestCount = useMemo(() => quests.filter(q => q.status === 'active').length, [quests])
  const editingQuest = useMemo(
    () => (questModal?.mode === 'edit' ? quests.find(q => q.id === questModal.id) ?? null : null),
    [questModal, quests]
  )
  // Dopočítané vazby pro detail questu / nitě (nikam se neukládají)
  const questChildren = useMemo(() => (editingQuest ? quests.filter(q => q.parentQuest === editingQuest.title) : []), [quests, editingQuest])
  const threadQuests = useMemo(() => (editingThread ? quests.filter(q => q.threads.includes(editingThread.title)) : []), [quests, editingThread])
  const editingScene = useMemo(
    () => (sceneModal?.mode === 'edit' ? scenes.find(s => s.id === sceneModal.id) ?? null : null),
    [sceneModal, scenes]
  )
  // ---- lokace a lore (dopočítané) ----
  const locationOptions = useMemo<EntityOption[]>(
    () => [...locations]
      .sort((a, b) => a.title.localeCompare(b.title, 'cs'))
      .map(l => ({ name: l.title, label: l.title, image: assetUrl(gameName, l.image, assetVersion), icon: LOCATION_TYPE_ICONS[l.type] })),
    [locations, gameName, assetVersion]
  )
  const questOptions = useMemo<EntityOption[]>(
    () => quests.map(q => ({ name: q.title, label: q.title, image: null, icon: QUEST_TYPE_ICONS[q.type] })),
    [quests]
  )
  const threadOptions = useMemo<EntityOption[]>(
    () => threads.map(t => ({ name: t.title, label: t.title, image: null, icon: THREAD_TYPE_ICONS[t.type] })),
    [threads]
  )
  const displayLocations = useMemo<DisplayLocation[]>(
    () => locations.map(l => ({
      ...l,
      imageUrl: assetUrl(gameName, l.image, assetVersion),
      path: locationPath(l, locations),
      childCount: locations.filter(c => c.parentLocation === l.title).length,
      openQuestCount: quests.filter(q => q.locations.includes(l.title) && q.status === 'active').length,
      openThreadCount: threads.filter(t => t.locations.includes(l.title) && OPEN_THREAD_STATUSES.includes(t.status)).length,
    })),
    [locations, quests, threads, gameName, assetVersion]
  )
  const editingLocation = useMemo(
    () => (locationModal?.mode === 'edit' ? locations.find(l => l.id === locationModal.id) ?? null : null),
    [locationModal, locations]
  )
  const locationChildren = useMemo(() => (editingLocation ? locations.filter(l => l.parentLocation === editingLocation.title) : []), [locations, editingLocation])
  const locationScenes = useMemo(() => (editingLocation ? scenes.filter(s => s.location === editingLocation.title) : []), [scenes, editingLocation])
  const locationThreads = useMemo(() => (editingLocation ? threads.filter(t => t.locations.includes(editingLocation.title)) : []), [threads, editingLocation])
  const locationQuests = useMemo(() => (editingLocation ? quests.filter(q => q.locations.includes(editingLocation.title)) : []), [quests, editingLocation])
  const locationFactions = useMemo(() => (editingLocation ? factions.filter(f => f.locations.includes(editingLocation.title)) : []), [factions, editingLocation])
  const locationLore = useMemo(() => (editingLocation ? lore.filter(l => l.locations.includes(editingLocation.title)) : []), [lore, editingLocation])
  const editingLore = useMemo(
    () => (loreModal?.mode === 'edit' ? lore.find(l => l.id === loreModal.id) ?? null : null),
    [loreModal, lore]
  )
  // Lore odkazující na právě otevřenou nit / quest / frakci
  const threadLore = useMemo(() => (editingThread ? lore.filter(l => l.threads.includes(editingThread.title)) : []), [lore, editingThread])
  const questLore = useMemo(() => (editingQuest ? lore.filter(l => l.quests.includes(editingQuest.title)) : []), [lore, editingQuest])
  const factionLore = useMemo(() => (editingFaction ? lore.filter(l => l.factions.includes(editingFaction.title)) : []), [lore, editingFaction])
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
  const interactiveViewImage = !isProse ? displayBackground : interactiveImage?.sceneId === currentSceneId ? interactiveImage.url : null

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

  /** Položky scény z API → položky s odkazem na postavu / vypravěče (neznámí mluvčí dostanou dočasnou postavu bez souboru) */
  const resolveEntries = useCallback((stored: ApiStoryEntry[], knownCharacters: Character[], knownNarrators: Narrator[]) => {
    const updated = [...knownCharacters]
    const entries: StoryEntry[] = stored.map(e => {
      let character: Character | null = null
      let narrator: Narrator | null = null
      if (e.characterName !== null) {
        const speaker = e.characterName
        character = updated.find(c => c.name === speaker) ?? updated.find(c => c.nickname === speaker) ?? null
        if (!character) {
          character = { id: `tmp-${speaker}`, name: speaker, firstName: speaker, lastName: '', nickname: speaker, image: null, link: null, sceneAddedAt: null, notes: '' }
          updated.push(character)
        }
      } else if (e.narratorName) {
        narrator = knownNarrators.find(n => n.name === e.narratorName) ?? null
      }
      return { id: e.id, character, narrator, text: e.text, timestamp: e.timestamp, markdown: e.markdown, kind: e.kind, ai: e.ai, promptId: e.promptId }
    })
    return { entries, characters: updated }
  }, [])

  const applySetup = useCallback((setup: GameSetup) => {
    setBackgroundImage(setup.backgroundImage)
    setNarrators(setup.narrators)
    setRules(setup.rules)
    setRulesSystem(setup.rulesSystem)
    setPulseOverride(setup.pulseOverride)
    setProseFonts(setup.proseFonts)
    setCampaignNarrator(setup.narratorName)
    setPreferences(setup.preferences)
    setModules(setup.modules)
    const settings: GameSettings = { backgroundImage: setup.backgroundImage, rules: setup.rules, rulesSystem: setup.rulesSystem, pulseOverride: setup.pulseOverride, narratorName: setup.narratorName, proseFonts: setup.proseFonts, preferences: setup.preferences }
    lastSavedSetupRef.current = JSON.stringify(settings)
  }, [])

  // Při otevření hry načíst nastavení, scény a poslední scénu
  useEffect(() => {
    let cancelled = false
    setupLoadedRef.current = false
    ;(async () => {
      try {
        const detail = await api.getGame(gameName)
        if (cancelled) return
        const scene = detail.scenes[detail.scenes.length - 1] ?? null
        const stored = scene ? await api.getSceneEntries(gameName, scene.id) : []
        if (cancelled) return

        const resolved = resolveEntries(stored, detail.setup.characters, detail.setup.narrators)
        setCharacters(resolved.characters)
        setStoryEntries(resolved.entries)
        setScenes(detail.scenes)
        setThreads(detail.threads)
        setFactions(detail.factions)
        setQuests(detail.quests)
        setLocations(detail.locations)
        setLore(detail.lore)
        setNotes(detail.notes)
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
    () => ({ backgroundImage, rules, rulesSystem, pulseOverride, narratorName: campaignNarrator.trim(), proseFonts, preferences }),
    [backgroundImage, rules, rulesSystem, pulseOverride, campaignNarrator, proseFonts, preferences]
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
      narratorName: e.character ? undefined : e.narrator?.name ?? null,
      text: e.text,
      timestamp: e.timestamp,
      markdown: e.markdown,
      kind: e.kind,
      ai: e.ai,
      promptId: e.promptId,
    }))

  /** Poslední probíhající uložení scény – AI se spouští až po něm (BE čte scénu z vaultu) */
  const pendingSaveRef = useRef<Promise<void>>(Promise.resolve())

  const persistStory = (entries: StoryEntry[]): Promise<void> => {
    if (!currentSceneId) return Promise.resolve()
    const sceneId = currentSceneId
    // Obsah scény pro shrnutí = všechny záznamy kromě změn pozadí (ty na děj nemají vliv); BE to počítá stejně
    const content = (list: StoryEntry[]) => list.filter(e => e.kind !== 'background')
    const contentKey = (list: StoryEntry[]) => JSON.stringify(content(list).map(e => [e.id, e.text]))
    const changed = contentKey(entries) !== contentKey(storyEntries)
    const entryCount = content(entries).length
    const saving = api.saveSceneEntries(gameName, sceneId, toApiEntries(entries))
      // BE při změně obsahu označí shrnutí za zastaralé – promítnout bez dalšího načítání
      .then(() => { if (changed) setScenes(prev => prev.map(s => (s.id === sceneId && (s.entryCount !== entryCount || !s.summaryStale) ? { ...s, summaryStale: true, entryCount } : s))) })
      .catch(error => console.error('Uložení scény selhalo:', error))
    pendingSaveRef.current = saving
    return saving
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

  /** Potvrzení výběru postav z dialogu u pásu postav: nastaví postavy aktuální scény */
  const handleCharacterPickerConfirm = async (names: string[]) => {
    const scene = currentScene
    if (!scene) return
    const saved = await api.updateScene(gameName, scene.id, {
      title: scene.title,
      characters: names,
      aiCharacters: scene.aiCharacters.filter(n => names.includes(n)),
    })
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

  /** Submit dialogu postavy: vytvoří/aktualizuje soubor postavy a uloží portrét */
  const handleCharacterSubmit = async (values: CharacterFormValues) => {
    const editing = editingCharacter
    const persisted = editing !== null && !isEphemeral(editing)
    const base: CharacterInput = { firstName: values.firstName, lastName: values.lastName, nickname: values.nickname, notes: values.notes, link: values.link }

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
        })))
        setThreads(prev => prev.map(t => ({ ...t, characters: t.characters.map(n => (n === editing.name ? saved.name : n)) })))
        setFactions(prev => prev.map(f => ({
          ...f,
          leader: f.leader === editing.name ? saved.name : f.leader,
          characters: f.characters.map(n => (n === editing.name ? saved.name : n)),
        })))
        setQuests(prev => prev.map(q => ({
          ...q,
          questGiver: q.questGiver === editing.name ? saved.name : q.questGiver,
          characters: q.characters.map(n => (n === editing.name ? saved.name : n)),
        })))
        setLore(prev => prev.map(l => ({ ...l, characters: l.characters.map(n => (n === editing.name ? saved.name : n)) })))
      }
    } else {
      setCharacters(prev => [...prev, saved])
    }
    // Nová postava (i z dočasné) patří do scény, ve které vznikla
    if (!persisted) await addCharacterToCurrentScene(saved.name)
  }

  /** Nová postava z dialogu scény – do scény ji přidá checklist při submitu, ne aktuální scéna */
  const createCharacterFromSceneModal = async (values: CharacterFormValues) => {
    const base: CharacterInput = { firstName: values.firstName, lastName: values.lastName, nickname: values.nickname, notes: values.notes, link: values.link }
    let saved = await api.createCharacter(gameName, base)
    if (values.image) {
      const ref = await api.storeImage(gameName, 'portrait', values.image, saved.name)
      saved = await api.updateCharacter(gameName, saved.id, { ...base, image: ref })
    }
    setCharacters(prev => [...prev, saved])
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
    })))
    setThreads(prev => prev.map(t => ({ ...t, characters: t.characters.filter(n => n !== character.name) })))
    setFactions(prev => prev.map(f => ({
      ...f,
      leader: f.leader === character.name ? null : f.leader,
      characters: f.characters.filter(n => n !== character.name),
    })))
    setQuests(prev => prev.map(q => ({
      ...q,
      questGiver: q.questGiver === character.name ? null : q.questGiver,
      characters: q.characters.filter(n => n !== character.name),
    })))
    setLore(prev => prev.map(l => ({ ...l, characters: l.characters.filter(n => n !== character.name) })))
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
  /** Způsob schvalování AI textů aktuální scény (v ref kvůli `runAi`, který běží dlouho) */
  const aiReviewRef = useRef<AiReview>('panel')
  const currentAiReview: AiReview = currentScene?.aiReview ?? 'panel'
  useEffect(() => {
    currentSceneIdRef.current = currentSceneId
    charactersRef.current = characters
    aiReviewRef.current = currentAiReview
  }, [currentSceneId, characters, currentAiReview])

  /** Znovu načte puls kampaně a brief scény (po přijetí návrhu, změně pulsu nebo systému pravidel) */
  const refreshDirector = useCallback(async (sceneId: string): Promise<DirectorState | null> => {
    try {
      const state = await api.getDirector(gameName, sceneId)
      if (currentSceneIdRef.current === sceneId) setDirectorBySceneId({ sceneId, state })
      return state
    } catch {
      return null
    }
  }, [gameName])

  /** Zapíše do stavu repliky, které BE po přijetí návrhu uložil do scény; `null` ve `suggestion` = návrh vyřízen */
  const applyAcceptResult = useCallback((sceneId: string, suggestionId: string, result: { entries: ApiStoryEntry[]; suggestion: AiSuggestion | null }) => {
    const resolved = resolveEntries(result.entries, charactersRef.current, narrators)
    setCharacters(resolved.characters)
    setStoryEntries(prev => [...prev, ...resolved.entries])
    setScenes(prev => prev.map(s => (s.id === sceneId ? { ...s, summaryStale: true, entryCount: s.entryCount + result.entries.length } : s)))
    setAiSuggestion(result.suggestion)
    if (!result.suggestion) {
      // Brief se přijetím poslední repliky spotřeboval → puls se přepočítá z nového beatu
      setDirectorOpenFor(null)
      void refreshDirector(sceneId)
      moduleRuntime.emit('suggestion.resolved', { sceneId, suggestionId, outcome: 'accepted' })
    }
  }, [resolveEntries, narrators, refreshDirector, moduleRuntime])

  /**
   * Nechá AI vypravěče navrhnout pokračování scény (po dokončení rozpracovaného uložení). Návrh se zobrazí k přijetí
   * (panel / v textu); při schvalování `auto` se všechny repliky rovnou zapíší do scény. `prompt` = jednorázový pokyn hráče
   */
  const runAi = useCallback(async (sceneId: string, prompt?: string): Promise<void> => {
    if (aiBusy) return
    setAiBusy(true)
    setAiError(null)
    try {
      await pendingSaveRef.current
      const suggestion = await api.generateAiSuggestion(gameName, sceneId, prompt)
      if (currentSceneIdRef.current !== sceneId) return
      moduleRuntime.emit('suggestion.created', { sceneId, suggestion })
      if (aiReviewRef.current === 'auto' && suggestion.entries.length > 0) {
        const result = await api.acceptAiSuggestion(gameName, sceneId, suggestion.id, suggestion.entries, false)
        if (currentSceneIdRef.current !== sceneId) return
        applyAcceptResult(sceneId, suggestion.id, { entries: result.entries, suggestion: null })
        return
      }
      setAiSuggestion(suggestion)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Odpověď AI selhala.'
      setAiError(message)
      throw error
    } finally {
      setAiBusy(false)
    }
  }, [aiBusy, gameName, applyAcceptResult, moduleRuntime])

  // Při přepnutí scény načíst její rozpracovaný návrh (přežije obnovení stránky, ne restart BE); panel se zobrazí jen pro aktuální scénu
  useEffect(() => {
    if (!currentSceneId) return
    let cancelled = false
    api.getAiSuggestion(gameName, currentSceneId)
      .then(state => { if (!cancelled) setAiSuggestion(state.suggestion) })
      .catch(() => { /* bez návrhu */ })
    return () => { cancelled = true }
  }, [gameName, currentSceneId])

  // Při přepnutí scény načíst stav Directoru (jen pokročilý režim AI); panel se otevře sám, pokud má scéna brief (křížkem ho lze skrýt)
  const currentAiMode = currentScene?.aiMode ?? 'basic'
  useEffect(() => {
    if (!currentSceneId || currentAiMode !== 'advanced') return
    let cancelled = false
    api.getDirector(gameName, currentSceneId)
      .then(state => {
        if (cancelled) return
        setDirectorBySceneId({ sceneId: currentSceneId, state })
        if (state.brief || state.event) setDirectorOpenFor(currentSceneId)
      })
      .catch(() => { /* bez Directoru */ })
    return () => { cancelled = true }
  }, [gameName, currentSceneId, currentAiMode])

  /** Režie (Director) je dostupná jen scénám v pokročilém režimu AI */
  const directorAvailable = currentAiMode === 'advanced'
  const directorState = directorAvailable && directorBySceneId && directorBySceneId.sceneId === currentSceneId ? directorBySceneId.state : null
  const showDirector = directorAvailable && !!currentSceneId && directorOpenFor === currentSceneId
  const setDirectorState = (sceneId: string, update: (prev: DirectorState | null) => DirectorState | null) => {
    setDirectorBySceneId(prev => {
      const state = update(prev && prev.sceneId === sceneId ? prev.state : null)
      return state ? { sceneId, state } : null
    })
  }

  /** Vytvoří (nebo přehodí) brief pro aktuální scénu a otevře panel režie; `resolve` = uzavřít probíhající událost rozuzlením */
  const handleCreateBrief = async (seed?: number, resolve?: { outcome: RollOutcome | null }) => {
    if (!currentSceneId || directorBusy) return
    const sceneId = currentSceneId
    setDirectorBusy(true)
    setAiError(null)
    try {
      await pendingSaveRef.current
      const brief = await api.createBrief(gameName, sceneId, seed, resolve)
      if (currentSceneIdRef.current !== sceneId) return
      setDirectorState(sceneId, prev => ({ pulse: brief.pulse, brief, event: prev?.event ?? null }))
      setDirectorOpenFor(sceneId)
    } catch (error) {
      setAiError(error instanceof Error ? error.message : 'Příprava režie selhala.')
    } finally {
      setDirectorBusy(false)
    }
  }

  const handlePatchBrief = async (patch: BriefPatch) => {
    if (!currentSceneId || !directorState?.brief) return
    const sceneId = currentSceneId
    try {
      const brief = await api.patchBrief(gameName, sceneId, patch)
      if (currentSceneIdRef.current !== sceneId) return
      setDirectorState(sceneId, prev => (prev ? { ...prev, brief } : { pulse: brief.pulse, brief, event: null }))
    } catch (error) {
      setAiError(error instanceof Error ? error.message : 'Úprava režie selhala.')
      if (error instanceof api.ApiError && error.status === 404) void refreshDirector(sceneId)
    }
  }

  /** Přeskočit režii: brief zahodit a nechat AI psát volně (událost zůstává) */
  const handleSkipBrief = async () => {
    if (!currentSceneId || aiBusy) return
    const sceneId = currentSceneId
    try {
      await api.clearBrief(gameName, sceneId)
    } catch { /* brief už neexistuje */ }
    setDirectorState(sceneId, prev => (prev ? { ...prev, brief: null } : prev))
    setDirectorOpenFor(null)
    runAi(sceneId).catch(() => { /* chyba je v aiError */ })
  }

  /** Zahodit probíhající událost bez rozuzlení */
  const handleAbandonEvent = async () => {
    if (!currentSceneId || directorBusy || aiBusy) return
    const sceneId = currentSceneId
    if (!window.confirm('Zahodit probíhající událost bez rozuzlení? Přijaté beaty zůstanou v historii.')) return
    setDirectorBusy(true)
    try {
      const state = await api.abandonEvent(gameName, sceneId)
      if (currentSceneIdRef.current !== sceneId) return
      setDirectorState(sceneId, () => state)
    } catch (error) {
      setAiError(error instanceof Error ? error.message : 'Zahození události selhalo.')
    } finally {
      setDirectorBusy(false)
    }
  }

  /** Ruční korekce pulsu – uloží se do nastavení hry (autosave) a puls se přepočítá */
  const handlePulseOverride = async (override: PulseOverride) => {
    if (!currentSceneId) return
    const sceneId = currentSceneId
    setPulseOverride(override)
    const next: GameSettings = { ...currentSettings, pulseOverride: override }
    try {
      await api.saveSetup(gameName, next)
      lastSavedSetupRef.current = JSON.stringify(next)
      await refreshDirector(sceneId)
    } catch (error) {
      setAiError(error instanceof Error ? error.message : 'Uložení pulsu selhalo.')
    }
  }

  /** Přijetí jedné repliky návrhu AI – BE ji připíše do scény a vrátí zbylé repliky jako nový stav návrhu (null = vyřízeno) */
  const handleAcceptSuggestion = async (entry: ApiStoryEntry) => {
    if (!aiSuggestion || !currentSceneId || aiBusy) return
    const sceneId = currentSceneId
    setAiBusy(true)
    setAiAccepting(true)
    setAiError(null)
    try {
      const result = await api.acceptAiSuggestion(gameName, sceneId, aiSuggestion.id, [entry], true)
      if (currentSceneIdRef.current !== sceneId) return
      applyAcceptResult(sceneId, aiSuggestion.id, result)
    } catch (error) {
      setAiError(error instanceof Error ? error.message : 'Přijetí návrhu selhalo.')
      if (error instanceof api.ApiError && error.status === 404) setAiSuggestion(null)
    } finally {
      setAiBusy(false)
      setAiAccepting(false)
    }
  }

  /** Odmítnutí návrhu AI – důvod jde do dalšího pokusu; volitelně hned vygenerovat nový (s upraveným promptem, '' = bez promptu) */
  const handleRejectSuggestion = async (reason: string, regenerate: boolean, prompt = '') => {
    if (!aiSuggestion || !currentSceneId || aiBusy) return
    const sceneId = currentSceneId
    setAiError(null)
    try {
      await api.rejectAiSuggestion(gameName, sceneId, aiSuggestion.id, reason)
    } catch (error) {
      if (!(error instanceof api.ApiError && error.status === 404)) {
        setAiError(error instanceof Error ? error.message : 'Odmítnutí návrhu selhalo.')
        return
      }
    }
    setAiSuggestion(null)
    moduleRuntime.emit('suggestion.resolved', { sceneId, suggestionId: aiSuggestion.id, outcome: 'rejected' })
    if (regenerate) runAi(sceneId, prompt).catch(() => { /* chyba je v aiError */ })
  }

  /** Import odehraného přepisu: BE záznamy uložil (a případně doplnil postavy do scény), tady je jen přidáme do stavu */
  const handleImportTranscript = async (text: string, resolutions?: Record<string, string>) => {
    if (!currentSceneId) throw new Error('Nejdřív vyber scénu.')
    const sceneId = currentSceneId
    const result = await api.importSceneTranscript(gameName, sceneId, text, resolutions)
    // Nejednoznačná jména → nic se neuložilo, dialog nechá hráče vybrat
    if (result.ambiguous.length || currentSceneIdRef.current !== sceneId) return result
    const resolved = resolveEntries(result.entries, charactersRef.current, narrators)
    setCharacters(resolved.characters)
    setStoryEntries(prev => [...prev, ...resolved.entries])
    setScenes(prev => prev.map(s => (s.id === sceneId
      ? { ...s, summaryStale: true, entryCount: s.entryCount + result.entries.length, characters: [...s.characters, ...result.addedCharacters.filter(n => !s.characters.includes(n))] }
      : s)))
    return result
  }

  const handleAddEntry = (text: string, selectedCharacterId: string | null, markdown?: boolean) => {
    const selectedCharacter = selectedCharacterId
      ? characters.find(c => c.id === selectedCharacterId)
      : null
    // Text vypravěče jen s existujícím vypravěčem (InputArea to hlídá, tady pojistka)
    if (!selectedCharacter && !currentNarrator) return

    const newEntry: StoryEntry = {
      id: Date.now().toString(),
      character: selectedCharacter || null,
      narrator: selectedCharacter ? null : currentNarrator,
      text,
      timestamp: Date.now(),
      markdown,
    }

    const newEntries = [...storyEntries, newEntry]
    setStoryEntries(newEntries)
    // AI se už nespouští automaticky – hráč ji volá tlačítkem 🤖 vedle vypravěče (`handleGenerateAi`)
    persistStory(newEntries)
  }

  /** Hlídače generování z modulů (`useNarratorGuard`); false = AI nepsat */
  const narratorGuardsPass = async (sceneId: string, prompt?: string) => {
    const pass = await moduleRuntime.runGuards({ sceneId, prompt }, message => setAiError(message))
    return pass && currentSceneIdRef.current === sceneId
  }

  /** Tlačítko 🤖 v InputArea: v pokročilém režimu bez briefu nejdřív připravit režii (viditelný krok), jinak nechat AI psát rovnou */
  const handleGenerateAi = async () => {
    if (!currentSceneId || !currentScene?.ai || aiBusy) return
    if (!(await narratorGuardsPass(currentSceneId))) return
    if (!directorAvailable) {
      runAi(currentSceneId).catch(() => { /* chyba je v aiError */ })
      return
    }
    const brief = directorState?.brief
    if (brief) {
      // Hráč hodil / dobojoval, ale výsledek nezadal – otevřít panel místo psaní
      if (brief.rollPhase === 'after' && !brief.outcome) {
        setDirectorOpenFor(currentSceneId)
        setAiError('Nejdřív v režii zadej výsledek hodu / střetu.')
        return
      }
      runAi(currentSceneId).catch(() => { /* chyba je v aiError */ })
      return
    }
    void handleCreateBrief()
  }

  /** Odeslání promptu z dialogu „Zadat prompt“: AI píše rovnou (případný připravený brief se použije, nový se nevytváří) */
  const handlePromptAi = async (prompt: string) => {
    if (!currentSceneId || !currentScene?.ai || aiBusy) return
    if (!(await narratorGuardsPass(currentSceneId, prompt))) return
    const brief = directorState?.brief
    if (brief && brief.rollPhase === 'after' && !brief.outcome) {
      setDirectorOpenFor(currentSceneId)
      setAiError('Nejdřív v režii zadej výsledek hodu / střetu.')
      return
    }
    runAi(currentSceneId, prompt).catch(() => { /* chyba je v aiError */ })
  }

  const handleCharacterDelete = (characterId: string) => {
    deleteCharacter(characterId).catch(error => console.error('Smazání postavy selhalo:', error))
  }

  const handleEntryDelete = (entryId: string) => {
    const newEntries = storyEntries.filter(entry => entry.id !== entryId)
    setStoryEntries(newEntries)
    persistStory(newEntries)
  }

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
      : [...storyEntries, { id: Date.now().toString(), character: null, narrator: null, text: image, timestamp: Date.now(), kind: 'background' }]
    setStoryEntries(newEntries)
    await persistStory(newEntries)
  }

  const handleEntryEdit = (entryId: string, newText: string) => {
    const newEntries = storyEntries.map(entry =>
      entry.id === entryId ? { ...entry, text: newText } : entry
    )
    setStoryEntries(newEntries)
    persistStory(newEntries)
  }

  /** Ruční korekce hrané scény (🩹): korektor opraví repliky a opravy se rovnou uloží; výsledek hlásí pruh nad vstupem */
  const [sceneCorrection, setSceneCorrection] = useState<{ sceneId: string; busy: boolean; message: string; error?: boolean } | null>(null)
  const storyEntriesRef = useRef(storyEntries)
  useEffect(() => { storyEntriesRef.current = storyEntries })
  const handleCorrectScene = async () => {
    const sceneId = currentSceneId
    if (!sceneId || sceneCorrection?.busy) return
    const targets = storyEntries.filter(e => !e.kind && e.text.trim())
    if (targets.length === 0) {
      setSceneCorrection({ sceneId, busy: false, message: 'Scéna zatím nemá žádný text k opravě.' })
      return
    }
    setSceneCorrection({ sceneId, busy: true, message: `Korektor opravuje ${targets.length} ${targets.length === 1 ? 'repliku' : targets.length < 5 ? 'repliky' : 'replik'}…` })
    try {
      const result = await api.correctScene(gameName, sceneId, targets.map(e => ({ text: e.text, label: e.character?.name ?? e.narrator?.name ?? narratorLabel })))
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

  /** Změna mluvčího záznamu (klik na jméno nad textem) – na postavu scény nebo vypravěče hry */
  const handleEntrySpeakerChange = (entryId: string, speaker: { characterId: string } | { narratorId: string }) => {
    const character = 'characterId' in speaker ? characters.find(c => c.id === speaker.characterId) ?? null : null
    const narrator = 'narratorId' in speaker ? narrators.find(n => n.id === speaker.narratorId) ?? null : null
    if (!character && !narrator) return
    const newEntries = storyEntries.map(entry =>
      entry.id === entryId ? { ...entry, character, narrator: character ? null : narrator } : entry
    )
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

  /** Submit dialogu vypravěče: vytvoří/aktualizuje soubor vypravěče a uloží portrét pod jeho jménem */
  const handleNarratorSubmit = async (values: NarratorFormValues) => {
    const editing = editingNarrator
    const base: NarratorInput = { name: values.name, description: values.description, aiPrompt: values.aiPrompt }

    // Nejdřív vypravěč (kontrola duplicitního jména), teprve pak portrét pod jeho jménem
    let saved = editing
      ? await api.updateNarrator(gameName, editing.id, { ...base, image: values.image === null ? null : undefined })
      : await api.createNarrator(gameName, base)

    if (values.image) {
      const ref = await api.storeImage(gameName, 'narrator', values.image, saved.name)
      saved = await api.updateNarrator(gameName, saved.id, { ...base, image: ref })
    }

    if (editing) {
      setNarrators(prev => prev.map(n => (n.id === saved.id ? saved : n)))
      setStoryEntries(prev => prev.map(e => (e.narrator?.id === saved.id ? { ...e, narrator: saved } : e)))
      // BE přepsal jméno i ve scénách → promítnout do stavu
      if (saved.name !== editing.name) {
        setScenes(prev => prev.map(s => (s.narrator === editing.name ? { ...s, narrator: saved.name } : s)))
      }
    } else {
      setNarrators(prev => [...prev, saved])
      // První vypravěč hry se rovnou stane vypravěčem aktuální scény
      if (currentScene && currentScene.narrator === null && narrators.length === 0) {
        await setSceneNarrator(currentScene, saved.name)
      }
    }
  }

  const deleteNarrator = async (narratorId: string) => {
    const narrator = narrators.find(n => n.id === narratorId)
    if (!narrator) return
    await api.deleteNarrator(gameName, narratorId)
    setNarrators(prev => prev.filter(n => n.id !== narratorId))
    // BE už vypravěče ze scén odebral
    setScenes(prev => prev.map(s => (s.narrator === narrator.name ? { ...s, narrator: null } : s)))
  }

  /** Nastaví vypravěče scény (optimisticky, pak PATCH scény) */
  const setSceneNarrator = async (scene: SceneMeta, name: string | null) => {
    const previous = scene.narrator
    setScenes(prev => prev.map(s => (s.id === scene.id ? { ...s, narrator: name } : s)))
    try {
      const saved = await api.updateScene(gameName, scene.id, { title: scene.title, narrator: name })
      setScenes(prev => prev.map(s => (s.id === saved.id ? saved : s)))
    } catch (error) {
      setScenes(prev => prev.map(s => (s.id === scene.id ? { ...s, narrator: previous } : s)))
      setLoadError(error instanceof Error ? error.message : 'Vypravěče scény se nepodařilo uložit.')
    }
  }

  const handleSelectNarrator = (narratorId: string) => {
    const narrator = narrators.find(n => n.id === narratorId)
    if (narrator && currentScene) void setSceneNarrator(currentScene, narrator.name)
    setShowNarratorPicker(false)
  }

  /** Uloží nastavení AI aktuální scény (zapnuto, režim, postavy hrané AI, pravidla pro AI) do scény */
  const handleAiSettingsSave = async (settings: AiSceneSettings) => {
    if (!currentScene) return
    const saved = await api.updateScene(gameName, currentScene.id, { title: currentScene.title, ai: settings.enabled, aiCharacters: settings.aiCharacters, aiPrompt: settings.aiPrompt, aiMode: settings.aiMode, rulesInAi: settings.rulesInAi, aiReview: settings.aiReview })
    setScenes(prev => prev.map(s => (s.id === saved.id ? saved : s)))
    await submitModuleForms(aiSceneFormHost, saved.id)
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
    const next: GameSettings = { ...currentSettings, rules: values.rules, rulesSystem: values.rulesSystem }
    await api.saveSetup(gameName, next)
    lastSavedSetupRef.current = JSON.stringify(next)
    setRules(values.rules)
    setRulesSystem(values.rulesSystem)
    // Popisek obtížnosti v rozpracovaném briefu závisí na systému
    if (currentSceneId && directorState?.brief) void refreshDirector(currentSceneId)
  }
  /** Nastavení kampaně (⚙️) – uloží se hned; změna korekce pulsu přepočítá režii */
  const handleCampaignSettingsSave = async (values: CampaignSettingsValues) => {
    const next: GameSettings = { ...currentSettings, narratorName: values.narratorName, pulseOverride: values.pulseOverride, preferences: values.preferences }
    await api.saveSetup(gameName, next)
    lastSavedSetupRef.current = JSON.stringify(next)
    const pulseChanged = JSON.stringify(values.pulseOverride) !== JSON.stringify(pulseOverride)
    setCampaignNarrator(values.narratorName)
    setPulseOverride(values.pulseOverride)
    setPreferences(values.preferences)
    if (pulseChanged && currentSceneId) void refreshDirector(currentSceneId)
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
        narrators: detail.setup.narrators,
        scenes: detail.scenes,
        selectedSceneIds,
        entriesByScene,
        proseByScene,
        threads: detail.threads,
        factions: detail.factions,
        quests: detail.quests,
        locations: detail.locations,
        lore: detail.lore,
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
      const detail = await api.getGame(gameName)
      const scene = detail.scenes.find(s => s.id === currentSceneId) ?? detail.scenes[detail.scenes.length - 1] ?? null
      const stored = scene ? await api.getSceneEntries(gameName, scene.id) : []
      const resolved = resolveEntries(stored, detail.setup.characters, detail.setup.narrators)
      setCharacters(resolved.characters)
      setStoryEntries(resolved.entries)
      setScenes(detail.scenes)
      setThreads(detail.threads)
      setFactions(detail.factions)
      setQuests(detail.quests)
      setLocations(detail.locations)
      setLore(detail.lore)
      setNotes(detail.notes)
      setCurrentSceneId(scene?.id ?? null)
      applySetup({ ...detail.setup, characters: resolved.characters })
      setVaultChanges(null)
      // obrázky mohly být přepsány v Obsidianu se stejným názvem
      api.bumpAssetVersion()
      if (!scene) setSceneModal({ mode: 'create' })
      moduleRuntime.emit('campaign.reloaded', {})
      return true
    } catch (error) {
      console.error('Načtení z vaultu selhalo:', error)
      return false
    }
  }

  const handleRenameGame = async (): Promise<boolean> => {
    const input = window.prompt('Nové jméno hry (přejmenuje se i složka ve vaultu):', gameName)
    if (input === null) return false
    const newName = input.trim()
    if (!newName || newName === gameName) return false
    try {
      await api.renameGame(gameName, newName)
      navigate(`/story/${encodeURIComponent(newName)}`, { replace: true })
      return true
    } catch (error) {
      console.error('Přejmenování hry selhalo:', error)
      window.alert(error instanceof Error ? error.message : 'Přejmenování hry selhalo.')
      return false
    }
  }

  const handleClearStory = async (): Promise<boolean> => {
    if (!currentSceneId) return false
    try {
      await api.saveSceneEntries(gameName, currentSceneId, [])
      setStoryEntries([])
      setScenes(prev => prev.map(s => (s.id === currentSceneId ? { ...s, summaryStale: true, entryCount: 0 } : s)))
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
      const resolved = resolveEntries(stored, characters, narrators)
      setCharacters(resolved.characters)
      setStoryEntries(resolved.entries)
      setCurrentSceneId(sceneId)
    } catch (error) {
      console.error('Načtení scény selhalo:', error)
    }
  }

  const handleCreateScene = () => setSceneModal({ mode: 'create' })

  /** Projde scény, které potřebují shrnutí (zastaralé, nebo s replikami a bez shrnutí), nechá je shrnout AI a výsledek rovnou uloží */
  const fillMissingSummaries = async () => {
    if (bulkSummary) return
    const missing = scenes.filter(needsSummary)
    if (missing.length === 0) return
    if (!window.confirm(`Doplnit pomocí AI shrnutí ${missing.length === 1 ? '1 scéně' : `${missing.length} scénám`} (bez shrnutí nebo se zastaralým)? Scény se zpracují postupně.`)) return
    setAiError(null)
    let filled = 0
    let skipped = 0
    const failed: string[] = []
    try {
      for (const [i, scene] of missing.entries()) {
        setBulkSummary({ done: i, total: missing.length, title: scene.title })
        try {
          const { summary, title, quests: proposed } = await api.summarizeScene(gameName, scene.id)
          // Scéna s výchozím názvem „Scéna N“ dostane název z nadpisu H1 prózy / od AI
          const saved = await api.updateScene(gameName, scene.id, { title: title ?? scene.title, summary })
          setScenes(prev => prev.map(s => (s.id === saved.id ? saved : s)))
          addQuestProposals(proposed, saved.title)
          filled++
        } catch (error) {
          // 400 = scéna bez záznamů; 503 (bez klíče) nemá smysl zkoušet dál
          if (error instanceof api.ApiError && error.status === 400) { skipped++; continue }
          failed.push(scene.title)
          if (error instanceof api.ApiError && error.status === 503) {
            setAiError(error.message)
            return
          }
        }
      }
    } finally {
      setBulkSummary(null)
    }
    if (failed.length) setAiError(`Shrnutí se nepodařilo u scén: ${failed.join(', ')} (doplněno ${filled}, přeskočeno bez záznamů ${skipped}).`)
  }

  /** Submit dialogu scény: vytvoří/aktualizuje soubor scény a uloží její obrázek pod jejím názvem */
  const handleSceneSubmit = async (values: SceneFormValues) => {
    const editing = editingScene
    const base: SceneInput = {
      title: values.title,
      description: values.description,
      summary: values.summary,
      characters: values.characters,
      location: values.location,
      order: values.order,
      contextScenes: values.contextScenes,
      mode: values.mode,
      adult: values.adult,
      notes: values.notes,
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
    if (editing) {
      // BE přepsal odkaz na scénu i v nitích
      if (editing.title !== saved.title) {
        setThreads(prev => prev.map(t => (t.scene === editing.title ? { ...t, scene: saved.title } : t)))
      }
    } else {
      setStoryEntries([])
      setCurrentSceneId(saved.id)
    }
    await submitModuleForms(sceneFormHost, saved.id)
  }

  const deleteScene = async (sceneId: string) => {
    const deleted = scenes.find(s => s.id === sceneId)
    await api.deleteScene(gameName, sceneId)
    // BE po smazání přečísluje následující scény
    const remaining = await api.listScenes(gameName)
    setScenes(remaining)
    if (deleted) setThreads(prev => prev.map(t => (t.scene === deleted.title ? { ...t, scene: null } : t)))
    if (sceneId === currentSceneId) {
      const fallback = remaining[remaining.length - 1]
      setCurrentSceneId(null)
      setStoryEntries([])
      if (fallback) await handleSelectScene(fallback.id)
    }
  }

  // ---------- dějové nitě ----------

  const upsertThread = (saved: StoryThread) =>
    setThreads(prev => (prev.some(t => t.id === saved.id) ? prev.map(t => (t.id === saved.id ? saved : t)) : [saved, ...prev]))

  const handleThreadSubmit = async (input: ThreadInput) => {
    const editing = editingThread
    const saved = editing
      ? await api.updateThread(gameName, editing.id, input)
      : await api.createThread(gameName, input)
    upsertThread(saved)
    // BE přepsal název nitě v questech a lore → promítnout do stavu
    if (editing && editing.title !== saved.title) {
      setQuests(prev => prev.map(q => ({ ...q, threads: q.threads.map(n => (n === editing.title ? saved.title : n)) })))
      setLore(prev => prev.map(l => ({ ...l, threads: l.threads.map(n => (n === editing.title ? saved.title : n)) })))
    }
  }

  const deleteThread = async (threadId: string) => {
    const thread = threads.find(t => t.id === threadId)
    await api.deleteThread(gameName, threadId)
    setThreads(prev => prev.filter(t => t.id !== threadId))
    if (thread) {
      setQuests(prev => prev.map(q => ({ ...q, threads: q.threads.filter(n => n !== thread.title) })))
      setLore(prev => prev.map(l => ({ ...l, threads: l.threads.filter(n => n !== thread.title) })))
    }
  }

  /** Částečná úprava nitě přímo ze seznamu (stav, hodiny) – posílá se celá nit, BE ukládá soubor jako celek */
  const patchThread = async (thread: StoryThread, patch: Partial<ThreadInput>) => {
    const { id: _id, createdAt: _c, updatedAt: _u, ...rest } = thread
    try {
      upsertThread(await api.updateThread(gameName, thread.id, { ...rest, ...patch }))
    } catch (error) {
      console.error('Úprava dějové nitě selhala:', error)
    }
  }

  const handleThreadStatusChange = (thread: StoryThread, status: ThreadStatus) => void patchThread(thread, { status })

  const handleThreadClockStep = (thread: StoryThread, delta: 1 | -1) => {
    if (!thread.clock) return
    const current = Math.min(thread.clock.max, Math.max(0, thread.clock.current + delta))
    if (current === thread.clock.current) return
    void patchThread(thread, { clock: { current, max: thread.clock.max } })
  }

  // ---------- frakce ----------

  const upsertFaction = (saved: Faction) =>
    setFactions(prev => (prev.some(f => f.id === saved.id) ? prev.map(f => (f.id === saved.id ? saved : f)) : [...prev, saved]))

  /** Po přejmenování frakce promítnout nový název do vazeb ostatních frakcí a nití (BE to udělal v souborech) */
  const renameFactionLocally = (oldTitle: string, newTitle: string) => {
    setFactions(prev => prev.map(f => ({
      ...f,
      parentFaction: f.parentFaction === oldTitle ? newTitle : f.parentFaction,
      relations: f.relations.map(r => (r.faction === oldTitle ? { ...r, faction: newTitle } : r)),
    })))
    setThreads(prev => prev.map(t => ({ ...t, factions: t.factions.map(n => (n === oldTitle ? newTitle : n)) })))
    setQuests(prev => prev.map(q => ({ ...q, factions: q.factions.map(n => (n === oldTitle ? newTitle : n)) })))
    setLore(prev => prev.map(l => ({ ...l, factions: l.factions.map(n => (n === oldTitle ? newTitle : n)) })))
  }

  const handleFactionSubmit = async (values: FactionFormValues) => {
    const editing = editingFaction
    const base: FactionInput = {
      title: values.title,
      type: values.type,
      status: values.status,
      stance: values.stance,
      leader: values.leader,
      parentFaction: values.parentFaction,
      goals: values.goals,
      characters: values.characters,
      locations: values.locations,
      relations: values.relations,
      description: values.description,
      secrets: values.secrets,
    }
    // Nejdřív frakce (kontrola duplicitního názvu), teprve pak emblém pojmenovaný podle ní
    let saved = editing
      ? await api.updateFaction(gameName, editing.id, { ...base, emblem: values.emblem === null ? null : undefined })
      : await api.createFaction(gameName, base)
    if (values.emblem) {
      const ref = await api.storeImage(gameName, 'faction', values.emblem, saved.title)
      saved = await api.updateFaction(gameName, saved.id, { ...base, emblem: ref })
    }
    upsertFaction(saved)
    if (editing && editing.title !== saved.title) renameFactionLocally(editing.title, saved.title)
  }

  const deleteFaction = async (factionId: string) => {
    const faction = factions.find(f => f.id === factionId)
    await api.deleteFaction(gameName, factionId)
    setFactions(prev => prev
      .filter(f => f.id !== factionId)
      .map(f => (faction ? {
        ...f,
        parentFaction: f.parentFaction === faction.title ? null : f.parentFaction,
        relations: f.relations.filter(r => r.faction !== faction.title),
      } : f)))
    if (faction) setThreads(prev => prev.map(t => ({ ...t, factions: t.factions.filter(n => n !== faction.title) })))
    if (faction) setQuests(prev => prev.map(q => ({ ...q, factions: q.factions.filter(n => n !== faction.title) })))
    if (faction) setLore(prev => prev.map(l => ({ ...l, factions: l.factions.filter(n => n !== faction.title) })))
  }

  const handleFactionStanceChange = async (faction: Faction, stance: FactionStance) => {
    const { id: _id, createdAt: _c, updatedAt: _u, emblem: _e, ...rest } = faction
    try {
      upsertFaction(await api.updateFaction(gameName, faction.id, { ...rest, stance }))
    } catch (error) {
      console.error('Úprava frakce selhala:', error)
    }
  }

  /** Z detailu entity přeskočit na jinou entitu (zavře aktuální dialog) */
  const closeEntityModals = () => { setThreadModal(null); setQuestModal(null); setFactionModal(null); setLocationModal(null); setLoreModal(null); setSceneModal(null) }
  const openFaction = (faction: Faction) => { closeEntityModals(); setFactionModal({ mode: 'edit', id: faction.id }) }
  const openThread = (thread: StoryThread) => { closeEntityModals(); setThreadModal({ mode: 'edit', id: thread.id }) }
  const openQuest = (quest: Quest) => { closeEntityModals(); setQuestModal({ mode: 'edit', id: quest.id }) }
  const openLocation = (location: StoryLocation) => { closeEntityModals(); setLocationModal({ mode: 'edit', id: location.id }) }
  const openLore = (entry: LoreEntry) => { closeEntityModals(); setLoreModal({ mode: 'edit', id: entry.id }) }
  const openScene = (scene: SceneMeta) => { closeEntityModals(); setSceneModal({ mode: 'edit', id: scene.id }) }

  // ---------- questy ----------

  const upsertQuest = (saved: Quest) =>
    setQuests(prev => (prev.some(q => q.id === saved.id) ? prev.map(q => (q.id === saved.id ? saved : q)) : [saved, ...prev]))

  /** Přidá questy navržené AI při shrnutí scény k posouzení; vynechá názvy, které už mezi questy nebo návrhy jsou */
  const addQuestProposals = (proposed: QuestProposal[], sceneTitle: string) => {
    if (!proposed.length) return
    setQuestProposals(prev => {
      const taken = new Set([...quests.map(q => q.title), ...prev.map(p => p.title)].map(t => t.trim().toLocaleLowerCase('cs')))
      const fresh = proposed
        .filter(p => !taken.has(p.title.trim().toLocaleLowerCase('cs')))
        .map((p, i) => ({ ...p, key: `${Date.now()}-${i}-${p.title}`, sceneTitle }))
      return fresh.length ? [...prev, ...fresh] : prev
    })
  }

  /** Schválení návrhu questu: vznikne quest jen s názvem a popisem (stav „k dispozici“), návrh zmizí ze seznamu */
  const acceptQuestProposal = async (proposal: PendingQuestProposal) => {
    const saved = await api.createQuest(gameName, { title: proposal.title, description: proposal.description, status: 'available' })
    upsertQuest(saved)
    setQuestProposals(prev => prev.filter(p => p.key !== proposal.key))
  }

  const handleQuestSubmit = async (input: QuestInput) => {
    const editing = editingQuest
    const saved = editing
      ? await api.updateQuest(gameName, editing.id, input)
      : await api.createQuest(gameName, input)
    upsertQuest(saved)
    // BE přepsal název v nadřazených vazbách ostatních questů a v lore → promítnout do stavu
    if (editing && editing.title !== saved.title) {
      setQuests(prev => prev.map(q => (q.parentQuest === editing.title ? { ...q, parentQuest: saved.title } : q)))
      setLore(prev => prev.map(l => ({ ...l, quests: l.quests.map(n => (n === editing.title ? saved.title : n)) })))
    }
  }

  const deleteQuest = async (questId: string) => {
    const quest = quests.find(q => q.id === questId)
    await api.deleteQuest(gameName, questId)
    setQuests(prev => prev
      .filter(q => q.id !== questId)
      .map(q => (quest && q.parentQuest === quest.title ? { ...q, parentQuest: null } : q)))
    if (quest) setLore(prev => prev.map(l => ({ ...l, quests: l.quests.filter(n => n !== quest.title) })))
  }

  /** Rychlá změna stavu ze seznamu – posílá se celý quest, BE ukládá soubor jako celek */
  const handleQuestStatusChange = async (quest: Quest, status: QuestStatus) => {
    const { id: _id, createdAt: _c, updatedAt: _u, ...rest } = quest
    try {
      upsertQuest(await api.updateQuest(gameName, quest.id, { ...rest, status }))
    } catch (error) {
      console.error('Úprava questu selhala:', error)
    }
  }

  // ---------- lokace ----------

  const upsertLocation = (saved: StoryLocation) =>
    setLocations(prev => (prev.some(l => l.id === saved.id) ? prev.map(l => (l.id === saved.id ? saved : l)) : [...prev, saved]))

  /** Po přejmenování lokace promítnout nový název do všech vazeb (BE to udělal v souborech) */
  const renameLocationLocally = (oldTitle: string, newTitle: string) => {
    const rename = (n: string) => (n === oldTitle ? newTitle : n)
    setLocations(prev => prev.map(l => (l.parentLocation === oldTitle ? { ...l, parentLocation: newTitle } : l)))
    setScenes(prev => prev.map(s => (s.location === oldTitle ? { ...s, location: newTitle } : s)))
    setThreads(prev => prev.map(t => ({ ...t, locations: t.locations.map(rename) })))
    setQuests(prev => prev.map(q => ({ ...q, locations: q.locations.map(rename) })))
    setFactions(prev => prev.map(f => ({ ...f, locations: f.locations.map(rename) })))
    setLore(prev => prev.map(l => ({ ...l, locations: l.locations.map(rename) })))
  }

  const handleLocationSubmit = async (values: LocationFormValues) => {
    const editing = editingLocation
    const base: LocationInput = {
      title: values.title,
      type: values.type,
      status: values.status,
      parentLocation: values.parentLocation,
      description: values.description,
      secrets: values.secrets,
    }
    // Nejdřív lokace (kontrola duplicitního názvu a cyklu v hierarchii), teprve pak obrázek pojmenovaný podle ní
    let saved = editing
      ? await api.updateLocation(gameName, editing.id, { ...base, image: values.image === null ? null : undefined })
      : await api.createLocation(gameName, base)
    if (values.image) {
      const ref = await api.storeImage(gameName, 'location', values.image, saved.title)
      saved = await api.updateLocation(gameName, saved.id, { ...base, image: ref })
    }
    upsertLocation(saved)
    if (editing && editing.title !== saved.title) renameLocationLocally(editing.title, saved.title)
  }

  const deleteLocation = async (locationId: string) => {
    const location = locations.find(l => l.id === locationId)
    await api.deleteLocation(gameName, locationId)
    setLocations(prev => prev
      .filter(l => l.id !== locationId)
      .map(l => (location && l.parentLocation === location.title ? { ...l, parentLocation: null } : l)))
    if (!location) return
    const without = (names: string[]) => names.filter(n => n !== location.title)
    setScenes(prev => prev.map(s => (s.location === location.title ? { ...s, location: null } : s)))
    setThreads(prev => prev.map(t => ({ ...t, locations: without(t.locations) })))
    setQuests(prev => prev.map(q => ({ ...q, locations: without(q.locations) })))
    setFactions(prev => prev.map(f => ({ ...f, locations: without(f.locations) })))
    setLore(prev => prev.map(l => ({ ...l, locations: without(l.locations) })))
  }

  /** Rychlá změna stavu ze seznamu – posílá se celá lokace, BE ukládá soubor jako celek */
  const handleLocationStatusChange = async (location: StoryLocation, status: LocationStatus) => {
    const { id: _id, createdAt: _c, updatedAt: _u, image: _i, ...rest } = location
    try {
      upsertLocation(await api.updateLocation(gameName, location.id, { ...rest, status }))
    } catch (error) {
      console.error('Úprava lokace selhala:', error)
    }
  }

  // ---------- lore ----------

  const upsertLore = (saved: LoreEntry) =>
    setLore(prev => (prev.some(l => l.id === saved.id) ? prev.map(l => (l.id === saved.id ? saved : l)) : [saved, ...prev]))

  const handleLoreSubmit = async (input: LoreInput) => {
    const editing = editingLore
    const saved = editing
      ? await api.updateLore(gameName, editing.id, input)
      : await api.createLore(gameName, input)
    upsertLore(saved)
  }

  const deleteLore = async (loreId: string) => {
    await api.deleteLore(gameName, loreId)
    setLore(prev => prev.filter(l => l.id !== loreId))
  }

  /** Rychlá změna osy znalost / pravdivost ze seznamu */
  const patchLore = async (entry: LoreEntry, patch: Partial<LoreInput>) => {
    const { id: _id, createdAt: _c, updatedAt: _u, ...rest } = entry
    try {
      upsertLore(await api.updateLore(gameName, entry.id, { ...rest, ...patch }))
    } catch (error) {
      console.error('Úprava záznamu lore selhala:', error)
    }
  }
  const handleLoreKnowledgeChange = (entry: LoreEntry, knowledge: LoreKnowledge) => void patchLore(entry, { knowledge })
  const handleLoreTruthChange = (entry: LoreEntry, truth: LoreTruth) => void patchLore(entry, { truth })

  // ---------- moduly (docs/ARCHITECTURE_MODULES.md §8) ----------

  const campaignSnapshot = useMemo<CampaignSnapshot>(() => ({
    gameName,
    setup: { ...currentSettings, characters, narrators, modules },
    scenes,
    threads,
    quests,
    factions,
    locations,
    lore,
    currentScene,
    currentEntries: toApiEntries(storyEntries),
    aiSuggestion,
    aiBusy,
  }), [gameName, currentSettings, characters, narrators, modules, scenes, threads, quests, factions, locations, lore, currentScene, storyEntries, aiSuggestion, aiBusy])

  useEffect(() => { moduleRuntime.emit('scene.changed', { sceneId: currentSceneId }) }, [moduleRuntime, currentSceneId])

  const moduleActions: Pick<CampaignActions, 'reload' | 'generateNarrator' | 'notify'> = {
    reload: async () => {
      if (!(await reloadFromVault())) throw new Error('Kampaň se nepodařilo znovu načíst.')
    },
    generateNarrator: prompt => { void (prompt === undefined ? handleGenerateAi() : handlePromptAi(prompt)) },
    notify: (message, kind = 'info') => setModuleNotice({ message, kind }),
  }

  /** Rozpracovaný návrh AI patřící aktuální scéně, který má ještě co schvalovat */
  const activeSuggestion = aiSuggestion && aiSuggestion.sceneId === currentSceneId && aiSuggestion.entries.length > 0 ? aiSuggestion : null
  /** Schvalování „v textu“: první replika návrhu vykreslená StoryPanelem jako běžný záznam + tlačítka pod ní */
  let inlinePending: { entry: (typeof displayEntries)[number]; footer: ReactNode } | null = null
  if (activeSuggestion && currentAiReview === 'inline') {
    const first = activeSuggestion.entries[0]
    const resolved = resolveEntries([first], characters, narrators).entries[0]
    inlinePending = {
      entry: {
        ...resolved,
        id: `pending-${activeSuggestion.id}-${first.id}`,
        character: resolved.character ? toDisplay(resolved.character) : null,
        narrator: resolved.narrator ? { id: resolved.narrator.id, name: resolved.narrator.name, label: narratorDisplayName(campaignNarrator, resolved.narrator.name), image: assetUrl(gameName, resolved.narrator.image, assetVersion) } : null,
        backgroundImage: undefined,
      },
      footer: (
        <AiInlineReview
          key={`${activeSuggestion.id}:${first.id}`}
          suggestion={activeSuggestion}
          busy={aiBusy}
          onAccept={entry => void handleAcceptSuggestion(entry)}
          onReject={(reason, regenerate, prompt) => void handleRejectSuggestion(reason, regenerate, prompt)}
        />
      ),
    }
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
          hint={isProse ? (preferences.interactiveAutoProseImage ? 'Obrázek z textu, ke kterému doscrolluješ, se zobrazí tady.' : 'Klikni na obrázek v textu – zobrazí se tady.') : undefined}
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
        onCharacterDelete={handleCharacterDelete}
        onExportMarkdown={handleExportMarkdown}
        onExportGame={() => setShowExportModal(true)}
        onRenameGame={handleRenameGame}
        onSelectNarrator={() => setShowNarratorPicker(true)}
        onOpenAi={() => { if (currentScene) setShowAiModal(true) }}
        onOpenRules={() => setShowRulesModal(true)}
        onOpenCampaignSettings={() => setShowCampaignSettings(true)}
        onOpenAiProviders={() => setShowAiProvidersModal(true)}
        onOpenBackground={currentScene ? () => setSceneBackgroundOpen(true) : undefined}
        onOpenImageLibrary={() => setImageLibraryOpen(true)}
        aiEnabled={currentScene?.ai ?? false}
        aiBusy={aiBusy}
        onOpenSession={() => setShowSessionModal(true)}
        sessionRunning={sessionTimer.running}
        sessionPaused={!sessionTimer.running && sessionTimer.elapsed > 0}
        onToggleThreads={() => setSidePanel(p => (p === 'threads' ? null : 'threads'))}
        onToggleFactions={() => setSidePanel(p => (p === 'factions' ? null : 'factions'))}
        onToggleQuests={() => setSidePanel(p => (p === 'quests' ? null : 'quests'))}
        onToggleLocations={() => setSidePanel(p => (p === 'locations' ? null : 'locations'))}
        onToggleLore={() => setSidePanel(p => (p === 'lore' ? null : 'lore'))}
        threadsOpen={sidePanel === 'threads'}
        factionsOpen={sidePanel === 'factions'}
        questsOpen={sidePanel === 'quests'}
        locationsOpen={sidePanel === 'locations'}
        loreOpen={sidePanel === 'lore'}
        openThreadCount={openThreadCount}
        activeFactionCount={activeFactionCount}
        activeQuestCount={activeQuestCount}
        locationCount={locations.length}
        loreCount={lore.length}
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
        onShowSummaries={() => setShowSceneSummaries(true)}
        onFillSummaries={fillMissingSummaries}
        summaryProgress={bulkSummary}
        showAiPrompts={currentScene?.ai || hasAiPrompts ? showAiPrompts : undefined}
        onShowAiPromptsChange={setShowAiPrompts}
        onImagePrompt={() => setShowImagePrompt(true)}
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
            <ProseEditor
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
              onCorrect={blocks => api.correctScene(gameName, currentScene.id, blocks)}
              speakers={[narratorLabel, ...displayCharacters.map(c => c.nickname)]}
              onToggleInteractive={() => setInteractive(v => !v)}
              interactive={interactiveView}
              onImageClick={url => setInteractiveImage({ sceneId: currentScene.id, url })}
              onVisibleImageChange={preferences.interactiveAutoProseImage ? url => setInteractiveImage(url ? { sceneId: currentScene.id, url } : null) : undefined}
              imageIcons={preferences.interactiveProseImageIcons}
              shownImage={interactiveViewImage}
              onImageIconsChange={icons => setPreferences(prev => ({ ...prev, interactiveProseImageIcons: icons }))}
              soundsEnabled
              imageIconLayout
              className={interactiveView ? 'flex-1 min-h-0 flex flex-col overflow-hidden' : undefined}
            />
          ) : (
          <>
          <StoryPanel
            entries={displayEntries}
            allEntries={storyEntries}
            onPortraitClick={handlePortraitClick}
            onEntryDelete={handleEntryDelete}
            onEntryEdit={handleEntryEdit}
            speakerOptions={{ characters: displayCharacters, narrators: displayNarrators }}
            narratorName={narratorLabel}
            onEntrySpeakerChange={handleEntrySpeakerChange}
            darkenEntries={!darkBackground}
            pending={inlinePending}
            onActiveBackgroundChange={setActiveBackgroundId}
            onBackgroundEntryClick={id => setBackgroundEntryModal({ mode: 'edit', id })}
            onBackgroundImageClick={autoBackground ? undefined : handleBackgroundImageClick}
            shownBackgroundId={shownBackgroundId}
            onBackgroundClick={displayBackground ? () => setSelectedPortrait({ image: displayBackground, character: 'Pozadí' }) : undefined}
          />
          {/* Nové questy navržené AI při shrnutí scén – schválit / zamítnout */}
          <QuestProposalsPanel
            proposals={questProposals}
            onAccept={acceptQuestProposal}
            onReject={key => setQuestProposals(prev => prev.filter(p => p.key !== key))}
            onClose={() => setQuestProposals([])}
            darken={!darkBackground}
          />
          {/* Režie Directoru: puls kampaně + brief pro další beat (viditelný krok před psaním AI) */}
          {directorState && showDirector && (
            <DirectorPanel
              state={directorState}
              busy={directorBusy}
              aiBusy={aiBusy}
              suggestionPending={!!aiSuggestion && !!directorState.brief && (aiSuggestion.moduleTags['experimental-narrator'] as { briefId?: string } | undefined)?.briefId === directorState.brief.id}
              canWrite={!!currentScene?.ai && !!currentNarrator}
              threadOptions={threads.filter(t => OPEN_THREAD_STATUSES.includes(t.status)).map(t => t.title)}
              questOptions={quests.filter(q => q.status === 'active' || q.status === 'available').map(q => q.title)}
              onCreate={seed => void handleCreateBrief(seed)}
              onPatch={patch => void handlePatchBrief(patch)}
              onSkip={() => void handleSkipBrief()}
              onWrite={() => { if (currentSceneId) runAi(currentSceneId).catch(() => { /* chyba je v aiError */ }) }}
              onClose={() => setDirectorOpenFor(null)}
              onPulseOverride={override => void handlePulseOverride(override)}
              onResolveEvent={outcome => void handleCreateBrief(undefined, { outcome })}
              onAbandonEvent={() => void handleAbandonEvent()}
              darken={!darkBackground}
            />
          )}
          {/* Panely modulů ukotvené ke scéně */}
          {currentSceneId && <ModuleSlot name="scene.dock" sceneId={currentSceneId} />}
          {/* Návrh AI vypravěče k přijetí / odmítnutí (schvalování „panel“; „v textu“ řeší StoryPanel přes `pending`) */}
          {activeSuggestion && currentAiReview === 'panel' && (
            <AiSuggestionPanel
              key={`${activeSuggestion.id}:${activeSuggestion.entries[0].id}`}
              suggestion={activeSuggestion}
              speakerOptions={{ characters: displayCharacters, narrators: displayNarrators }}
              narratorName={narratorLabel}
              busy={aiBusy}
              onAccept={entry => void handleAcceptSuggestion(entry)}
              onReject={(reason, regenerate, prompt) => void handleRejectSuggestion(reason, regenerate, prompt)}
              darken={!darkBackground}
            />
          )}
          {/* Stav AI vypravěče: generování / chyba */}
          {((aiBusy && !(aiAccepting && currentAiReview === 'inline')) || aiError) && (
            <div
              className={`flex-shrink-0 mx-4 mb-2 px-4 py-2 rounded-lg border text-sm flex items-center gap-3 ${
                aiError ? 'bg-red-900/70 border-red-500 text-red-100' : 'bg-cyan-950/80 border-cyan-500 text-cyan-100'
              }`}
            >
              <span className={`flex-1 ${aiBusy ? 'animate-pulse' : ''}`}>
                {aiBusy ? `🤖 ${currentNarratorLabel ?? narratorLabel} píše…` : `🤖 AI: ${aiError}`}
              </span>
              {aiError && currentSceneId && (
                <button
                  type="button"
                  onClick={() => void runAi(currentSceneId).catch(() => { /* chyba je v aiError */ })}
                  className="px-3 py-1 rounded-md border border-red-300/60 hover:border-red-200 transition-colors"
                >
                  Zkusit znovu
                </button>
              )}
              {aiError && (
                <button type="button" onClick={() => setAiError(null)} title="Skrýt" className="px-2 py-1 rounded-md border border-red-300/60 hover:border-red-200 transition-colors">
                  ✕
                </button>
              )}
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
            narratorName={currentNarratorLabel}
            onCreateNarrator={() => setNarratorModal({ mode: 'create' })}
            onAddEntry={handleAddEntry}
            onGenerateAi={currentScene?.ai && currentNarrator ? handleGenerateAi : undefined}
            onPromptAi={currentScene?.ai && currentNarrator ? () => setAiPromptModal('') : undefined}
            aiBusy={aiBusy}
            onToggleDirector={directorAvailable && currentScene?.ai && currentNarrator ? () => setDirectorOpenFor(prev => (prev === currentSceneId ? null : currentSceneId)) : undefined}
            directorOpen={showDirector || !!directorState?.brief}
            briefPending={!!directorState?.brief}
            darkBackground={darkBackground}
            onDarkBackgroundChange={currentScene ? value => void handleDarkBackgroundChange(value) : undefined}
            onOpenBackground={currentScene ? () => setSceneBackgroundOpen(true) : undefined}
            onInsertBackground={currentScene ? () => setBackgroundEntryModal({ mode: 'create' }) : undefined}
            onToggleInteractive={currentScene ? () => setInteractive(v => !v) : undefined}
            interactive={interactiveView}
            onCorrectScene={currentScene ? () => void handleCorrectScene() : undefined}
            correctionBusy={!!sceneCorrection?.busy && sceneCorrection.sceneId === currentSceneId}
          />
          </>
          )}
        </div>

        {/* Postranní panel kampaně: dějové nitě | frakce | questy | lokace | lore */}
        {sidePanel && !interactiveView && (
          <SidePanel
            tab={sidePanel}
            onTabChange={setSidePanel}
            counts={{ threads: openThreadCount, factions: activeFactionCount, quests: activeQuestCount, locations: locations.length, lore: lore.length }}
            onClose={() => setSidePanel(null)}
          >
            {sidePanel === 'threads' ? (
              <ThreadsPanel
                threads={threads}
                onCreate={() => setThreadModal({ mode: 'create' })}
                onEdit={(t) => setThreadModal({ mode: 'edit', id: t.id })}
                onStatusChange={handleThreadStatusChange}
                onClockStep={handleThreadClockStep}
              />
            ) : sidePanel === 'factions' ? (
              <FactionsPanel
                factions={displayFactions}
                onCreate={() => setFactionModal({ mode: 'create' })}
                onEdit={(f) => setFactionModal({ mode: 'edit', id: f.id })}
                onStanceChange={handleFactionStanceChange}
              />
            ) : sidePanel === 'quests' ? (
              <QuestsPanel
                quests={displayQuests}
                characterOptions={characterOptions}
                onCreate={() => setQuestModal({ mode: 'create' })}
                onEdit={(q) => setQuestModal({ mode: 'edit', id: q.id })}
                onStatusChange={handleQuestStatusChange}
              />
            ) : sidePanel === 'locations' ? (
              <LocationsPanel
                locations={displayLocations}
                onCreate={() => setLocationModal({ mode: 'create' })}
                onEdit={(l) => setLocationModal({ mode: 'edit', id: l.id })}
                onStatusChange={handleLocationStatusChange}
              />
            ) : (
              <LorePanel
                lore={lore}
                onCreate={() => setLoreModal({ mode: 'create' })}
                onEdit={(l) => setLoreModal({ mode: 'edit', id: l.id })}
                onKnowledgeChange={handleLoreKnowledgeChange}
                onTruthChange={handleLoreTruthChange}
              />
            )}
          </SidePanel>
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

      {/* AI vypravěč pro aktuální scénu – vykreslen před výběrem vypravěče a pravidly, aby se dialogy otevřené z něj zobrazily nad ním */}
      {showAiModal && currentScene && (
        <AiSceneModal
          key={currentScene.id}
          sceneId={currentScene.id}
          sceneTitle={currentScene.title}
          characters={displayCharacters.filter(c => !c.id.startsWith('tmp-')).map(c => ({ name: c.name, nickname: c.nickname, image: c.image }))}
          settings={{ enabled: currentScene.ai, aiCharacters: currentScene.aiCharacters, aiPrompt: currentScene.aiPrompt, aiMode: currentScene.aiMode, rulesInAi: currentScene.rulesInAi, aiReview: currentScene.aiReview }}
          narrator={currentNarrator ? { name: currentNarratorLabel ?? currentNarrator.name, image: assetUrl(gameName, currentNarrator.image, assetVersion), hasPrompt: currentNarrator.aiPrompt.trim().length > 0 } : null}
          director={directorState}
          hasRules={rules.trim().length > 0}
          onSave={handleAiSettingsSave}
          onSelectNarrator={() => setShowNarratorPicker(true)}
          onEditNarrator={() => { if (currentNarrator) setNarratorModal({ mode: 'edit', id: currentNarrator.id }) }}
          onOpenRules={() => setShowRulesModal(true)}
          onGenerate={() => runAi(currentScene.id)}
          busy={aiBusy}
          onClose={() => setShowAiModal(false)}
          moduleForm={aiSceneFormHost.form}
        />
      )}

      {/* Výběr aktuálního vypravěče */}
      {showNarratorPicker && (
        <NarratorPickerModal
          narrators={displayNarrators}
          currentId={currentNarrator?.id ?? null}
          narratorName={campaignNarrator}
          onNarratorNameChange={setCampaignNarrator}
          onSelect={handleSelectNarrator}
          onEdit={(id) => setNarratorModal({ mode: 'edit', id })}
          onCreate={() => setNarratorModal({ mode: 'create' })}
          onClose={() => setShowNarratorPicker(false)}
        />
      )}

      {/* Vytvoření / úprava vypravěče (nad výběrem) */}
      {narratorModal && (
        <NarratorModal
          key={narratorModal.mode === 'edit' ? narratorModal.id : 'new'}
          narrator={editingNarrator}
          image={editingNarrator ? assetUrl(gameName, editingNarrator.image, assetVersion) : null}
          onSubmit={handleNarratorSubmit}
          onDelete={editingNarrator ? () => deleteNarrator(editingNarrator.id) : undefined}
          onClose={() => setNarratorModal(null)}
        />
      )}

      {/* Nastavení kampaně – přehled všeho, co se ukládá pro celou kampaň; pravidla a AI se otevírají nad ním */}
      {showCampaignSettings && (
        <CampaignSettingsModal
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
      {showAiProvidersModal && <AiSettingsModal game={gameName} onClose={() => setShowAiProvidersModal(false)} />}

      {showRulesModal && (
        <RulesModal
          rules={rules}
          rulesSystem={rulesSystem}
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

      {/* Jednorázový prompt pro AI vypravěče */}
      {aiPromptModal !== null && currentNarrator && (
        <AiPromptModal
          narratorName={currentNarratorLabel ?? currentNarrator.name}
          initialPrompt={aiPromptModal}
          onSubmit={handlePromptAi}
          onClose={() => setAiPromptModal(null)}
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
          onSubmit={handleCharacterSubmit}
          onDelete={editingCharacter ? () => deleteCharacter(editingCharacter.id) : undefined}
          onClose={() => setCharacterModal(null)}
        />
      )}
      {/* Výběr postav aktuální scény („+“ v pásu postav) */}
      {characterPickerOpen && currentScene && (
        <CharacterPickerModal
          game={gameName}
          title={`Postavy ve scéně „${currentScene.title}“`}
          allCharacters={sceneCharacterOptions}
          selected={currentScene.characters}
          onConfirm={handleCharacterPickerConfirm}
          onCreateCharacter={createCharacterFromSceneModal}
          onClose={() => setCharacterPickerOpen(false)}
        />
      )}
      {/* Vytvoření / úprava dějové nitě */}
      {threadModal && (
        <ThreadModal
          key={threadModal.mode === 'edit' ? threadModal.id : 'new'}
          thread={editingThread}
          allCharacters={characterOptions}
          allFactions={factionOptions}
          allLocations={locationOptions}
          sceneTitles={scenes.map(s => s.title)}
          defaultScene={currentScene?.title ?? null}
          relatedQuests={threadQuests}
          relatedLore={threadLore}
          onOpenQuest={openQuest}
          onOpenLore={openLore}
          onSubmit={handleThreadSubmit}
          onDelete={editingThread ? () => deleteThread(editingThread.id) : undefined}
          onClose={() => setThreadModal(null)}
        />
      )}
      {/* Vytvoření / úprava questu */}
      {questModal && (
        <QuestModal
          key={questModal.mode === 'edit' ? questModal.id : 'new'}
          quest={editingQuest}
          allCharacters={characterOptions}
          allFactions={factionOptions}
          allLocations={locationOptions}
          allThreads={threads}
          otherQuests={quests.filter(q => q.id !== editingQuest?.id)}
          childQuests={questChildren}
          relatedLore={questLore}
          onSubmit={handleQuestSubmit}
          onDelete={editingQuest ? () => deleteQuest(editingQuest.id) : undefined}
          onOpenQuest={openQuest}
          onOpenThread={openThread}
          onOpenLore={openLore}
          onClose={() => setQuestModal(null)}
        />
      )}
      {/* Vytvoření / úprava frakce */}
      {factionModal && (
        <FactionModal
          key={factionModal.mode === 'edit' ? factionModal.id : 'new'}
          faction={editingFaction}
          emblem={editingFaction ? assetUrl(gameName, editingFaction.emblem, assetVersion) : null}
          allCharacters={characterOptions}
          allLocations={locationOptions}
          otherFactions={factions.filter(f => f.id !== editingFaction?.id)}
          subfactions={factionSubfactions}
          incomingRelations={factionIncomingRelations}
          relatedThreads={factionThreads}
          relatedLore={factionLore}
          onSubmit={handleFactionSubmit}
          onDelete={editingFaction ? () => deleteFaction(editingFaction.id) : undefined}
          onOpenFaction={openFaction}
          onOpenThread={openThread}
          onOpenLore={openLore}
          onClose={() => setFactionModal(null)}
        />
      )}
      {/* Vytvoření / úprava lokace */}
      {locationModal && (
        <LocationModal
          key={locationModal.mode === 'edit' ? locationModal.id : 'new'}
          location={editingLocation}
          image={editingLocation ? assetUrl(gameName, editingLocation.image, assetVersion) : null}
          defaultParent={locationModal.mode === 'create' ? locationModal.parent ?? null : null}
          otherLocations={locations.filter(l => l.id !== editingLocation?.id)}
          childLocations={locationChildren}
          relatedScenes={locationScenes}
          relatedThreads={locationThreads}
          relatedQuests={locationQuests}
          relatedFactions={locationFactions}
          relatedLore={locationLore}
          onSubmit={handleLocationSubmit}
          onDelete={editingLocation ? () => deleteLocation(editingLocation.id) : undefined}
          onCreateChild={editingLocation ? () => setLocationModal({ mode: 'create', parent: editingLocation.title }) : undefined}
          onOpenLocation={openLocation}
          onOpenScene={openScene}
          onOpenThread={openThread}
          onOpenQuest={openQuest}
          onOpenFaction={openFaction}
          onOpenLore={openLore}
          onClose={() => setLocationModal(null)}
        />
      )}
      {/* Vytvoření / úprava záznamu lore */}
      {loreModal && (
        <LoreModal
          key={loreModal.mode === 'edit' ? loreModal.id : 'new'}
          entry={editingLore}
          allCharacters={characterOptions}
          allLocations={locationOptions}
          allFactions={factionOptions}
          allQuests={questOptions}
          allThreads={threadOptions}
          onSubmit={handleLoreSubmit}
          onDelete={editingLore ? () => deleteLore(editingLore.id) : undefined}
          onClose={() => setLoreModal(null)}
        />
      )}
      {/* Přehled shrnutí všech scén (📚 v pásu scén); úprava scény se otevře nad ním */}
      {showSceneSummaries && (
        <SceneSummariesModal
          scenes={scenes}
          currentSceneId={currentSceneId}
          onOpenScene={handleSelectScene}
          onEditScene={(id) => setSceneModal({ mode: 'edit', id })}
          suspended={sceneModal !== null}
          onClose={() => setShowSceneSummaries(false)}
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
          defaultAdult={preferences.newSceneAdult}
          defaultTitle={`Scéna ${scenes.length + 1}`}
          defaultCharacters={scenes.length > 0 ? scenes[scenes.length - 1].characters : sceneCharacterOptions.map(c => c.name)}
          defaultLocation={scenes.length > 0 ? scenes[scenes.length - 1].location : null}
          allCharacters={sceneCharacterOptions}
          allLocations={locations}
          allNotes={notes}
          defaultNotes={scenes.length > 0 ? scenes[scenes.length - 1].notes : []}
          required={scenes.length === 0}
          onSubmit={handleSceneSubmit}
          onCreateCharacter={createCharacterFromSceneModal}
          onSummarize={editingScene ? () => api.summarizeScene(gameName, editingScene.id).then(r => { addQuestProposals(r.quests, r.title ?? editingScene.title); return r }) : undefined}
          onSuggestContextScenes={editingScene ? () => api.suggestContextScenes(gameName, editingScene.id).then(r => r.scenes) : undefined}
          onDelete={editingScene ? () => deleteScene(editingScene.id) : undefined}
          onClose={() => setSceneModal(null)}
        />
      )}
      {/* Knihovna obrázků kampaně otevřená z horní lišty (jen prohlížení a správa, bez výběru) */}
      {imageLibraryOpen && (
        <ProseImageLibraryModal game={gameName} onChanged={handleProseLibraryChanged} onClose={() => setImageLibraryOpen(false)} />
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
