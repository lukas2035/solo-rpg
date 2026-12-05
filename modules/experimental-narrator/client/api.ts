import { useEffect, useMemo, useRef } from 'react'
import { useModule, type HttpMethod, type ModuleApi } from '@solo-rpg/module-sdk/client'
import type {
  BriefPatch,
  DirectorState,
  NarratorSettings,
  NarrativeBrief,
  RollOutcome,
  SceneContextSuggestionResponse,
  SceneDataPatch,
  SceneSettings,
} from '../shared/index.js'

const scenePath = (sceneId: string) => `/scenes/${encodeURIComponent(sceneId)}`

/** Volání rout modulu (server/routes.ts); identita výsledku se nemění se změnou nastavení modulu */
export function useNarratorApi() {
  const { api: moduleApi } = useModule<NarratorSettings>()
  const latest = useRef(moduleApi)
  useEffect(() => { latest.current = moduleApi })
  return useMemo(() => {
    const api: ModuleApi = { request: <T>(method: HttpMethod, path: string, body?: unknown) => latest.current.request<T>(method, path, body) }
    return {
    getSceneSettings: (sceneId: string) => api.request<SceneSettings>('GET', scenePath(sceneId)),
    saveSceneSettings: (sceneId: string, patch: SceneDataPatch) => api.request<SceneSettings>('PUT', scenePath(sceneId), patch),
    getDirector: (sceneId: string) => api.request<DirectorState>('GET', `${scenePath(sceneId)}/director`),
    createBrief: (sceneId: string, seed?: number, resolve?: { outcome: RollOutcome | null }) =>
      api.request<NarrativeBrief>('POST', `${scenePath(sceneId)}/director/brief`, { seed, resolve }),
    patchBrief: (sceneId: string, patch: BriefPatch) => api.request<NarrativeBrief>('PATCH', `${scenePath(sceneId)}/director/brief`, patch),
    clearBrief: (sceneId: string) => api.request<void>('DELETE', `${scenePath(sceneId)}/director/brief`),
    abandonEvent: (sceneId: string) => api.request<DirectorState>('DELETE', `${scenePath(sceneId)}/director/event`),
    suggestContextScenes: (sceneId: string) =>
      api.request<SceneContextSuggestionResponse>('POST', `${scenePath(sceneId)}/context-scenes`),
    }
  }, [])
}
