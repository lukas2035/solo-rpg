import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useCampaign, useCampaignEvent, useModule } from '@solo-rpg/module-sdk/client'
import type { DndSettings, Sheet, XpChangeResult, XpLogItem } from '../shared/index.js'
import { PartyContext, type PartyContextValue } from './partyContext.js'

const errorMessage = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback)
const newestFirst = (items: XpLogItem[]) => [...items].sort((a, b) => b.data.createdAt - a.data.createdAt)
const sheetPath = (characterId: string) => `/data/sheet?entity=${encodeURIComponent(characterId)}`

/** Stav družiny sdílený panely a sekcí v dialogu postavy; změny přes routy modulu se promítnou všude */
export function PartyProvider({ children }: { children: ReactNode }) {
  const { setup } = useCampaign()
  const { settings, api } = useModule<DndSettings>()
  const [sheets, setSheets] = useState<Record<string, Sheet>>({})
  const [log, setLog] = useState<XpLogItem[]>([])
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const generation = useRef(0)

  const reload = useCallback(async () => {
    const current = ++generation.current
    try {
      const [nextSheets, items] = await Promise.all([
        api.request<Record<string, Sheet>>('GET', '/data/sheet/by-entity'),
        api.request<XpLogItem[]>('GET', '/data/xp-log/items'),
      ])
      if (current !== generation.current) return
      setSheets(nextSheets)
      setLog(newestFirst(items))
      setError(null)
    } catch (e) {
      if (current === generation.current) setError(errorMessage(e, 'Družinu se nepodařilo načíst.'))
    } finally {
      if (current === generation.current) setLoaded(true)
    }
  }, [api])

  // Změna režimu může na serveru upravit XP (milestone → XP), proto se při ní načítá znovu
  useEffect(() => { void reload() }, [reload, settings.leveling])
  useCampaignEvent('campaign.reloaded', () => { void reload() })

  const applyChange = useCallback((result: XpChangeResult) => {
    generation.current++
    setSheets(prev => ({ ...prev, ...result.sheets }))
    setLog(prev => newestFirst([result.entry, ...prev.filter(item => item.id !== result.entry.id)]))
  }, [])

  const members = useMemo(
    () => setup.characters.flatMap(character => (sheets[character.id] ? [{ character, sheet: sheets[character.id] }] : [])),
    [setup.characters, sheets],
  )

  const value = useMemo<PartyContextValue>(() => ({
    loaded,
    error,
    leveling: settings.leveling,
    sheets,
    members,
    log,
    async saveSheet(characterId, sheet) {
      const saved = await api.request<Sheet>('PUT', sheetPath(characterId), sheet)
      generation.current++
      setSheets(prev => ({ ...prev, [characterId]: saved }))
    },
    async removeSheet(characterId) {
      await api.request<void>('DELETE', sheetPath(characterId))
      generation.current++
      setSheets(prev => {
        const next = { ...prev }
        delete next[characterId]
        return next
      })
    },
    async grant(request) {
      const result = await api.request<XpChangeResult>('POST', '/xp/grant', request)
      applyChange(result)
      return result
    },
    async revert(logId) {
      applyChange(await api.request<XpChangeResult>('POST', `/xp/revert/${encodeURIComponent(logId)}`))
    },
    reload,
  }), [loaded, error, settings.leveling, sheets, members, log, api, applyChange, reload])

  return <PartyContext.Provider value={value}>{children}</PartyContext.Provider>
}
