import { createContext, useContext } from 'react'
import type { ChooseRequest, SceneView, StartRequest } from '../shared/index.js'

/** `write` = píše AI (nebo se její text vkládá), `change` = krátká změna stavu bez AI */
export type Activity = 'write' | 'change'

export interface GamebookContextValue {
  /** Aktuální scéna typu próza (null = žádná / hraná scéna) */
  sceneId: string | null
  /** Stav aktuální scény; null = ještě se načítá */
  view: SceneView | null
  /** Co se ve scéně právě děje; null = nic */
  activity: Activity | null
  /** Chyba poslední akce ve scéně */
  error: string | null
  start(request: StartRequest): void
  choose(request: ChooseRequest): void
  /** Znovu požádá AI o text k už rozhodnuté volbě (stejný hod) */
  retry(): void
  cancelPending(): void
  insertDraft(): void
  discardDraft(): void
  /** ↩ Smaže text posledního tahu i vše za ním a vrátí předchozí varianty */
  stepBack(): void
  /** 🔁 Smaže text posledního tahu a nechá ho napsat znovu se stejnou volbou i hodem */
  rewrite(instruction: string): void
  /** 🎲 Nové varianty k textu scény, text se nemění */
  suggestChoices(): void
  /** 🏁 Otevře ukončení scény */
  endScene(): void
  /** Znovu načte stav scény */
  refresh(): void
}

export const GamebookContext = createContext<GamebookContextValue | null>(null)

export function useGamebook(): GamebookContextValue {
  const value = useContext(GamebookContext)
  if (!value) throw new Error('useGamebook je dostupný jen uvnitř GamebookProvider.')
  return value
}
