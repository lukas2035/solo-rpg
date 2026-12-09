import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  useAssetUrlResolver,
  useCampaign,
  useCampaignActions,
  useCampaignEvent,
  useEntryHighlight,
  useEntryPicker,
  useModule,
  type EntryPicker,
} from '@solo-rpg/module-sdk/client'
import { DEFAULT_SETTINGS, speechText, textHash, VoiceSettingsSchema, type SceneVoices, type VoiceRecording, type VoiceSettings } from '../shared/index.js'
import { VoiceContext, type BulkState, type ListenState, type VoiceContextValue } from './voiceContext.js'

const errorMessage = (error: unknown, fallback: string) => (error instanceof Error && error.message ? error.message : fallback)
const scenePath = (sceneId: string) => `/scenes/${encodeURIComponent(sceneId)}`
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

/** Nahrávky replik aktuální hrané scény, namlouvání (ruční, hromadné, automatické) a přehrávání – sdílí je sloty modulu */
export function VoiceProvider({ children }: { children: ReactNode }) {
  const { currentScene, currentEntries } = useCampaign()
  const { notify } = useCampaignActions()
  const { api, settings: rawSettings, saveSettings } = useModule<VoiceSettings>()
  const settings = useMemo(() => {
    const parsed = VoiceSettingsSchema.safeParse(rawSettings)
    return parsed.success ? parsed.data : DEFAULT_SETTINGS
  }, [rawSettings])

  const sceneId = currentScene?.mode === 'play' ? currentScene.id : null
  const sceneIdRef = useRef(sceneId)
  useEffect(() => { sceneIdRef.current = sceneId }, [sceneId])

  const [loaded, setLoaded] = useState<{ sceneId: string; voices: SceneVoices } | null>(null)
  const voices = loaded && loaded.sceneId === sceneId ? loaded.voices : null

  // Poslední hodnoty pro dlouho běžící operace (přehrávání, fronta namlouvání)
  const apiRef = useRef(api)
  const voicesRef = useRef(voices)
  const entriesRef = useRef(currentEntries)
  const settingsRef = useRef(settings)
  const resolveUrl = useAssetUrlResolver()
  const resolveUrlRef = useRef(resolveUrl)
  useEffect(() => {
    apiRef.current = api
    voicesRef.current = voices
    entriesRef.current = currentEntries
    settingsRef.current = settings
    resolveUrlRef.current = resolveUrl
  })

  const load = useCallback(async (id: string) => {
    try {
      const next = await apiRef.current.request<SceneVoices>('GET', scenePath(id))
      if (sceneIdRef.current === id) setLoaded({ sceneId: id, voices: next })
    } catch { /* bez nahrávek – namlouvat jde dál */ }
  }, [])

  useEffect(() => {
    if (sceneId) void load(sceneId)
  }, [sceneId, load])
  useCampaignEvent('campaign.reloaded', () => {
    if (sceneIdRef.current) void load(sceneIdRef.current)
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
    const ids = entriesRef.current.filter(e => !e.kind).map(e => e.id)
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
        const list = entriesRef.current.filter(e => !e.kind).map(e => e.id)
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

  const togglePause = useCallback(() => {
    const state = listenRef.current
    if (!state.entry) {
      const first = entriesRef.current.find(e => !e.kind && voicesRef.current?.[e.id])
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
    const ids = entriesRef.current.filter(e => !e.kind).map(e => e.id)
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
  /** Namluví jednu repliku; chybu ohlásí a vrátí null */
  const narrateOne = useCallback(async (id: string, entryId: string): Promise<VoiceRecording | null> => {
    narratingNow.current.add(entryId)
    setNarrating(new Set(narratingNow.current))
    try {
      const recording = await apiRef.current.request<VoiceRecording>('POST', `${scenePath(id)}/entries/${encodeURIComponent(entryId)}`)
      if (sceneIdRef.current === id) {
        // Hned i do ref – přehrávání, které na repliku čeká, ji má pustit ještě před překreslením
        voicesRef.current = { ...voicesRef.current, [entryId]: recording }
        setLoaded(prev => ({ sceneId: id, voices: { ...(prev && prev.sceneId === id ? prev.voices : {}), [entryId]: recording } }))
      }
      return recording
    } catch (error) {
      notify(errorMessage(error, 'Repliku se nepodařilo namluvit.'), 'error')
      return null
    } finally {
      narratingNow.current.delete(entryId)
      setNarrating(new Set(narratingNow.current))
      resume()
    }
  }, [notify, resume])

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
      if (job.sceneId !== sceneIdRef.current) {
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
        entry.kind || !speechText(entry.text) || (rec && rec.textHash === textHash(entry.text))
        || (job.edited && (!rec || !(entry.ai ? autoAi : autoPlayer)))
      ) {
        updateJob(job, { state: 'skipped' })
        continue
      }
      updateJob(job, { state: 'running' })
      void narrateOne(job.sceneId, entry.id).then(recording => {
        updateJob(job, { state: recording ? 'done' : 'skipped' })
        // První chyba (např. došlý kredit) zahodí, co ještě nebylo odesláno
        if (!recording) for (const other of jobs.current) if (other.state === 'waiting') updateJob(other, { state: 'skipped' })
        pumpAuto()
      })
    }
    jobs.current = jobs.current.filter(job => job.state === 'waiting' || job.state === 'running')
    if (retry) setTimeout(pumpAuto, AUTO_ENTRY_WAIT_MS)
    resume()
  }, [narrateOne, resume])

  useEffect(() => { pumpAuto() }, [currentEntries, pumpAuto])

  useCampaignEvent('scene.entriesWritten', ({ sceneId: id, entryIds, change, by }) => {
    const { autoAi, autoPlayer, autoPlay } = settingsRef.current
    if (id !== sceneIdRef.current || by === 'import') return
    // Úpravu textu hráčem automaticky nenamlouvat (každý opravený překlep by stál znaky); přepis od AI ano
    if (change === 'edited' ? by !== 'ai' || !(autoAi || autoPlayer) : !(by === 'ai' ? autoAi : autoPlayer)) return
    const at = Date.now()
    jobs.current.push(...entryIds.map((entryId): AutoJob => ({ sceneId: id, entryId, edited: change === 'edited', at, state: 'waiting' })))
    pumpAuto()
    // Nové repliky = jako pravé tlačítko na ▶️ u první z nich; běžící přehrávání scény se k nim dostane samo
    if (autoPlay && change === 'added' && entryIds.length && !listenRef.current.entry) playFrom(entryIds[0])
  })

  const textById = useMemo(() => new Map(currentEntries.map(e => [e.id, e.text])), [currentEntries])
  const recording = useCallback((entryId: string) => voices?.[entryId] ?? null, [voices])
  const isStale = useCallback((entryId: string) => {
    const rec = voices?.[entryId]
    const text = textById.get(entryId)
    return !!rec && text !== undefined && textHash(text) !== rec.textHash
  }, [voices, textById])

  // ---------- hromadné namlouvání ----------
  const [bulkRaw, setBulk] = useState<BulkState | null>(null)
  // Panel patří scéně, ve které se otevřel – po přepnutí scény je zavřený
  const bulk = bulkRaw && bulkRaw.sceneId === sceneId ? bulkRaw : null
  const stopRequested = useRef(false)

  useCampaignEvent('scene.changed', () => {
    haltAudio()
    setListen(() => IDLE)
    setListenOpen(false)
    jobs.current = []
    stopRequested.current = true
    setBulk(null)
  })

  /** Repliky příběhu s textem k namluvení, které ještě nahrávku nemají (nebo mají ze starší verze textu) */
  const eligible = useMemo(
    () => currentEntries
      .filter(e => !e.kind && speechText(e.text) && (!voices?.[e.id] || isStale(e.id)))
      .map(e => e.id),
    [currentEntries, voices, isStale],
  )
  const eligibleSet = useMemo(() => new Set(eligible), [eligible])

  // Výběr drží jen repliky, které namluvit jde (namluvené nebo smazané z něj vypadnou)
  const selected = useMemo(
    () => new Set([...(bulk?.selected ?? [])].filter(id => eligibleSet.has(id))),
    [bulk, eligibleSet],
  )
  const selectedChars = useMemo(
    () => currentEntries.filter(e => selected.has(e.id)).reduce((sum, e) => sum + speechText(e.text).length, 0),
    [currentEntries, selected],
  )

  const updateBulk = useCallback((change: (state: BulkState) => BulkState) => setBulk(prev => (prev ? change(prev) : prev)), [])
  const openBulk = useCallback(() => {
    const id = sceneIdRef.current
    if (!id) return
    setListenOpen(false)
    setBulk({ sceneId: id, selected: new Set(), fromMode: false, progress: null })
  }, [])
  const closeBulk = useCallback(() => {
    stopRequested.current = true
    setBulk(null)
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
    try {
      for (const entryId of queue) {
        if (stopRequested.current || sceneIdRef.current !== id) break
        if (!(await narrateOne(id, entryId))) break
        done++
        updateBulk(s => ({ ...s, progress: { done, total: queue.length } }))
      }
    } finally {
      narratingRef.current = false
      updateBulk(s => ({ ...s, progress: null }))
    }
    if (done === queue.length) notify(`Hromadné namlouvání hotové – namluvené repliky: ${done}.`)
  }, [bulk, eligible, selected, narrateOne, updateBulk, notify])

  const stopBulk = useCallback(() => { stopRequested.current = true }, [])

  // ---------- panel přehrávání, výběr a zvýraznění ----------
  /** Namluvené repliky scény v pořadí scény (i ty se změněným textem – hraje se starší nahrávka) */
  const playable = useMemo(() => currentEntries.filter(e => !e.kind && voices?.[e.id]).map(e => e.id), [currentEntries, voices])
  const playableSet = useMemo(() => new Set(playable), [playable])

  const openListen = useCallback(() => {
    stopRequested.current = true
    setBulk(null)
    setListenOpen(true)
  }, [])
  const closeListen = useCallback(() => setListenOpen(false), [])
  const setLoop = useCallback((loop: boolean) => setListen(s => ({ ...s, loop })), [setListen])

  const picker = useMemo<EntryPicker | null>(() => {
    if (bulk) {
      return {
        state: entryId => (selected.has(entryId) ? 'selected' : eligibleSet.has(entryId) ? 'selectable' : 'disabled'),
        onPick,
        disabledHint: 'Už je namluvená – znovu ji namluvíš po kliknutí na text mimo hromadný výběr (🔊 Namluvit znovu)',
      }
    }
    // Se zavřeným panelem klik na repliku otevře editaci jako obvykle (i během přehrávání)
    if (listenOpen) {
      return {
        state: entryId => (entryId === listen.entry ? 'selected' : playableSet.has(entryId) || narrating.has(entryId) ? 'selectable' : 'disabled'),
        onPick: playFromUser,
        disabledHint: 'Nemá nahrávku – přehrávání ji přeskočí',
      }
    }
    return null
  }, [bulk, selected, eligibleSet, onPick, listenOpen, listen.entry, playableSet, narrating, playFromUser])
  useEntryPicker(picker)
  useEntryHighlight(sceneId ? listen.entry : null)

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
      sceneId, settings, recording, isStale, narrating, narrate, playing, toggle, setShowBadges, setAutoOption,
      bulk: bulkView, eligible, selectedChars, openBulk, closeBulk, selectAll, clearSelection, setFromMode, runBulk, stopBulk,
      listen, listenOpen, playable, openListen, closeListen, playFrom: playFromUser, togglePause, stopListen, skip, setLoop,
    }),
    [sceneId, settings, recording, isStale, narrating, narrate, playing, toggle, setShowBadges, setAutoOption,
      bulkView, eligible, selectedChars, openBulk, closeBulk, selectAll, clearSelection, setFromMode, runBulk, stopBulk,
      listen, listenOpen, playable, openListen, closeListen, playFromUser, togglePause, stopListen, skip, setLoop],
  )
  return <VoiceContext.Provider value={value}>{children}</VoiceContext.Provider>
}
