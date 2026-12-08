import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useCampaign, useCampaignActions, useCampaignEvent, useEmptySubmitAction, useModule, type HttpMethod } from '@solo-rpg/module-sdk/client'
import { NO_NARRATOR_MESSAGE, type TurnSettings, type TurnState } from '../shared/index.js'
import { TurnContext, type TurnContextValue } from './turnContext.js'

const errorMessage = (error: unknown, fallback: string) => (error instanceof Error && error.message ? error.message : fallback)
const scenePath = (sceneId: string) => `/scenes/${encodeURIComponent(sceneId)}`

/** Volání rout modulu; identita se nemění se změnou nastavení modulu */
function useTurnApi() {
  const { api } = useModule<TurnSettings>()
  const latest = useRef(api)
  useEffect(() => { latest.current = api })
  return useMemo(() => {
    const request = <T,>(method: HttpMethod, path: string, body?: unknown) => latest.current.request<T>(method, path, body)
    return {
      state: (sceneId: string) => request<TurnState>('GET', scenePath(sceneId)),
      turn: (sceneId: string, prompt: string) => request<TurnState>('POST', `${scenePath(sceneId)}/turn`, { prompt }),
      accept: (sceneId: string, runId: string) => request<TurnState>('POST', `${scenePath(sceneId)}/accept`, { runId }),
      reject: (sceneId: string, runId: string, reason: string) => request<TurnState>('POST', `${scenePath(sceneId)}/reject`, { runId, reason }),
      clearReasons: (sceneId: string) => request<TurnState>('DELETE', `${scenePath(sceneId)}/reasons`),
    }
  }, [])
}

/**
 * Stav Tahu vypravěče sdílený sloty a dialogem: návrh a důvody odmítnutí aktuální hrané scény. Registruje akci
 * prázdného Enteru (vestavěný vypravěč scény má přednost – to řeší jádro).
 */
export function TurnProvider({ children }: { children: ReactNode }) {
  const { currentScene, setup } = useCampaign()
  const { notify, insertIntoScene } = useCampaignActions()
  const api = useTurnApi()

  const sceneId = currentScene?.mode === 'play' ? currentScene.id : null
  const [loaded, setLoaded] = useState<{ sceneId: string; state: TurnState } | null>(null)
  const [busy, setBusy] = useState(false)
  // Pole pokynu patří scéně, ve které se otevřelo – po přepnutí scény je zavřené
  const [promptScene, setPromptScene] = useState<string | null>(null)
  const promptOpen = !!sceneId && promptScene === sceneId

  const sceneIdRef = useRef(sceneId)
  const busyRef = useRef(false)
  useEffect(() => { sceneIdRef.current = sceneId }, [sceneId])
  const setPromptOpen = useCallback((open: boolean) => setPromptScene(open ? sceneIdRef.current : null), [])

  const state = loaded && loaded.sceneId === sceneId ? loaded.state : null
  const stateRef = useRef(state)
  useEffect(() => { stateRef.current = state }, [state])

  const store = useCallback((id: string, next: TurnState) => {
    if (sceneIdRef.current === id) setLoaded({ sceneId: id, state: next })
  }, [])

  const load = useCallback(async (id: string) => {
    try {
      store(id, await api.state(id))
    } catch { /* bez stavu – tlačítka fungují dál */ }
  }, [api, store])

  useEffect(() => {
    if (sceneId) void load(sceneId)
  }, [sceneId, load])

  useCampaignEvent('campaign.reloaded', () => {
    if (sceneIdRef.current) void load(sceneIdRef.current)
  })

  const hasNarrator = !!currentScene?.narrator && setup.narrators.some(n => n.name === currentScene.narrator)

  /** Obal akcí nad návrhem: jedna akce naráz, chyba jako hláška editoru */
  const guarded = useCallback(async <T,>(fallback: string, fn: (id: string) => Promise<T>): Promise<T | null> => {
    const id = sceneIdRef.current
    if (!id || busyRef.current) return null
    busyRef.current = true
    setBusy(true)
    try {
      return await fn(id)
    } catch (error) {
      notify(errorMessage(error, fallback), 'error')
      return null
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }, [notify])

  const run = useCallback(async (prompt = ''): Promise<boolean> => {
    if (!sceneIdRef.current) return false
    if (!hasNarrator) {
      notify(NO_NARRATOR_MESSAGE, 'error')
      return false
    }
    const next = await guarded('Tah vypravěče se nepodařilo vygenerovat.', async id => {
      const result = await api.turn(id, prompt)
      store(id, result)
      return result
    })
    if (next) setPromptOpen(false)
    return !!next
  }, [api, guarded, hasNarrator, notify, store, setPromptOpen])

  useEmptySubmitAction(async ({ sceneId: id }) => {
    if (id !== sceneIdRef.current || busyRef.current) return
    if (stateRef.current?.draft) {
      notify('Nejdřív vyřiď rozpracovaný návrh tahu – Přijmout, Znovu nebo Odmítnout.')
      return
    }
    await run()
  })

  const value = useMemo<TurnContextValue>(() => ({
    sceneId,
    state,
    busy,
    promptOpen,
    setPromptOpen,
    run,
    accept: async entries => {
      const draft = stateRef.current?.draft
      if (!draft) return
      const content = entries.map(e => ({ character: e.character, text: e.text.trim() })).filter(e => e.text)
      if (!content.length) {
        notify('Návrh nemá žádný text – uprav ho, nebo ho odmítni.', 'error')
        return
      }
      await guarded('Návrh se nepodařilo vložit do scény.', async id => {
        // Nejdřív do scény; když vložení selže, návrh zůstane rozpracovaný
        await insertIntoScene({ entries: content })
        store(id, await api.accept(id, draft.runId))
      })
    },
    reject: async reason => {
      const draft = stateRef.current?.draft
      if (!draft) return
      await guarded('Návrh se nepodařilo odmítnout.', async id => store(id, await api.reject(id, draft.runId, reason)))
    },
    clearReasons: async () => {
      await guarded('Důvody odmítnutí se nepodařilo vymazat.', async id => store(id, await api.clearReasons(id)))
    },
  }), [sceneId, state, busy, promptOpen, setPromptOpen, run, notify, guarded, insertIntoScene, store, api])

  return <TurnContext.Provider value={value}>{children}</TurnContext.Provider>
}
