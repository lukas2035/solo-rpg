import { createContext, useContext } from 'react'
import type { Character } from '@solo-rpg/shared'
import type { LevelingMode, Sheet, XpChangeResult, XpGrantRequest, XpLogItem } from '../shared/index.js'

export interface PartyMember {
  character: Character
  sheet: Sheet
}

export interface PartyContextValue {
  loaded: boolean
  /** Chyba načtení (panel ji ukáže místo seznamu) */
  error: string | null
  leveling: LevelingMode
  /** Listy podle id postavy (i postav, které už v kampani nejsou) */
  sheets: Record<string, Sheet>
  /** Spravované postavy, které v kampani existují, v pořadí postav kampaně */
  members: PartyMember[]
  /** Historie XP, nejnovější nahoře */
  log: XpLogItem[]
  saveSheet(characterId: string, sheet: Sheet): Promise<void>
  removeSheet(characterId: string): Promise<void>
  grant(request: XpGrantRequest): Promise<XpChangeResult>
  revert(logId: string): Promise<void>
  reload(): Promise<void>
}

export const PartyContext = createContext<PartyContextValue | null>(null)

export function useParty(): PartyContextValue {
  const value = useContext(PartyContext)
  if (!value) throw new Error('useParty je dostupné jen uvnitř modulu D&D 5.5.')
  return value
}
