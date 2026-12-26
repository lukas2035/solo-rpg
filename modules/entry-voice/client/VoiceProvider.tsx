import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  useAssetUrlResolver,
  useCampaign,
  useCampaignActions,
  useCampaignEvent,
  useEntryHighlight,
  useEntryPicker,
  useModule,
  useProseBlockHighlight,
  useProseBlockIds,
  useProseBlockPicker,
  type EntryPicker,
} from '@solo-rpg/module-sdk/client'
import { proseTextBlocks } from '@solo-rpg/shared'
import {
  DEFAULT_SETTINGS,
  speechText,
  textHash,
  VoiceSettingsSchema,
  type AltVoiceOption,
  type ProseVoice,
  type SceneRecording,
  type SceneVoices,
  type VoiceCast,
  type VoiceSettings,
} from '../shared/index.js'
import { VoiceContext, type BulkState, type ListenState, type VoiceContextValue, type VoiceMode } from './voiceContext.js'

const errorMessage = (error: unknown, fallback: string) => (error instanceof Error && error.message ? error.message : fallback)
const scenePath = (sceneId: string) => `/scenes/${encodeURIComponent(sceneId)}`
const castPath = (sceneId: string) => `/data/voiceCast?entity=${encodeURIComponent(sceneId)}`
/** Cesta k nahrávce repliky hrané scény / odstavce prózy */
const itemPath = (sceneId: string, mode: VoiceMode, itemId: string) =>
  `${scenePath(sceneId)}/${mode === 'prose' ? 'blocks' : 'entries'}/${encodeURIComponent(itemId)}`

/** Replika hrané scény nebo odstavec prózy – to, co se namlouvá a přehrává (v pořadí scény) */
interface VoiceItem {
  id: string
  text: string
}

/** Načtené nahrávky scény, (u prózy) zda je namlouvání zapnuté a postavy čtené ve scéně alternativním hlasem */
interface LoadedScene {
  sceneId: string
  voices: SceneVoices
  proseEnabled: boolean
  castAlt: string[]
}
/** Kolik automatických namlouvání smí běžet souběžně (hlasová AI má limit souběžných požadavků podle tarifu) */
const AUTO_PARALLEL = 3
/** Jak dlouho čekat, než se replika z události objeví ve stavu editoru */
const AUTO_ENTRY_WAIT_MS = 5000

/** Automatické namlouvání jedné repliky (fronta v pořadí odeslání) */
interface AutoJob {
  sceneId: string
  entryId: string
  /** Text přepsala AI – namluví se znovu, jen pokud už replika nahrávku měla */
  edited: boolean
  at: number
  state: 'waiting' | 'running' | 'done' | 'skipped'
}
/** Úprava úlohy ve frontě (fronta žije v ref, mimo stav Reactu) */
const updateJob = (job: AutoJob, change: Partial<AutoJob>) => { Object.assign(job, change) }

const IDLE: ListenState = { entry: null, waiting: false, paused: false, loop: false }

/**
 * Nahrávky replik aktuální hrané scény (nebo odstavců prózy), namlouvání (ruční, hromadné, automatické) a přehrávání –
 * sdílí je sloty modulu
 */
