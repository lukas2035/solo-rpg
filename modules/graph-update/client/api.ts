import { useEffect, useMemo, useRef } from 'react'
import { useModule, type HttpMethod } from '@solo-rpg/module-sdk/client'
import type { AcceptProposal, CloseResult, GraphUpdateSettings, ScenePendingProposals, UpdateResult, UpdateStatus } from '../shared/index.js'

const scenePath = (sceneId: string) => `/scenes/${encodeURIComponent(sceneId)}`

/** Volání rout modulu; identita se nemění se změnou nastavení */
export function useUpdateApi() {
  const { api } = useModule<GraphUpdateSettings>()
  const latest = useRef(api)
  useEffect(() => { latest.current = api })
  return useMemo(() => {
    const request = <T,>(method: HttpMethod, path: string, body?: unknown) => latest.current.request<T>(method, path, body)
    return {
      status: () => request<UpdateStatus>('GET', '/status'),
      update: (sceneId: string) => request<UpdateStatus>('POST', `${scenePath(sceneId)}/update`),
      catchUp: () => request<UpdateStatus>('POST', '/catch-up'),
      proposals: () => request<ScenePendingProposals[]>('GET', '/proposals'),
      result: (sceneId: string) => request<UpdateResult>('GET', `${scenePath(sceneId)}/result`),
      accept: (sceneId: string, id: string, edit: AcceptProposal) =>
        request<UpdateResult>('POST', `${scenePath(sceneId)}/proposals/${encodeURIComponent(id)}/accept`, edit),
      close: (storylineId: string) => request<CloseResult>('POST', `/storylines/${encodeURIComponent(storylineId)}/close`),
      reject: (sceneId: string, id: string) => request<UpdateResult>('POST', `${scenePath(sceneId)}/proposals/${encodeURIComponent(id)}/reject`),
    }
  }, [])
}
