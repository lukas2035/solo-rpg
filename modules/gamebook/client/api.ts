import { useEffect, useMemo, useRef } from 'react'
import { useModule, type HttpMethod } from '@solo-rpg/module-sdk/client'
import type { ChooseRequest, ChooseResponse, NeutralView, SceneView, StartRequest } from '../shared/index.js'

/** Volání rout modulu; identita se nemění se změnou nastavení modulu */
export function useGamebookApi() {
  const { api } = useModule()
  const latest = useRef(api)
  useEffect(() => { latest.current = api })
  return useMemo(() => {
    const request = <T,>(method: HttpMethod, sceneId: string, action: string, body?: unknown) =>
      latest.current.request<T>(method, `/scenes/${encodeURIComponent(sceneId)}${action}`, body)
    return {
      view: (sceneId: string) => request<SceneView>('GET', sceneId, ''),
      start: (sceneId: string, body: StartRequest) => request<SceneView>('POST', sceneId, '/start', body),
      choose: (sceneId: string, body: ChooseRequest) => request<ChooseResponse>('POST', sceneId, '/choose', body),
      cancelPending: (sceneId: string) => request<SceneView>('DELETE', sceneId, '/pending'),
      turn: (sceneId: string, instruction: string) => request<SceneView>('POST', sceneId, '/turn', { instruction }),
      accept: (sceneId: string, runId: string, firstBlockId: string | null) => request<SceneView>('POST', sceneId, '/accept', { runId, firstBlockId }),
      discardDraft: (sceneId: string) => request<SceneView>('DELETE', sceneId, '/draft'),
      choices: (sceneId: string) => request<SceneView>('POST', sceneId, '/choices'),
      revert: (sceneId: string, keepDecision: boolean) => request<SceneView>('POST', sceneId, '/revert', { keepDecision }),
      neutral: (sceneId: string) => request<NeutralView>('GET', sceneId, '/neutral'),
      saveNeutral: (sceneId: string, text: string) => request<NeutralView>('PUT', sceneId, '/neutral', { text }),
    }
  }, [])
}
