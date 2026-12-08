import { createContext, useContext } from 'react'
import type { DraftEntry, TurnState } from '../shared/index.js'

export interface TurnContextValue {
  /** Aktuální hraná scéna (null = žádná / próza) */
  sceneId: string | null
  /** Stav aktuální scény; null = ještě se načítá */
  state: TurnState | null
  /** Probíhá tah nebo vyřizování návrhu */
  busy: boolean
  /** Pole pro jednorázový pokyn („Tah s pokynem“) je otevřené */
  promptOpen: boolean
  setPromptOpen(open: boolean): void
  /** Spustí tah v aktuální scéně; vrací, zda vznikl návrh */
  run(prompt?: string): Promise<boolean>
  /** Vloží (upravené) repliky do scény a návrh uzavře */
  accept(entries: DraftEntry[]): Promise<void>
  reject(reason: string): Promise<void>
  clearReasons(): Promise<void>
}

export const TurnContext = createContext<TurnContextValue | null>(null)

export function useTurn(): TurnContextValue {
  const value = useContext(TurnContext)
  if (!value) throw new Error('useTurn je dostupný jen uvnitř TurnProvider.')
  return value
}
