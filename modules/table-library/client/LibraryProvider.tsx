import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useCampaignEvent, useModule } from '@solo-rpg/module-sdk/client'
import { COMBOS_KEY, TABLES_KEY, type Combo, type LibraryTable, type WithId } from '../shared/index.js'
import { LibraryContext, type Library } from './libraryContext.js'
import { message } from './format.js'

interface Items {
  tables: WithId<LibraryTable>[]
  combos: WithId<Combo>[]
}

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, 'cs')
const put = <T extends { name: string }>(items: WithId<T>[], item: WithId<T>) => [...items.filter(i => i.id !== item.id), item].sort(byName)
const itemPath = (key: string, id: string) => `/data/${key}/items/${encodeURIComponent(id)}`

/** Drží načtenou knihovnu pro panel – data jsou společná pro všechny kampaně */
export function LibraryProvider({ children }: { children: ReactNode }) {
  const { api } = useModule()
  const [items, setItems] = useState<Items>({ tables: [], combos: [] })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const latest = useRef(0)

  const reload = useCallback(async () => {
    const mine = ++latest.current
    setLoading(true)
    try {
      const load = async <T extends { name: string }>(key: string): Promise<WithId<T>[]> =>
        (await api.request<{ id: string; data: T }[]>('GET', `/data/${key}/items`)).map(({ id, data }) => ({ ...data, id })).sort(byName)
      const [tables, combos] = await Promise.all([load<LibraryTable>(TABLES_KEY), load<Combo>(COMBOS_KEY)])
      if (latest.current !== mine) return
      setItems({ tables, combos })
      setError(null)
    } catch (err) {
      if (latest.current === mine) setError(message(err, 'Tabulky se nepodařilo načíst.'))
    } finally {
      if (latest.current === mine) setLoading(false)
    }
  }, [api])

  useEffect(() => { void reload() }, [reload])
  useCampaignEvent('campaign.reloaded', () => { void reload() })

  const library = useMemo<Library>(() => {
    /** Zápis zneplatní rozběhnuté načítání, aby starší odpověď nepřepsala nový stav */
    const written = (change: (items: Items) => Items) => {
      latest.current++
      setLoading(false)
      setItems(change)
    }
    return {
      ...items,
      loading,
      error,
      reload,
      saveTable: async (id, table) => {
        const key = id ?? `tbl_${crypto.randomUUID()}`
        const saved = await api.request<LibraryTable>('PUT', itemPath(TABLES_KEY, key), table)
        written(prev => ({ ...prev, tables: put(prev.tables, { ...saved, id: key }) }))
        return key
      },
      deleteTable: async id => {
        await api.request('DELETE', itemPath(TABLES_KEY, id))
        written(prev => ({ ...prev, tables: prev.tables.filter(t => t.id !== id) }))
      },
      saveCombo: async (id, combo) => {
        const key = id ?? `cmb_${crypto.randomUUID()}`
        const saved = await api.request<Combo>('PUT', itemPath(COMBOS_KEY, key), combo)
        written(prev => ({ ...prev, combos: put(prev.combos, { ...saved, id: key }) }))
        return key
      },
      deleteCombo: async id => {
        await api.request('DELETE', itemPath(COMBOS_KEY, id))
        written(prev => ({ ...prev, combos: prev.combos.filter(c => c.id !== id) }))
      },
    }
  }, [api, items, loading, error, reload])

  return <LibraryContext value={library}>{children}</LibraryContext>
}
