import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useBackdropClose } from '../utils/backdropClose'

interface UnsavedGuardOptions {
  /** Formulář má změny, které zavřením zmizí */
  dirty: boolean
  /** Dialog teď zavřít nejde (ukládá se, povinný dialog) */
  blocked?: boolean
  onClose: () => void
  /** Uloží formulář; `done` = co udělat po úspěchu (zavřít dialog, nebo přejít jinam), při chybě dialog zůstane */
  onSave: (done: () => void) => void
}

export interface UnsavedGuard {
  confirming: boolean
  requestClose: () => void
  /** Jako `requestClose`, ale místo zavření provede `action` (např. přechod na jinou entitu) */
  requestLeave: (action: () => void) => void
  backdropProps: ReturnType<typeof useBackdropClose>
  /** Na kořen formuláře; zaměřitelný, takže Ctrl+Enter funguje i po kliknutí na prázdné místo dialogu */
  formProps: { ref: (element: HTMLElement | null) => void; tabIndex: number }
  cancel: () => void
  discard: () => void
  save: () => void
}

/** Porovná hodnoty formuláře s těmi při otevření – změna vrácená zpět se za neuloženou nepovažuje */
export function useChangedSinceOpen(values: unknown): boolean {
  const snapshot = JSON.stringify(values)
  const [initial] = useState(snapshot)
  return snapshot !== initial
}

/**
 * Ctrl+Enter ve formuláři (`onKeyDown` na jeho kořeni) – událost rovnou zastaví, volající formulář uloží. Klávesy
 * z vnořených dialogů (probublají přes portál) se nepočítají.
 */
export function isCtrlEnter(e: KeyboardEvent<HTMLElement>): boolean {
  if (e.key !== 'Enter' || !e.ctrlKey || e.defaultPrevented || !e.currentTarget.contains(e.target as Node)) return false
  e.preventDefault()
  return true
}

/**
 * Ochrana dialogu s formulářem: zavření (Esc, klik na pozadí, Zrušit) s neuloženými změnami se nejdřív potvrdí
 * v `UnsavedChangesDialog`. Esc si dialog zapojuje sám na `requestClose` (stálá reference).
 */
export function useUnsavedGuard({ dirty, blocked = false, onClose, onSave }: UnsavedGuardOptions): UnsavedGuard {
  const [confirming, setConfirming] = useState(false)
  const [form, setForm] = useState<HTMLElement | null>(null)
  // Sekce modulů si rozepsané hodnoty drží samy, jádro pozná jen to, že do nich hráč sáhl
  const [moduleTouched, setModuleTouched] = useState(false)
  const pendingRef = useRef<() => void>(() => {})
  const focusRef = useRef<Element | null>(null)
  const latest = useRef({ unsaved: dirty, blocked, onClose, onSave })
  useEffect(() => { latest.current = { unsaved: dirty || moduleTouched, blocked, onClose, onSave } })

  useEffect(() => {
    if (!form) return
    // Nativní posluchač: sekce modulů jsou v DOM uvnitř formuláře, ale v Reactu jinde (portál)
    const onInput = (e: Event) => { if ((e.target as Element).closest('[data-module-slot]')) setModuleTouched(true) }
    form.addEventListener('input', onInput)
    form.addEventListener('change', onInput)
    return () => {
      form.removeEventListener('input', onInput)
      form.removeEventListener('change', onInput)
    }
  }, [form])

  const requestLeave = useCallback((action: () => void) => {
    if (latest.current.blocked) return
    if (!latest.current.unsaved) { action(); return }
    pendingRef.current = action
    focusRef.current = document.activeElement
    setConfirming(true)
  }, [])
  const requestClose = useCallback(() => requestLeave(() => latest.current.onClose()), [requestLeave])
  const backdropProps = useBackdropClose(requestClose)

  return {
    confirming,
    requestClose,
    requestLeave,
    backdropProps,
    formProps: { ref: setForm, tabIndex: -1 },
    cancel: () => {
      setConfirming(false)
      // Zpět na pole, kde hráč byl
      const previous = focusRef.current
      if (previous instanceof HTMLElement && form?.contains(previous)) previous.focus()
      else form?.focus()
    },
    discard: () => {
      setConfirming(false)
      pendingRef.current()
    },
    save: () => {
      setConfirming(false)
      latest.current.onSave(() => pendingRef.current())
    },
  }
}
