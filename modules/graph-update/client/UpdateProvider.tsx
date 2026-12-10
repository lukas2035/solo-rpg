import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useCampaign, useCampaignActions, useCampaignEvent } from '@solo-rpg/module-sdk/client'
import type { UpdateStatus } from '../shared/index.js'
import { useUpdateApi } from './api.js'
import { errorMessage } from './labels.js'
import { UpdateContext, type UpdateContextValue } from './updateContext.js'

const POLL_MS = 2000

/**
 * Stav fronty aktualizace grafu: při práci fronty se dotazuje `/status`, po každé zpracované scéně znovu načte graf.
 * Nové shrnutí scény (hook na serveru zařadí scénu) pozná podle změny shrnutí ve snímku kampaně.
 */
export function UpdateProvider({ children }: { children: ReactNode }) {
  const { scenes } = useCampaign()
  const { notify, refreshGraph } = useCampaignActions()
  const api = useUpdateApi()
  const [status, setStatus] = useState<UpdateStatus | null>(null)
  const [version, setVersion] = useState(0)
  const [dockOpen, setDockOpen] = useState(false)
  const [dialogOpen, setDialogOpen] = useState(false)
  const busy = !!status && (status.running !== null || status.queued.length > 0)

  // Dokončená scéna (jiná běžící nebo konec fronty) → graf a výsledky znovu
  const lastRunning = useRef<string | null>(null)
  const apply = useCallback((next: UpdateStatus) => {
    if (lastRunning.current && lastRunning.current !== next.running) {
      void refreshGraph().catch(() => undefined)
      setVersion(v => v + 1)
    }
    lastRunning.current = next.running
    setStatus(next)
  }, [refreshGraph])

  const refresh = useCallback(async () => {
    try {
      apply(await api.status())
    } catch { /* bez stavu – tlačítka fungují dál */ }
  }, [api, apply])

  useEffect(() => {
    api.status().then(apply, () => undefined)
  }, [api, apply])
  useCampaignEvent('campaign.reloaded', () => { void refresh() })

  useEffect(() => {
    if (!busy) return
    const timer = setInterval(() => void refresh(), POLL_MS)
    return () => clearInterval(timer)
  }, [busy, refresh])

  // Shrnutí scény se změnilo → server ji možná zařadil; linka nebo „mimo příběh“ mění počet nezpracovaných
  const summaries = scenes.map(s => `${s.id}:${s.storylineId ?? ''}:${s.offStory ? 1 : 0}:${s.summary}`).join('\n')
  const lastSummaries = useRef(summaries)
  useEffect(() => {
    if (lastSummaries.current === summaries) return
    lastSummaries.current = summaries
    const timer = setTimeout(() => void refresh(), 800)
    return () => clearTimeout(timer)
  }, [summaries, refresh])

  // Psaní mění otisk scény – počet nezpracovaných se dopočte s odstupem
  const writeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useCampaignEvent('scene.entriesWritten', () => {
    if (writeTimer.current) clearTimeout(writeTimer.current)
    writeTimer.current = setTimeout(() => void refresh(), 5000)
  })
  useEffect(() => () => { if (writeTimer.current) clearTimeout(writeTimer.current) }, [])

  const requestUpdate = useCallback(async (sceneId: string) => {
    try {
      apply(await api.update(sceneId))
    } catch (error) {
      notify(errorMessage(error, 'Scénu se nepodařilo zařadit.'), 'error')
    }
  }, [api, apply, notify])

  const catchUp = useCallback(async () => {
    try {
      apply(await api.catchUp())
    } catch (error) {
      notify(errorMessage(error, 'Dohnání se nepodařilo spustit.'), 'error')
    }
  }, [api, apply, notify])

  const value = useMemo<UpdateContextValue>(
    () => ({ status, busy, version, dockOpen, setDockOpen, dialogOpen, setDialogOpen, refresh, requestUpdate, catchUp }),
    [status, busy, version, dockOpen, dialogOpen, refresh, requestUpdate, catchUp],
  )
  return <UpdateContext.Provider value={value}>{children}</UpdateContext.Provider>
}
