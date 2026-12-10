import { createContext, useContext } from 'react'
import type { UpdateStatus } from '../shared/index.js'

export interface UpdateContextValue {
  /** Stav fronty; null = ještě se nenačetl */
  status: UpdateStatus | null
  /** Fronta pracuje */
  busy: boolean
  /** Zvýší se po každé dokončené scéně – panely si znovu načtou výsledek */
  version: number
  /** Panel u scény je otevřený (platí pro každou scénu, na kterou hráč přepne) */
  dockOpen: boolean
  setDockOpen(open: boolean): void
  /** Souhrnný dialog v liště kampaně (dohnání grafu a návrhy k potvrzení) */
  dialogOpen: boolean
  setDialogOpen(open: boolean): void
  refresh(): Promise<void>
  requestUpdate(sceneId: string): Promise<void>
  catchUp(): Promise<void>
}

export const UpdateContext = createContext<UpdateContextValue | null>(null)

export function useUpdate(): UpdateContextValue {
  const value = useContext(UpdateContext)
  if (!value) throw new Error('useUpdate je dostupný jen uvnitř UpdateProvider.')
  return value
}
