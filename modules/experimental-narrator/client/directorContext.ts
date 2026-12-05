import { createContext, useContext } from 'react'
import type { BriefPatch, DirectorState, PulseOverride, RollOutcome, SceneSettings } from '../shared/index.js'

/** Stav modulu pro jednu scénu: nastavení ve scéně a (jen u aktivní scény) puls, brief a událost */
export interface SceneState {
  sceneId: string
  settings: SceneSettings
  director: DirectorState | null
}

export interface DirectorContextValue {
  /** Stav aktuální scény; null = ještě se načítá / žádná scéna */
  scene: SceneState | null
  /** Panel Režie je otevřený */
  open: boolean
  /** Probíhá volání Directoru (brief / patch / zahození události) */
  busy: boolean
  /** Návrh AI podle rozpracovaného briefu už existuje (čeká na přijetí) */
  suggestionPending: boolean
  /** Scéna má zapnutou AI a vypravěče – lze psát */
  canWrite: boolean
  toggleOpen(): void
  close(): void
  createBrief(seed?: number, resolve?: { outcome: RollOutcome | null }): Promise<void>
  patchBrief(patch: BriefPatch): Promise<void>
  skipBrief(): Promise<void>
  abandonEvent(): Promise<void>
  setPulseOverride(override: PulseOverride): Promise<void>
  write(): void
}

export const DirectorContext = createContext<DirectorContextValue | null>(null)

export function useDirector(): DirectorContextValue {
  const value = useContext(DirectorContext)
  if (!value) throw new Error('useDirector je dostupný jen uvnitř DirectorProvider.')
  return value
}
