import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useCampaign, useCampaignActions, useCampaignEvent, useModule, useNarratorGuard } from '@solo-rpg/module-sdk/client'
import type { DirectorState, DirectorTag, NarratorSettings, RollOutcome } from '../shared/index.js'
import { MODULE_ID } from '../shared/index.js'
import { useNarratorApi } from './api.js'
import { DirectorContext, type DirectorContextValue, type SceneState } from './directorContext.js'

const errorMessage = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback)
const isNotFound = (error: unknown) => (error as { status?: unknown } | null)?.status === 404

/**
 * Stav Režie sdílený sloty modulu: načítá se při přepnutí scény, po uložení nastavení scény a po přijetí návrhu.
 * Hlídač generování drží pravidlo „bez briefu nejdřív režie, chybí výsledek hodu → nepsat“.
 */
export function DirectorProvider({ children }: { children: ReactNode }) {
  const { currentScene, setup, aiSuggestion, aiBusy } = useCampaign()
  const { generateNarrator, notify } = useCampaignActions()
  const { settings, saveSettings } = useModule<NarratorSettings>()
  const api = useNarratorApi()

  const sceneId = currentScene?.id ?? null
  const [sceneState, setSceneState] = useState<SceneState | null>(null)
  const [openFor, setOpenFor] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const currentSceneIdRef = useRef(sceneId)
  const sceneStateRef = useRef(sceneState)
  useEffect(() => {
    currentSceneIdRef.current = sceneId
    sceneStateRef.current = sceneState
  }, [sceneId, sceneState])
  /** Jednorázová výjimka z hlídače: „Přeskočit režii“ nechá AI psát bez briefu */
  const skipBriefFor = useRef<string | null>(null)

  const fetchScene = useCallback(async (id: string): Promise<SceneState> => {
    const settings = await api.getSceneSettings(id)
    const director = settings.active ? await api.getDirector(id) : null
    return { sceneId: id, settings, director }
  }, [api])

  /** Znovu načte stav scény; `autoOpen` = otevřít panel, pokud má scéna brief nebo probíhající událost */
  const load = useCallback(async (id: string, autoOpen: boolean) => {
    try {
      const state = await fetchScene(id)
      if (currentSceneIdRef.current !== id) return
      setSceneState(state)
      if (autoOpen && (state.director?.brief || state.director?.event)) setOpenFor(id)
    } catch { /* bez Režie */ }
  }, [fetchScene])

  const updateDirector = (id: string, update: (prev: DirectorState | null) => DirectorState | null) => {
    setSceneState(prev => (prev && prev.sceneId === id ? { ...prev, director: update(prev.director) } : prev))
  }

  useEffect(() => {
    skipBriefFor.current = null
    if (sceneId) void load(sceneId, true)
  }, [sceneId, load])

  useCampaignEvent('scene.saved', ({ sceneId: saved }) => {
    if (saved === currentSceneIdRef.current) void load(saved, true)
  })
  useCampaignEvent('campaign.reloaded', () => {
    if (currentSceneIdRef.current) void load(currentSceneIdRef.current, false)
  })
  // Brief se přijetím poslední repliky spotřeboval → puls se přepočítá z nového beatu
  useCampaignEvent('suggestion.resolved', ({ sceneId: resolved, outcome }) => {
    if (outcome !== 'accepted') return
    setOpenFor(prev => (prev === resolved ? null : prev))
    if (resolved === currentSceneIdRef.current) void load(resolved, false)
  })

  // Změna systému pravidel nebo korekce pulsu mění popisek obtížnosti v briefu a puls
  const settingsKey = JSON.stringify(settings)
  const lastSettingsKey = useRef(settingsKey)
  useEffect(() => {
    if (lastSettingsKey.current === settingsKey) return
    lastSettingsKey.current = settingsKey
    const id = currentSceneIdRef.current
    if (id && sceneStateRef.current?.settings.active) void load(id, false)
  }, [settingsKey, load])

  const current = sceneState && sceneState.sceneId === sceneId ? sceneState : null
  const brief = current?.director?.brief ?? null

  const createBrief = useCallback(async (seed?: number, resolve?: { outcome: RollOutcome | null }) => {
    const id = currentSceneIdRef.current
    if (!id || busy) return
    setBusy(true)
    try {
      const created = await api.createBrief(id, seed, resolve)
      if (currentSceneIdRef.current !== id) return
      updateDirector(id, prev => ({ pulse: created.pulse, brief: created, event: prev?.event ?? null }))
      setOpenFor(id)
    } catch (error) {
      notify(errorMessage(error, 'Příprava režie selhala.'), 'error')
    } finally {
      setBusy(false)
    }
  }, [api, busy, notify])

  useNarratorGuard(async ({ sceneId: id, prompt }) => {
    const cached = sceneStateRef.current
    const state = cached && cached.sceneId === id ? cached : await fetchScene(id)
    if (!state.settings.active) return true
    if (skipBriefFor.current === id) {
      skipBriefFor.current = null
      return true
    }
    const pending = state.director?.brief ?? null
    // Hráč hodil / dobojoval, ale výsledek nezadal – otevřít panel místo psaní
    if (pending && pending.rollPhase === 'after' && !pending.outcome) {
      setOpenFor(id)
      notify('Nejdřív v režii zadej výsledek hodu / střetu.', 'error')
      return false
    }
    // Tlačítko 🤖 bez briefu: nejdřív připravit režii (viditelný krok); prompt hráče píše rovnou
    if (prompt === undefined && !pending) {
      void createBrief()
      return false
    }
    return true
  })

  const tag = aiSuggestion?.moduleTags[MODULE_ID] as DirectorTag | undefined
  const suggestionPending = !!aiSuggestion && !!brief && aiSuggestion.sceneId === sceneId && tag?.briefId === brief.id
  const canWrite = !!currentScene?.ai && setup.narrators.some(n => n.name === currentScene.narrator)

  const value = useMemo<DirectorContextValue>(() => ({
    scene: current,
    open: !!sceneId && openFor === sceneId && !!current?.settings.active,
    busy,
    suggestionPending,
    canWrite,
    toggleOpen: () => setOpenFor(prev => (prev === sceneId ? null : sceneId)),
    close: () => setOpenFor(null),
    createBrief,
    patchBrief: async patch => {
      const id = currentSceneIdRef.current
      if (!id || !brief) return
      try {
        const patched = await api.patchBrief(id, patch)
        if (currentSceneIdRef.current !== id) return
        updateDirector(id, prev => (prev ? { ...prev, brief: patched } : { pulse: patched.pulse, brief: patched, event: null }))
      } catch (error) {
        notify(errorMessage(error, 'Úprava režie selhala.'), 'error')
        if (isNotFound(error)) void load(id, false)
      }
    },
    skipBrief: async () => {
      const id = currentSceneIdRef.current
      if (!id || aiBusy) return
      try {
        await api.clearBrief(id)
      } catch { /* brief už neexistuje */ }
      updateDirector(id, prev => (prev ? { ...prev, brief: null } : prev))
      setOpenFor(null)
      skipBriefFor.current = id
      generateNarrator()
    },
    abandonEvent: async () => {
      const id = currentSceneIdRef.current
      if (!id || busy || aiBusy) return
      if (!window.confirm('Zahodit probíhající událost bez rozuzlení? Přijaté beaty zůstanou v historii.')) return
      setBusy(true)
      try {
        const state = await api.abandonEvent(id)
        if (currentSceneIdRef.current !== id) return
        updateDirector(id, () => state)
      } catch (error) {
        notify(errorMessage(error, 'Zahození události selhalo.'), 'error')
      } finally {
        setBusy(false)
      }
    },
    setPulseOverride: async override => {
      try {
        await saveSettings({ ...settings, pulseOverride: override })
      } catch (error) {
        notify(errorMessage(error, 'Uložení pulsu selhalo.'), 'error')
      }
    },
    write: () => generateNarrator(),
  }), [current, sceneId, openFor, busy, suggestionPending, canWrite, createBrief, brief, api, notify, load, aiBusy, generateNarrator, saveSettings, settings])

  return <DirectorContext.Provider value={value}>{children}</DirectorContext.Provider>
}
