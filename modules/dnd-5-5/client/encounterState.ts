import { useCallback, useRef, useState } from 'react'
import { useCampaignActions, useModuleData } from '@solo-rpg/module-sdk/client'
import { EMPTY_ENCOUNTER, type Encounter } from '../shared/index.js'

export interface EncounterState {
  loading: boolean
  error: string | null
  encounter: Encounter
  /** Změna se hned ukáže a uloží se za předchozími (rychlé klikání na +/− se neztratí) */
  update(change: (current: Encounter) => Encounter): Promise<void>
  reload(): Promise<void>
}

/** Rozpracovaný encounter kampaně (klíč `encounter`) */
export function useEncounter(): EncounterState {
  const data = useModuleData<Encounter>('encounter')
  const { notify } = useCampaignActions()
  const [local, setLocal] = useState<Encounter | null>(null)
  const pending = useRef<Encounter | null>(null)
  const queue = useRef<Promise<void>>(Promise.resolve())
  const { value, save, reload } = data

  const update = useCallback((change: (current: Encounter) => Encounter) => {
    const next = change(pending.current ?? value ?? EMPTY_ENCOUNTER)
    pending.current = next
    setLocal(next)
    queue.current = queue.current
      .then(() => save(next))
      .catch((error: unknown) => {
        notify(error instanceof Error ? error.message : 'Encounter se nepodařilo uložit.', 'error')
        void reload()
      })
      .finally(() => {
        if (pending.current === next) {
          pending.current = null
          setLocal(null)
        }
      })
    return queue.current
  }, [value, save, reload, notify])

  return {
    loading: data.loading && local === null,
    error: data.error,
    encounter: local ?? value ?? EMPTY_ENCOUNTER,
    update,
    reload,
  }
}
