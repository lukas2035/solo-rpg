import { createContext, useContext } from 'react'
import type { TurnState } from '../shared/index.js'

export interface TurnContextValue {
  /** Aktuální hraná scéna (null = žádná / próza) */
  sceneId: string | null
  /** Stav aktuální scény; null = ještě se načítá */
  state: TurnState | null
  /** Probíhá tah nebo přegenerování */
  busy: boolean
  /** Pole pro jednorázový pokyn („Tah s pokynem“) je otevřené */
  promptOpen: boolean
  setPromptOpen(open: boolean): void
  /** Spustí tah v aktuální scéně a vloží ho do ní; vrací, zda se tah vložil */
  run(prompt?: string): Promise<boolean>
  /** Otevře dialog přegenerování repliky napsané tahem */
  openRegenerate(entryId: string): void
}

export const TurnContext = createContext<TurnContextValue | null>(null)

export function useTurn(): TurnContextValue {
  const value = useContext(TurnContext)
  if (!value) throw new Error('useTurn je dostupný jen uvnitř TurnProvider.')
  return value
}
