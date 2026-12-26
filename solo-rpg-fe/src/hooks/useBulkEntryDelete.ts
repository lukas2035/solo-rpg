import { useMemo, useState } from 'react'
import type { EntryPicker } from '@solo-rpg/module-sdk/client'

interface BulkDeleteState {
  sceneId: string
  selected: ReadonlySet<string>
  /** Další klik na repliku vybere ji a všechny pod ní */
  fromMode: boolean
}

/** Hromadné mazání replik hrané scény: režim výběru (stejný jako u modulů, `EntryPicker`) a ovládání panelu */
export interface BulkEntryDelete {
  /** Režim výběru pro `StoryPanel`; null = hromadné mazání je zavřené */
  picker: EntryPicker | null
  open: boolean
  /** Vybrané repliky, které ve scéně pořád jsou, v pořadí scény */
  selected: string[]
  total: number
  fromMode: boolean
  toggle(): void
  close(): void
  selectAll(): void
  clearSelection(): void
  setFromMode(on: boolean): void
}

/** `entryIds` = repliky scény v pořadí scény (bez změn pozadí) */
export function useBulkEntryDelete(sceneId: string | null, entryIds: readonly string[]): BulkEntryDelete {
  const [state, setState] = useState<BulkDeleteState | null>(null)
  // Výběr patří scéně, ve které se otevřel – přepnutí scény ho zahodí, aby po návratu nic nezůstalo označené ke smazání
  if (state && state.sceneId !== sceneId) setState(null)
  const active = state && state.sceneId === sceneId ? state : null

  const picker = useMemo<EntryPicker | null>(() => active && {
    state: entryId => (active.selected.has(entryId) ? 'selected' : 'selectable'),
    onPick: entryId => {
      if (active.fromMode) {
        const start = entryIds.indexOf(entryId)
        setState({ ...active, fromMode: false, selected: new Set(start < 0 ? [] : entryIds.slice(start)) })
        return
      }
      const selected = new Set(active.selected)
      if (!selected.delete(entryId)) selected.add(entryId)
      setState({ ...active, selected })
    },
  }, [active, entryIds])

  const update = (change: Partial<BulkDeleteState>) => setState(prev => prev && { ...prev, ...change })
  return {
    picker,
    open: active !== null,
    selected: active ? entryIds.filter(id => active.selected.has(id)) : [],
    total: entryIds.length,
    fromMode: active?.fromMode ?? false,
    toggle: () => setState(active || !sceneId ? null : { sceneId, selected: new Set(), fromMode: false }),
    close: () => setState(null),
    selectAll: () => update({ selected: new Set(entryIds), fromMode: false }),
    clearSelection: () => update({ selected: new Set(), fromMode: false }),
    setFromMode: on => update({ fromMode: on }),
  }
}