export function VoiceProvider({ children }: { children: ReactNode }) {
  const { currentScene, currentEntries, currentProse } = useCampaign()
  const { notify, saveProse, clearProseBlockIds } = useCampaignActions()
  const { api, settings: rawSettings, saveSettings } = useModule<VoiceSettings>()
  const settings = useMemo(() => {
    const parsed = VoiceSettingsSchema.safeParse(rawSettings)
    return parsed.success ? parsed.data : DEFAULT_SETTINGS
  }, [rawSettings])

  const mode: VoiceMode | null = currentScene ? (currentScene.mode === 'prose' ? 'prose' : 'play') : null
  const currentSceneId = currentScene?.id ?? null
  const proseSceneId = mode === 'prose' ? currentSceneId : null

  const [loaded, setLoaded] = useState<LoadedScene | null>(null)
  const loadedHere = loaded && loaded.sceneId === currentSceneId ? loaded : null
  const proseEnabled = mode === 'prose' && !!loadedHere?.proseEnabled
  /** Scéna, ve které jde namlouvat: hraná scéna, nebo próza se zapnutým namlouváním */
  const sceneId = mode === 'play' || proseEnabled ? currentSceneId : null
  const sceneIdRef = useRef(sceneId)
  const modeRef = useRef(mode)
  useEffect(() => {
    sceneIdRef.current = sceneId
    modeRef.current = mode
  }, [sceneId, mode])
  const voices = sceneId ? loadedHere?.voices ?? null : null
  const castAltList = loadedHere?.castAlt
  const castAlt = useMemo(() => new Set(castAltList ?? []), [castAltList])
  const castAltRef = useRef(castAltList ?? [])
  useEffect(() => { castAltRef.current = castAltList ?? [] }, [castAltList])

  // Próza se zapnutým namlouváním potřebuje stabilní id odstavců
  useProseBlockIds(proseEnabled)

  /** Repliky / odstavce aktuální scény v pořadí scény */
  const items = useMemo<VoiceItem[]>(() => {
    if (mode === 'play') return currentEntries.filter(e => !e.kind).map(e => ({ id: e.id, text: e.text }))
    return proseEnabled ? proseTextBlocks(currentProse) : []
  }, [mode, proseEnabled, currentEntries, currentProse])

  // Poslední hodnoty pro dlouho běžící operace (přehrávání, fronta namlouvání)
  const apiRef = useRef(api)
  const voicesRef = useRef(voices)
  const itemsRef = useRef(items)
  const entriesRef = useRef(currentEntries)
  const settingsRef = useRef(settings)
  const resolveUrl = useAssetUrlResolver()
  const resolveUrlRef = useRef(resolveUrl)
  useEffect(() => {
    apiRef.current = api
    voicesRef.current = voices
    itemsRef.current = items
    entriesRef.current = currentEntries
    settingsRef.current = settings
    resolveUrlRef.current = resolveUrl
  })

  const currentSceneRef = useRef(currentSceneId)
  useEffect(() => { currentSceneRef.current = currentSceneId }, [currentSceneId])
  const load = useCallback(async (id: string, sceneMode: VoiceMode) => {
    try {
      const prose = sceneMode === 'prose'
        ? await apiRef.current.request<ProseVoice | null>('GET', `/data/proseVoice?entity=${encodeURIComponent(id)}`)
        : null
      const [next, cast] = await Promise.all([
        sceneMode === 'play' || prose ? apiRef.current.request<SceneVoices>('GET', scenePath(id)) : {},
        apiRef.current.request<VoiceCast | null>('GET', castPath(id)).catch(() => null),
      ])
      if (currentSceneRef.current === id) setLoaded({ sceneId: id, voices: next, proseEnabled: !!prose, castAlt: cast?.alt ?? [] })
    } catch { /* bez nahrávek – namlouvat jde dál */ }
  }, [])

  useEffect(() => {
    if (currentSceneId && mode) void load(currentSceneId, mode)
  }, [currentSceneId, mode, load])
  // Postavy s alternativním hlasem (nabídka 🎭 Hlasy): načíst při startu, po načtení kampaně a po uložení postavy
  const [altVoices, setAltVoices] = useState<AltVoiceOption[]>([])
  const reloadAltVoices = useCallback(() => {
    apiRef.current.request<AltVoiceOption[]>('GET', '/alt-voices').then(setAltVoices, () => setAltVoices([]))
  }, [])
  useEffect(() => { reloadAltVoices() }, [reloadAltVoices])

  useCampaignEvent('campaign.reloaded', () => {
    reloadAltVoices()
    if (currentSceneRef.current && modeRef.current) void load(currentSceneRef.current, modeRef.current)
  })

  // ---------- co se právě namlouvá ----------
  const [narrating, setNarrating] = useState<ReadonlySet<string>>(() => new Set())
  /** Repliky, na jejichž nahrávku se čeká (synchronně, pro přehrávání) */
  const narratingNow = useRef(new Set<string>())
  const jobs = useRef<AutoJob[]>([])
  /** Ruční nebo hromadné namlouvání běží (automatické běží souběžně s nimi) */
  const narratingRef = useRef(false)

  /** Replika se namlouvá nebo na namluvení čeká ve frontě */
  const isPending = useCallback((entryId: string) =>
    narratingNow.current.has(entryId)
    || jobs.current.some(job => job.entryId === entryId && (job.state === 'waiting' || job.state === 'running')), [])

  // ---------- přehrávání ----------
  const audioRef = useRef<HTMLAudioElement | null>(null)
  /** Hraje jednotlivě puštěná nahrávka (levý klik na ▶️), ne přehrávání scény */
  const singleRef = useRef(false)
  const [playing, setPlaying] = useState<string | null>(null)
  const [listen, setListenState] = useState<ListenState>(IDLE)
  const listenRef = useRef(listen)
  const setListen = useCallback((change: (state: ListenState) => ListenState) => {
    listenRef.current = change(listenRef.current)
    setListenState(listenRef.current)
  }, [])
  const [listenOpen, setListenOpen] = useState(false)

  const haltAudio = useCallback(() => {
    const audio = audioRef.current
    audioRef.current = null
    audio?.pause()
    singleRef.current = false
    setPlaying(null)
  }, [])
  useEffect(() => haltAudio, [haltAudio])

  const finish = useCallback(() => setListen(s => ({ ...s, entry: null, waiting: false, paused: false })), [setListen])

  /** Spustí nahrávku repliky; `onEnded` se zavolá, jen pokud ji mezitím nic nenahradilo */
  const startAudio = useCallback((entryId: string, onEnded: () => void): boolean => {
    const rec = voicesRef.current?.[entryId]
    const url = rec ? resolveUrlRef.current(rec.ref) : null
    if (!url) return false
    audioRef.current?.pause()
    const audio = new Audio(url)
    audioRef.current = audio
    setPlaying(entryId)
    audio.addEventListener('ended', () => {
      if (audioRef.current !== audio) return
      audioRef.current = null
      setPlaying(null)
      onEnded()
    })
    audio.play().catch((error: unknown) => {
      // AbortError = přehrávání přerušila pauza dřív, než se nahrávka rozehrála – není to chyba
      if (audioRef.current !== audio || (error instanceof DOMException && error.name === 'AbortError')) return
      haltAudio()
      finish()
      notify('Nahrávku se nepodařilo přehrát.', 'error')
    })
    return true
  }, [haltAudio, finish, notify])

  /**
   * Přehrávání scény od repliky dál: první replika od `entryId` (včetně), která se namlouvá → počká na ni; která má
   * nahrávku → přehraje ji a po ní pokračuje další. Repliky bez nahrávky přeskočí, na konci scény skončí.
   */
  const playFrom = useCallback(function playFrom(entryId: string) {
    const ids = itemsRef.current.map(item => item.id)
    const wait = (id: string) => setListen(s => ({ ...s, entry: id, waiting: true }))
    const start = ids.indexOf(entryId)
    if (start < 0) {
      // Nová replika ještě nemusí být ve stavu editoru – čeká se na ni, jen pokud se namlouvá
      if (isPending(entryId)) wait(entryId)
      else finish()
      return
    }
    for (const id of ids.slice(start)) {
      if (isPending(id)) return wait(id)
      if (!voicesRef.current?.[id]) continue
      // Jednotlivě puštěnou nahrávku přehrávání scény nepřeruší – počká, až dohraje
      if (singleRef.current) return wait(id)
      const started = startAudio(id, () => {
        const list = itemsRef.current.map(item => item.id)
        const index = list.indexOf(id)
        const next = index < 0 ? undefined : list[index + 1] ?? (listenRef.current.loop ? list[0] : undefined)
        if (next) playFrom(next)
        else finish()
      })
      if (started) return setListen(s => ({ ...s, entry: id, waiting: false, paused: false }))
    }
    finish()
  }, [isPending, startAudio, finish, setListen])

  /** Přehrávání čeká na repliku – pokud už je namluvená (nebo dohrála jednotlivá nahrávka), pokračuje */
  const resume = useCallback(() => {
    const { entry, waiting, paused } = listenRef.current
    if (entry && waiting && !paused && !singleRef.current && !isPending(entry)) playFrom(entry)
  }, [isPending, playFrom])

  /** Hráč spustil přehrávání scény od repliky (pravé tlačítko na ▶️, klik v panelu, ⏮/⏭) */
  const playFromUser = useCallback((entryId: string) => {
    haltAudio()
    setListen(s => ({ ...s, paused: false }))
    playFrom(entryId)
  }, [haltAudio, setListen, playFrom])

  const stopListen = useCallback(() => {
    haltAudio()
    finish()
  }, [haltAudio, finish])

  /** Levý klik na ▶️: jen tato nahrávka (přehrávání scény se zastaví); hraje‑li už, zastaví ji */
  const toggle = useCallback((entryId: string) => {
    if (playing === entryId) {
      stopListen()
      return
    }
    stopListen()
    singleRef.current = true
    const started = startAudio(entryId, () => {
      singleRef.current = false
      resume()
    })
    if (!started) singleRef.current = false
  }, [playing, stopListen, startAudio, resume])

  // Smazaný text přestane hrát (jeho nahrávka se maže s ním)
  useEffect(() => {
    if (playing && !items.some(item => item.id === playing)) stopListen()
  }, [playing, items, stopListen])

  const togglePause = useCallback(() => {
    const state = listenRef.current
    if (!state.entry) {
      const first = itemsRef.current.find(item => voicesRef.current?.[item.id])
      if (first) playFromUser(first.id)
      return
    }
    const audio = audioRef.current
    if (state.paused) {
      setListen(s => ({ ...s, paused: false }))
      if (state.waiting) resume()
      else audio?.play().catch(() => stopListen())
    } else {
      setListen(s => ({ ...s, paused: true }))
      if (!state.waiting) audio?.pause()
    }
  }, [playFromUser, setListen, resume, stopListen])

  const skip = useCallback((step: 1 | -1) => {
    const current = listenRef.current.entry
    if (!current) return
    const ids = itemsRef.current.map(item => item.id)
    const index = ids.indexOf(current)
    if (index < 0) return
    if (step === 1) {
      const next = ids[index + 1]
      if (next) playFromUser(next)
      return
    }
    const previous = ids.slice(0, index).reverse().find(id => voicesRef.current?.[id] || isPending(id))
    if (previous) playFromUser(previous)
  }, [playFromUser, isPending])

  // ---------- namlouvání ----------
  /** Replika v aktuální scéně pořád je (hráč ji mohl během namlouvání smazat) */
  const itemExists = useCallback((entryId: string) => itemsRef.current.some(item => item.id === entryId), [])
  /** Namluví jednu repliku; chybu ohlásí (u mezitím smazané repliky mlčí) a vrátí null */
  const narrateOne = useCallback(async (id: string, entryId: string): Promise<SceneRecording | null> => {
    const sceneMode = modeRef.current
    if (!sceneMode) return null
    narratingNow.current.add(entryId)
    setNarrating(new Set(narratingNow.current))
    try {
      // Server čte odstavec z uloženého dokumentu – rozpracovaný text prózy napřed uložit
      if (sceneMode === 'prose') await saveProse()
      const recording = await apiRef.current.request<SceneRecording>('POST', itemPath(id, sceneMode, entryId))
      if (sceneIdRef.current === id) {
        // Hned i do ref – přehrávání, které na repliku čeká, ji má pustit ještě před překreslením
        voicesRef.current = { ...voicesRef.current, [entryId]: recording }
        setLoaded(prev => (prev && prev.sceneId === id ? { ...prev, voices: { ...prev.voices, [entryId]: recording } } : prev))
      }
      return recording
    } catch (error) {
      if (sceneIdRef.current !== id || itemExists(entryId)) notify(errorMessage(error, `${sceneMode === 'prose' ? 'Odstavec' : 'Repliku'} se nepodařilo namluvit.`), 'error')
      return null
    } finally {
      narratingNow.current.delete(entryId)
      setNarrating(new Set(narratingNow.current))
      resume()
    }
  }, [notify, resume, saveProse, itemExists])

  const narrate = useCallback(async (entryId: string) => {
    const id = sceneIdRef.current
    if (!id || narratingRef.current) return
    narratingRef.current = true
    try {
      await narrateOne(id, entryId)
    } finally {
      narratingRef.current = false
    }
  }, [narrateOne])

  // ---------- automatické namlouvání nových replik (událost jádra `scene.entriesWritten`) ----------
  // Repliky se namlouvají souběžně (nejvýš AUTO_PARALLEL); přehrávání scény jde v pořadí scény a na každou počká.
  const pumpAuto = useCallback(function pumpAuto() {
    const { autoAi, autoPlayer } = settingsRef.current
    let retry = false
    for (const job of jobs.current) {
      if (jobs.current.filter(j => j.state === 'running').length >= AUTO_PARALLEL) break
      if (job.state !== 'waiting') continue
      if (job.sceneId !== sceneIdRef.current || modeRef.current !== 'play') {
        updateJob(job, { state: 'skipped' })
        continue
      }
      const entry = entriesRef.current.find(e => e.id === job.entryId)
      if (!entry) {
        // Replika ještě nemusí být ve stavu editoru – zkusí se znovu, po chvíli se zahodí
        if (Date.now() - job.at < AUTO_ENTRY_WAIT_MS) retry = true
        else updateJob(job, { state: 'skipped' })
        continue
      }
      const rec = voicesRef.current?.[entry.id]
      if (
        entry.kind || entry.noAi || !speechText(entry.text) || (rec && rec.textHash === textHash(entry.text))
        || (job.edited && (!rec || !(entry.ai ? autoAi : autoPlayer)))
      ) {
        updateJob(job, { state: 'skipped' })
        continue
      }
      updateJob(job, { state: 'running' })
      void narrateOne(job.sceneId, entry.id).then(recording => {
        updateJob(job, { state: recording ? 'done' : 'skipped' })
        // První chyba (např. došlý kredit) zahodí, co ještě nebylo odesláno
        if (!recording && itemExists(entry.id)) for (const other of jobs.current) if (other.state === 'waiting') updateJob(other, { state: 'skipped' })
        pumpAuto()
      })
    }
    jobs.current = jobs.current.filter(job => job.state === 'waiting' || job.state === 'running')
    if (retry) setTimeout(pumpAuto, AUTO_ENTRY_WAIT_MS)
    resume()
  }, [narrateOne, resume, itemExists])

  useEffect(() => { pumpAuto() }, [currentEntries, pumpAuto])

  useCampaignEvent('scene.entriesWritten', ({ sceneId: id, entryIds, change, by }) => {
    const { autoAi, autoPlayer, autoPlay } = settingsRef.current
    if (id !== sceneIdRef.current || modeRef.current !== 'play' || by === 'import') return
    // Úpravu textu hráčem automaticky nenamlouvat (každý opravený překlep by stál znaky); přepis od AI ano
    if (change === 'edited' ? by !== 'ai' || !(autoAi || autoPlayer) : !(by === 'ai' ? autoAi : autoPlayer)) return
    const at = Date.now()
    jobs.current.push(...entryIds.map((entryId): AutoJob => ({ sceneId: id, entryId, edited: change === 'edited', at, state: 'waiting' })))
    pumpAuto()
    // Nové repliky = jako pravé tlačítko na ▶️ u první z nich; běžící přehrávání scény se k nim dostane samo
    if (autoPlay && change === 'added' && entryIds.length && !listenRef.current.entry) playFrom(entryIds[0])
  })

  const textById = useMemo(() => new Map(items.map(item => [item.id, item.text])), [items])
  const recording = useCallback((entryId: string) => voices?.[entryId] ?? null, [voices])
  const isStale = useCallback((entryId: string) => {
    const rec = voices?.[entryId]
    const text = textById.get(entryId)
    return !!rec && text !== undefined && textHash(text) !== rec.textHash
  }, [voices, textById])

  // ---------- hromadné namlouvání ----------
  const [bulkRaw, setBulk] = useState<BulkState | null>(null)
  // Hromadné namlouvání patří scéně, ve které se otevřelo – po přepnutí scény končí
  const bulk = bulkRaw && bulkRaw.sceneId === sceneId ? bulkRaw : null
  /** Panel je vidět; skrytý panel namlouvání nezastaví (jen nejde vybírat a klik na text funguje jako obvykle) */
  const [bulkPanel, setBulkPanel] = useState(false)
  const bulkPanelRef = useRef(bulkPanel)
  useEffect(() => { bulkPanelRef.current = bulkPanel }, [bulkPanel])
  const bulkOpen = !!bulk && bulkPanel
  const stopRequested = useRef(false)

  /** Panel 🎭 Hlasy (bez výběru replik, jen přepínače postav) */
  const [castOpen, setCastOpen] = useState(false)

  useCampaignEvent('scene.changed', () => {
    haltAudio()
    setListen(() => IDLE)
    setListenOpen(false)
    setCastOpen(false)
    jobs.current = []
    stopRequested.current = true
    setBulk(null)
    setBulkPanel(false)
  })

  /** Repliky příběhu s textem k namluvení, které ještě nahrávku nemají (nebo mají ze starší verze textu) */
  const eligible = useMemo(
    () => items
      .filter(item => speechText(item.text) && (!voices?.[item.id] || isStale(item.id)))
      .map(item => item.id),
    [items, voices, isStale],
  )
  const eligibleSet = useMemo(() => new Set(eligible), [eligible])

  // Výběr drží jen repliky, které namluvit jde (namluvené nebo smazané z něj vypadnou)
  const selected = useMemo(
    () => new Set([...(bulk?.selected ?? [])].filter(id => eligibleSet.has(id))),
    [bulk, eligibleSet],
  )
  const selectedChars = useMemo(
    () => items.filter(item => selected.has(item.id)).reduce((sum, item) => sum + speechText(item.text).length, 0),
    [items, selected],
  )

  const updateBulk = useCallback((change: (state: BulkState) => BulkState) => setBulk(prev => (prev ? change(prev) : prev)), [])
  const openBulk = useCallback(() => {
    const id = sceneIdRef.current
    if (!id) return
    setListenOpen(false)
    setCastOpen(false)
    setBulkPanel(true)
    // Rozpracovaný výběr nebo běžící namlouvání této scény zůstane
    setBulk(prev => (prev && prev.sceneId === id ? prev : { sceneId: id, selected: new Set(), fromMode: false, progress: null }))
  }, [])
  /** Skryje panel; běžící namlouvání pokračuje (konec ohlásí notifikace), neběžící výběr se zahodí */
  const hideBulk = useCallback(() => {
    setBulkPanel(false)
    setBulk(prev => (prev?.progress ? { ...prev, fromMode: false } : null))
  }, [])
  const selectAll = useCallback(() => updateBulk(s => ({ ...s, selected: new Set(eligible), fromMode: false })), [updateBulk, eligible])
  const clearSelection = useCallback(() => updateBulk(s => ({ ...s, selected: new Set(), fromMode: false })), [updateBulk])
  const setFromMode = useCallback((on: boolean) => updateBulk(s => ({ ...s, fromMode: on })), [updateBulk])

  const onPick = useCallback((entryId: string) => {
    updateBulk(s => {
      if (s.progress) return s
      if (s.fromMode) {
        const start = eligible.indexOf(entryId)
        return { ...s, fromMode: false, selected: new Set(start < 0 ? [] : eligible.slice(start)) }
      }
      const next = new Set(s.selected)
      if (next.has(entryId)) next.delete(entryId)
      else next.add(entryId)
      return { ...s, selected: next }
    })
  }, [updateBulk, eligible])

  const runBulk = useCallback(async () => {
    const id = sceneIdRef.current
    if (!id || !bulk || bulk.progress || narratingRef.current) return
    // V pořadí scény, aby se scéna namlouvala odshora
    const queue = eligible.filter(entryId => selected.has(entryId))
    if (!queue.length) return
    narratingRef.current = true
    stopRequested.current = false
    updateBulk(s => ({ ...s, fromMode: false, progress: { done: 0, total: queue.length } }))
    let done = 0
    let skipped = 0
    try {
      for (const entryId of queue) {
        if (stopRequested.current || sceneIdRef.current !== id) break
        // Text smazaný před namluvením nebo během něj se přeskočí, jiná chyba namlouvání zastaví
        if (!itemExists(entryId) || !(await narrateOne(id, entryId))) {
          if (itemExists(entryId)) break
          skipped++
          continue
        }
        done++
        updateBulk(s => ({ ...s, progress: { done, total: queue.length } }))
      }
    } finally {
      narratingRef.current = false
      // Se skrytým panelem už výběr nikdo neuvidí – zahodit; s otevřeným zůstane (vypadnou z něj namluvené)
      setBulk(prev => (!prev ? prev : bulkPanelRef.current ? { ...prev, progress: null } : null))
    }
    if (done && done + skipped === queue.length) notify(`Hromadné namlouvání hotové – ${modeRef.current === 'prose' ? 'namluvené odstavce' : 'namluvené repliky'}: ${done}.`)
  }, [bulk, eligible, selected, narrateOne, updateBulk, notify, itemExists])

  const stopBulk = useCallback(() => { stopRequested.current = true }, [])

  // ---------- panel přehrávání, výběr a zvýraznění ----------
  /** Namluvené repliky scény v pořadí scény (i ty se změněným textem – hraje se starší nahrávka) */
  const playable = useMemo(() => items.filter(item => voices?.[item.id]).map(item => item.id), [items, voices])
  const playableSet = useMemo(() => new Set(playable), [playable])

  const openListen = useCallback(() => {
    hideBulk()
    setCastOpen(false)
    setListenOpen(true)
  }, [hideBulk])
  const openCast = useCallback(() => {
    hideBulk()
    setListenOpen(false)
    setCastOpen(true)
  }, [hideBulk])
  const closeCast = useCallback(() => setCastOpen(false), [])

  /**
   * Přepne postavu ve scéně na alternativní / hlavní hlas. Nahrávky obou variant zůstávají – server pak vrací ty
   * zvolené varianty, takže namlouvání i přehrávání pracuje jen s nimi.
   */
  const setCastAlt = useCallback(async (characterId: string, alt: boolean) => {
    const id = currentSceneRef.current
    const sceneMode = modeRef.current
    if (!id || !sceneMode) return
    const current = castAltRef.current
    const next = alt ? [...new Set([...current, characterId])] : current.filter(c => c !== characterId)
    try {
      if (next.length) await apiRef.current.request<VoiceCast>('PUT', castPath(id), { alt: next } satisfies VoiceCast)
      else await apiRef.current.request<void>('DELETE', castPath(id))
    } catch (error) {
      notify(errorMessage(error, 'Hlas postavy ve scéně se nepodařilo přepnout.'), 'error')
    }
    await load(id, sceneMode)
  }, [notify, load])
  const closeListen = useCallback(() => setListenOpen(false), [])
  const setLoop = useCallback((loop: boolean) => setListen(s => ({ ...s, loop })), [setListen])

  const picker = useMemo<EntryPicker | null>(() => {
    if (bulkOpen && bulk) {
      return {
        state: entryId => (selected.has(entryId) ? 'selected' : eligibleSet.has(entryId) ? 'selectable' : 'disabled'),
        onPick,
        disabledHint: mode === 'prose'
          ? 'Už je namluvený – po změně textu ho znovu namluvíš tlačítkem 🔊 u značky ⚠️'
          : 'Už je namluvená – znovu ji namluvíš po kliknutí na text mimo hromadný výběr (🔊 Namluvit znovu)',
      }
    }
    // Se zavřeným panelem klik na repliku otevře editaci jako obvykle (i během přehrávání)
    if (listenOpen) {
      return {
        state: entryId => (entryId === listen.entry ? 'selected' : playableSet.has(entryId) || narrating.has(entryId) ? 'selectable' : 'disabled'),
        onPick: playFromUser,
        disabledHint: mode === 'prose' ? 'Nemá nahrávku – přehrávání ho přeskočí' : 'Nemá nahrávku – přehrávání ji přeskočí',
      }
    }
    return null
  }, [bulkOpen, bulk, selected, eligibleSet, onPick, listenOpen, listen.entry, playableSet, narrating, playFromUser, mode])
  useEntryPicker(mode === 'play' ? picker : null)
  useProseBlockPicker(mode === 'prose' ? picker : null)
  useEntryHighlight(sceneId && mode === 'play' ? listen.entry : null)
  useProseBlockHighlight(sceneId && mode === 'prose' ? listen.entry : null)

  /** Zapnutí namlouvání prózy: odstavce dostanou id (editor je uloží); vypnutí smaže nahrávky a id odstraní */
  const setProseEnabled = useCallback(async (on: boolean) => {
    const id = currentSceneRef.current
    if (!id || modeRef.current !== 'prose') return
    try {
      if (on) {
        await apiRef.current.request<ProseVoice>('PUT', `${scenePath(id)}/prose`)
        if (currentSceneRef.current === id) {
          setLoaded(prev => ({ sceneId: id, voices: prev?.sceneId === id ? prev.voices : {}, proseEnabled: true, castAlt: prev?.sceneId === id ? prev.castAlt : [] }))
        }
        return
      }
      const count = Object.keys(voicesRef.current ?? {}).length
      const warning = !count ? '' : count === 1 ? ' Smaže se i 1 nahrávka odstavce.' : count < 5 ? ` Smažou se i ${count} nahrávky odstavců.` : ` Smaže se i ${count} nahrávek odstavců.`
      if (!window.confirm(`Vypnout namlouvání této scény? Odstavce přijdou o id pro namlouvání.${warning}`)) return
      haltAudio()
      setListen(() => IDLE)
      setListenOpen(false)
      stopRequested.current = true
      setBulk(null)
      setBulkPanel(false)
      // Nejdřív přestat žádat id (editor je jinak rozdá znovu), pak smazat nahrávky a id odstranit
      setLoaded(prev => (prev?.sceneId === id ? { ...prev, voices: {}, proseEnabled: false } : prev))
      await apiRef.current.request<void>('DELETE', `${scenePath(id)}/prose`)
      if (currentSceneRef.current === id) await clearProseBlockIds()
    } catch (error) {
      notify(errorMessage(error, 'Namlouvání se nepodařilo přepnout.'), 'error')
      void load(id, 'prose')
    }
  }, [haltAudio, setListen, clearProseBlockIds, notify, load])

  const setAutoOption = useCallback(async (option: 'autoAi' | 'autoPlayer' | 'autoPlay', on: boolean) => {
    try {
      await saveSettings({ ...settings, [option]: on })
    } catch (error) {
      notify(errorMessage(error, 'Nastavení se nepodařilo uložit.'), 'error')
    }
  }, [saveSettings, settings, notify])

  const setShowBadges = useCallback(async (show: boolean) => {
    try {
      await saveSettings({ ...settings, showBadges: show })
    } catch (error) {
      notify(errorMessage(error, 'Nastavení se nepodařilo uložit.'), 'error')
    }
  }, [saveSettings, settings, notify])

  const bulkView = useMemo(() => (bulk ? { ...bulk, selected } : null), [bulk, selected])

  const value = useMemo<VoiceContextValue>(
    () => ({
      sceneId, mode, proseSceneId, proseEnabled, setProseEnabled, recordingCount: playable.length,
      settings, recording, isStale, narrating, narrate, playing, toggle, setShowBadges, setAutoOption,
      bulk: bulkView, bulkOpen, eligible, selectedChars, openBulk, closeBulk: hideBulk, selectAll, clearSelection, setFromMode, runBulk, stopBulk,
      listen, listenOpen, playable, openListen, closeListen, playFrom: playFromUser, togglePause, stopListen, skip, setLoop,
      altVoices, reloadAltVoices, castAlt, setCastAlt, castOpen, openCast, closeCast,
    }),
    [sceneId, mode, proseSceneId, proseEnabled, setProseEnabled,
      settings, recording, isStale, narrating, narrate, playing, toggle, setShowBadges, setAutoOption,
      bulkView, bulkOpen, eligible, selectedChars, openBulk, hideBulk, selectAll, clearSelection, setFromMode, runBulk, stopBulk,
      listen, listenOpen, playable, openListen, closeListen, playFromUser, togglePause, stopListen, skip, setLoop,
      altVoices, reloadAltVoices, castAlt, setCastAlt, castOpen, openCast, closeCast],
  )
  return <VoiceContext.Provider value={value}>{children}</VoiceContext.Provider>
}
