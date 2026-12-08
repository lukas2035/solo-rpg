import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useCampaign, useCampaignActions, useCampaignEvent, useEmptySubmitAction, useModule, type HttpMethod } from '@solo-rpg/module-sdk/client'
import {
  NO_NARRATOR_MESSAGE,
  type AiCharactersResponse,
  type RegenerateResponse,
  type TurnResponse,
  type TurnSettings,
  type TurnState,
} from '../shared/index.js'
import { NoAiCharacterDialog } from './NoAiCharacterDialog.js'
import { RegenerateDialog } from './RegenerateDialog.js'
import { TurnContext, type TurnContextValue } from './turnContext.js'

const errorMessage = (error: unknown, fallback: string) => (error instanceof Error && error.message ? error.message : fallback)
const scenePath = (sceneId: string) => `/scenes/${encodeURIComponent(sceneId)}`
const SCENE_SWITCHED = 'Scéna se mezitím přepnula – výsledek najdeš v historii generování.'

/** Volání rout modulu; identita se nemění se změnou nastavení modulu */
function useTurnApi() {
  const { api } = useModule<TurnSettings>()
  const latest = useRef(api)
  useEffect(() => { latest.current = api })
  return useMemo(() => {
    const request = <T,>(method: HttpMethod, path: string, body?: unknown) => latest.current.request<T>(method, path, body)
    return {
      state: (sceneId: string) => request<TurnState>('GET', scenePath(sceneId)),
      turn: (sceneId: string, prompt: string) => request<TurnResponse>('POST', `${scenePath(sceneId)}/turn`, { prompt }),
      written: (sceneId: string, runId: string, entryIds: string[]) => request<TurnState>('POST', `${scenePath(sceneId)}/written`, { runId, entryIds }),
      regenerate: (sceneId: string, entryId: string, instruction: string) =>
        request<RegenerateResponse>('POST', `${scenePath(sceneId)}/regenerate`, { entryId, instruction }),
      addAiCharacters: (sceneId: string, characters: string[]) =>
        request<AiCharactersResponse>('POST', `${scenePath(sceneId)}/ai-characters`, { characters }),
    }
  }, [])
}

/**
 * Stav Tahu vypravěče sdílený sloty a dialogy: repliky aktuální hrané scény napsané tahem. Tah se vkládá rovnou do
 * scény; repliku pak jde přegenerovat. Registruje akci prázdného Enteru (vestavěný vypravěč scény má přednost –
 * to řeší jádro).
 */
export function TurnProvider({ children }: { children: ReactNode }) {
  const { currentScene, setup } = useCampaign()
  const { notify, insertIntoScene, updateSceneEntry, reload } = useCampaignActions()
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

  const currentSceneRef = useRef(currentScene)
  useEffect(() => { currentSceneRef.current = currentScene }, [currentScene])

  // Upozornění „ve scéně nehraje AI žádnou postavu“ – čeká na OK / Zrušit hráče
  const [pending, setPending] = useState<{ sceneId: string; characters: string[] } | null>(null)
  const pendingRef = useRef<((ok: boolean) => void) | null>(null)
  const settle = useCallback((ok: boolean) => {
    const resolve = pendingRef.current
    pendingRef.current = null
    setPending(null)
    resolve?.(ok)
  }, [])

  // Dialog přegenerování patří scéně, ve které se otevřel
  const [regenTarget, setRegenTarget] = useState<{ sceneId: string; entryId: string } | null>(null)

  useCampaignEvent('scene.changed', () => {
    settle(false)
    setRegenTarget(null)
  })
  useEffect(() => () => pendingRef.current?.(false), [])

  /** Hraje‑li ve scéně AI aspoň jednu postavu, pustí tah hned; jinak se zeptá hráče */
  const confirmAiCharacters = useCallback((): Promise<boolean> => {
    const scene = currentSceneRef.current
    if (!scene) return Promise.resolve(false)
    if (scene.aiCharacters.some(name => scene.characters.includes(name))) return Promise.resolve(true)
    if (pendingRef.current) return Promise.resolve(false)
    return new Promise(resolve => {
      pendingRef.current = resolve
      setPending({ sceneId: scene.id, characters: scene.characters })
    })
  }, [])

  const confirmPending = useCallback(async (selected: string[]) => {
    const id = pending?.sceneId
    if (!id) return
    if (selected.length) {
      await api.addAiCharacters(id, selected)
      await reload()
    }
    settle(true)
  }, [pending, api, reload, settle])

  /** Obal akcí: jedna akce naráz, chyba jako hláška editoru */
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
    if (busyRef.current || !(await confirmAiCharacters())) return false
    const inserted = await guarded('Tah vypravěče se nepodařilo vygenerovat.', async id => {
      const { runId, entries } = await api.turn(id, prompt)
      // Tah se vkládá do aktuální scény – po přepnutí by skončil jinde
      if (sceneIdRef.current !== id) {
        notify(SCENE_SWITCHED)
        return false
      }
      const content = entries.map(e => ({ character: e.character, text: e.text.trim() })).filter(e => e.text)
      if (!content.length) {
        notify('Tah vypravěče nevrátil žádný text.', 'error')
        return false
      }
      const { entryIds } = await insertIntoScene({ entries: content })
      if (entryIds.length) store(id, await api.written(id, runId, entryIds))
      return true
    })
    if (inserted) setPromptOpen(false)
    return !!inserted
  }, [api, guarded, hasNarrator, notify, store, setPromptOpen, confirmAiCharacters, insertIntoScene])

  /** Napíše repliku znovu podle pokynu a nahradí jí text ve scéně; vrací, zda se to povedlo */
  const regenerate = useCallback(async (entryId: string, instruction: string): Promise<boolean> => {
    const done = await guarded('Repliku se nepodařilo přegenerovat.', async id => {
      const { text } = await api.regenerate(id, entryId, instruction)
      if (sceneIdRef.current !== id) {
        notify(SCENE_SWITCHED)
        return false
      }
      await updateSceneEntry(entryId, { text })
      await load(id)
      return true
    })
    return !!done
  }, [api, guarded, notify, updateSceneEntry, load])

  const openRegenerate = useCallback((entryId: string) => {
    const id = sceneIdRef.current
    if (id && !busyRef.current) setRegenTarget({ sceneId: id, entryId })
  }, [])

  const confirmRegenerate = useCallback(async (instruction: string) => {
    if (!regenTarget || regenTarget.sceneId !== sceneIdRef.current) return
    if (await regenerate(regenTarget.entryId, instruction)) setRegenTarget(null)
  }, [regenTarget, regenerate])

  useEmptySubmitAction(async ({ sceneId: id }) => {
    if (id !== sceneIdRef.current || busyRef.current) return
    await run()
  })

  const value = useMemo<TurnContextValue>(
    () => ({ sceneId, state, busy, promptOpen, setPromptOpen, run, openRegenerate }),
    [sceneId, state, busy, promptOpen, setPromptOpen, run, openRegenerate],
  )

  return (
    <TurnContext.Provider value={value}>
      {children}
      {pending && (
        <NoAiCharacterDialog key={pending.sceneId} characters={pending.characters} onConfirm={confirmPending} onCancel={() => settle(false)} />
      )}
      {regenTarget && regenTarget.sceneId === sceneId && (
        <RegenerateDialog
          key={regenTarget.entryId}
          busy={busy}
          onConfirm={confirmRegenerate}
          onCancel={() => {
            if (!busyRef.current) setRegenTarget(null)
          }}
        />
      )}
    </TurnContext.Provider>
  )
}
