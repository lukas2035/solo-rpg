import { useCallback, useRef, useState } from 'react'
import { useCampaignActions, useModuleData } from '@solo-rpg/module-sdk/client'

export interface QueuedData<T> {
  loading: boolean
  error: string | null
  value: T
  /** Změna se hned ukáže a uloží se za předchozími (rychlé klikání na +/− se neztratí) */
  update(change: (current: T) => T): Promise<void>
  reload(): Promise<void>
}

/** Hodnota kampaně z datového API modulu s frontou ukládání; chyba se ohlásí a hodnota se znovu načte */
export function useQueuedData<T>(key: string, empty: T, saveError: string, entityId?: string): QueuedData<T> {
  const data = useModuleData<T>(key, entityId)
  const { notify } = useCampaignActions()
  const [local, setLocal] = useState<T | null>(null)
  const pending = useRef<T | null>(null)
  const queue = useRef<Promise<void>>(Promise.resolve())
  const { value, save, reload } = data

  const update = useCallback((change: (current: T) => T) => {
    const next = change(pending.current ?? value ?? empty)
    pending.current = next
    setLocal(next)
    queue.current = queue.current
      .then(() => save(next))
      .catch((error: unknown) => {
        notify(error instanceof Error ? error.message : saveError, 'error')
        void reload()
      })
      .finally(() => {
        if (pending.current === next) {
          pending.current = null
          setLocal(null)
        }
      })
    return queue.current
  }, [value, empty, save, reload, notify, saveError])

  return {
    loading: data.loading && local === null,
    error: data.error,
    value: local ?? value ?? empty,
    update,
    reload,
  }
}
