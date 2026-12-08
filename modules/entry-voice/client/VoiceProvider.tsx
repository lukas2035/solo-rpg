import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useCampaign, useCampaignActions, useCampaignEvent, useModule } from '@solo-rpg/module-sdk/client'
import { DEFAULT_SETTINGS, textHash, VoiceSettingsSchema, type SceneVoices, type VoiceRecording, type VoiceSettings } from '../shared/index.js'
import { VoiceContext, type VoiceContextValue } from './voiceContext.js'

const errorMessage = (error: unknown, fallback: string) => (error instanceof Error && error.message ? error.message : fallback)
const scenePath = (sceneId: string) => `/scenes/${encodeURIComponent(sceneId)}`

/** Nahrávky replik aktuální hrané scény, namlouvání a přehrávání – sdílí je sloty modulu */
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

  // Přehrávání: jedna nahrávka naráz
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const [playing, setPlaying] = useState<string | null>(null)
  const stop = useCallback(() => {
    audioRef.current?.pause()
    audioRef.current = null
    setPlaying(null)
  }, [])
  useEffect(() => stop, [stop])
  useCampaignEvent('scene.changed', () => stop())

  const toggle = useCallback((entryId: string, url: string) => {
    if (playing === entryId) {
      stop()
      return
    }
    audioRef.current?.pause()
    const audio = new Audio(url)
    audioRef.current = audio
    setPlaying(entryId)
    const done = () => {
      if (audioRef.current === audio) {
        audioRef.current = null
        setPlaying(null)
      }
    }
    audio.addEventListener('ended', done)
    audio.play().catch(() => {
      done()
      notify('Nahrávku se nepodařilo přehrát.', 'error')
    })
  }, [playing, stop, notify])

  const narrate = useCallback(async (entryId: string) => {
    const id = sceneIdRef.current
    if (!id || narrating) return
    setNarrating(entryId)
    try {
      const recording = await apiRef.current.request<VoiceRecording>('POST', `${scenePath(id)}/entries/${encodeURIComponent(entryId)}`)
      if (sceneIdRef.current === id) {
        setLoaded(prev => ({ sceneId: id, voices: { ...(prev && prev.sceneId === id ? prev.voices : {}), [entryId]: recording } }))
      }
    } catch (error) {
      notify(errorMessage(error, 'Repliku se nepodařilo namluvit.'), 'error')
    } finally {
      setNarrating(null)
    }
  }, [narrating, notify])

  const textById = useMemo(() => new Map(currentEntries.map(e => [e.id, e.text])), [currentEntries])
  const recording = useCallback((entryId: string) => voices?.[entryId] ?? null, [voices])
  const isStale = useCallback((entryId: string) => {
    const rec = voices?.[entryId]
    const text = textById.get(entryId)
    return !!rec && text !== undefined && textHash(text) !== rec.textHash
  }, [voices, textById])

  const setShowBadges = useCallback(async (show: boolean) => {
    try {
      await saveSettings({ ...settings, showBadges: show })
    } catch (error) {
      notify(errorMessage(error, 'Nastavení se nepodařilo uložit.'), 'error')
    }
  }, [saveSettings, settings, notify])

  const value = useMemo<VoiceContextValue>(
    () => ({ sceneId, settings, recording, isStale, narrating, narrate, playing, toggle, setShowBadges }),
    [sceneId, settings, recording, isStale, narrating, narrate, playing, toggle, setShowBadges],
  )
  return <VoiceContext.Provider value={value}>{children}</VoiceContext.Provider>
}
