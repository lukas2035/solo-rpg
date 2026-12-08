import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useAssetUrlResolver, useCampaign, useCampaignActions, useCampaignEvent, useEntryPicker, useModule, type EntryPicker } from '@solo-rpg/module-sdk/client'
import { DEFAULT_SETTINGS, speechText, textHash, VoiceSettingsSchema, type SceneVoices, type VoiceRecording, type VoiceSettings } from '../shared/index.js'
import { VoiceContext, type BulkState, type ListenState, type VoiceContextValue } from './voiceContext.js'

const errorMessage = (error: unknown, fallback: string) => (error instanceof Error && error.message ? error.message : fallback)
const scenePath = (sceneId: string) => `/scenes/${encodeURIComponent(sceneId)}`

/** Nahrávky replik aktuální hrané scény, namlouvání (i hromadné) a přehrávání – sdílí je sloty modulu */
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
  const [narrating, setNarrating] = useState<string | null>(null)
  const narratingRef = useRef(false)

  const apiRef = useRef(api)
  useEffect(() => { apiRef.current = api })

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

  // ---------- přehrávání: jedna nahrávka naráz ----------
  const resolveUrl = useAssetUrlResolver()
  const voicesRef = useRef(voices)
  const resolveUrlRef = useRef(resolveUrl)
  useEffect(() => {
    voicesRef.current = voices
    resolveUrlRef.current = resolveUrl
  })
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const [playing, setPlaying] = useState<string | null>(null)
  const [listenRaw, setListen] = useState<ListenState | null>(null)
  const updateListen = useCallback((change: (state: ListenState) => ListenState) => setListen(prev => (prev ? change(prev) : prev)), [])

  const stop = useCallback(() => {
    audioRef.current?.pause()
    audioRef.current = null
    setPlaying(null)
    updateListen(l => ({ ...l, entry: null, paused: false }))
  }, [updateListen])
  useEffect(() => stop, [stop])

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
      if (audioRef.current === audio) onEnded()
    })
    audio.play().catch((error: unknown) => {
      // AbortError = přehrávání přerušila pauza dřív, než se nahrávka rozehrála – není to chyba
      if (audioRef.current !== audio || (error instanceof DOMException && error.name === 'AbortError')) return
      stop()
      notify('Nahrávku se nepodařilo přehrát.', 'error')
    })
    return true
  }, [stop, notify])

  // ---------- namlouvání ----------
  /** Namluví jednu repliku; chybu ohlásí a vrátí false */
  const narrateOne = useCallback(async (id: string, entryId: string): Promise<boolean> => {
    setNarrating(entryId)
    try {
      const recording = await apiRef.current.request<VoiceRecording>('POST', `${scenePath(id)}/entries/${encodeURIComponent(entryId)}`)
      if (sceneIdRef.current === id) {
        setLoaded(prev => ({ sceneId: id, voices: { ...(prev && prev.sceneId === id ? prev.voices : {}), [entryId]: recording } }))
      }
      return true
    } catch (error) {
      notify(errorMessage(error, 'Repliku se nepodařilo namluvit.'), 'error')
      return false
    } finally {
      setNarrating(null)
    }
  }, [notify])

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
    stop()
    stopRequested.current = true
    setBulk(null)
    setListen(null)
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
    stop()
    setListen(null)
    setBulk({ sceneId: id, selected: new Set(), fromMode: false, progress: null })
  }, [stop])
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

  // ---------- přehrávání scény ----------
  const listen = listenRaw && listenRaw.sceneId === sceneId ? listenRaw : null
  const listenRef = useRef(listen)
  useEffect(() => { listenRef.current = listen })

  /** Namluvené repliky scény v pořadí scény (i ty se změněným textem – hraje se starší nahrávka) */
  const playable = useMemo(() => currentEntries.filter(e => !e.kind && voices?.[e.id]).map(e => e.id), [currentEntries, voices])
  const playableSet = useMemo(() => new Set(playable), [playable])
  const playableRef = useRef(playable)
  useEffect(() => { playableRef.current = playable })

  const playFrom = useCallback(function playFrom(entryId: string) {
    const started = startAudio(entryId, () => {
      const list = playableRef.current
      const next = list[list.indexOf(entryId) + 1] ?? (listenRef.current?.loop ? list[0] : undefined)
      if (next && listenRef.current) playFrom(next)
      else stop()
    })
    if (started) updateListen(l => ({ ...l, entry: entryId, paused: false }))
  }, [startAudio, stop, updateListen])

  const togglePause = useCallback(() => {
    const audio = audioRef.current
    const state = listenRef.current
    if (!state?.entry) {
      if (playableRef.current.length) playFrom(playableRef.current[0])
      return
    }
    if (!audio) return
    if (state.paused) {
      audio.play().catch(() => stop())
      updateListen(l => ({ ...l, paused: false }))
    } else {
      audio.pause()
      updateListen(l => ({ ...l, paused: true }))
    }
  }, [playFrom, stop, updateListen])

  const skip = useCallback((step: 1 | -1) => {
    const current = listenRef.current?.entry
    const list = playableRef.current
    if (!current) return
    const target = list[list.indexOf(current) + step]
    if (target) playFrom(target)
  }, [playFrom])

  const openListen = useCallback(() => {
    const id = sceneIdRef.current
    if (!id) return
    stopRequested.current = true
    setBulk(null)
    stop()
    setListen({ sceneId: id, entry: null, paused: false, loop: false })
  }, [stop])
  const closeListen = useCallback(() => {
    stop()
    setListen(null)
  }, [stop])
  const setLoop = useCallback((loop: boolean) => updateListen(l => ({ ...l, loop })), [updateListen])

  const toggle = useCallback((entryId: string) => {
    if (playing === entryId) {
      stop()
      return
    }
    if (listenRef.current) {
      playFrom(entryId)
      return
    }
    startAudio(entryId, () => {
      audioRef.current = null
      setPlaying(null)
    })
  }, [playing, stop, playFrom, startAudio])

  const picker = useMemo<EntryPicker | null>(() => {
    if (bulk) {
      return {
        state: entryId => (selected.has(entryId) ? 'selected' : eligibleSet.has(entryId) ? 'selectable' : 'disabled'),
        onPick,
        disabledHint: 'Už je namluvená – znovu ji namluvíš po kliknutí na text mimo hromadný výběr (🔊 Namluvit znovu)',
      }
    }
    if (listen) {
      return {
        state: entryId => (entryId === listen.entry ? 'selected' : playableSet.has(entryId) ? 'selectable' : 'disabled'),
        onPick: playFrom,
        disabledHint: 'Nemá nahrávku – přehrávání ji přeskočí',
        focus: listen.entry,
      }
    }
    return null
  }, [bulk, selected, eligibleSet, onPick, listen, playableSet, playFrom])
  useEntryPicker(picker)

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
      sceneId, settings, recording, isStale, narrating, narrate, playing, toggle, setShowBadges,
      bulk: bulkView, eligible, selectedChars, openBulk, closeBulk, selectAll, clearSelection, setFromMode, runBulk, stopBulk,
      listen, playable, openListen, closeListen, playFrom, togglePause, stopListen: stop, skip, setLoop,
    }),
    [sceneId, settings, recording, isStale, narrating, narrate, playing, toggle, setShowBadges,
      bulkView, eligible, selectedChars, openBulk, closeBulk, selectAll, clearSelection, setFromMode, runBulk, stopBulk,
      listen, playable, openListen, closeListen, playFrom, togglePause, stop, skip, setLoop],
  )
  return <VoiceContext.Provider value={value}>{children}</VoiceContext.Provider>
}
