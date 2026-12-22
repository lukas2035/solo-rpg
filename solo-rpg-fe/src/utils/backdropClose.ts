import { useRef, type MouseEvent } from 'react'

/**
 * Zavření dialogu klikem na pozadí. Počítá se jen klik, který na pozadí začal i skončil – když hráč při označování
 * textu přetáhne myš z dialogu ven, prohlížeč pošle `click` pozadí a dialog by se zavřel.
 */
export function useBackdropClose(onClose: () => void) {
  const pressedRef = useRef(false)
  return {
    onMouseDown: (e: MouseEvent) => { pressedRef.current = e.target === e.currentTarget },
    onClick: (e: MouseEvent) => {
      const pressed = pressedRef.current
      pressedRef.current = false
      if (pressed && e.target === e.currentTarget) onClose()
    },
  }
}
