import { createContext, useContext } from 'react'
import type { Combo, LibraryTable, WithId } from '../shared/index.js'

export interface Library {
  /** Podle abecedy */
  tables: WithId<LibraryTable>[]
  combos: WithId<Combo>[]
  loading: boolean
  /** Chyba načtení knihovny */
  error: string | null
  reload(): Promise<void>
  /** `id` null = nová položka; vrací její id */
  saveTable(id: string | null, table: LibraryTable): Promise<string>
  deleteTable(id: string): Promise<void>
  saveCombo(id: string | null, combo: Combo): Promise<string>
  deleteCombo(id: string): Promise<void>
}

export const LibraryContext = createContext<Library | null>(null)

export function useLibrary(): Library {
  const library = useContext(LibraryContext)
  if (!library) throw new Error('Knihovna tabulek není k dispozici.')
  return library
}
