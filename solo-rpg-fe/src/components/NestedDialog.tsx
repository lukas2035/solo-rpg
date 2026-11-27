import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'

interface NestedDialogProps {
  /** Esc zavírá tento dialog (false = Esc patří dialogu otevřenému nad ním) */
  active?: boolean
  onEscape: () => void
  children: React.ReactNode
}

/**
 * Obal dialogu otevřeného nad jiným dialogem: vykreslí ho do <body> (žádné vnořené <form>), nepustí kliknutí ani
 * odeslání formuláře do rodičovského dialogu a Esc zavře jen tento dialog.
 */
export default function NestedDialog({ active = true, onEscape, children }: NestedDialogProps) {
  const onEscapeRef = useRef(onEscape)
  useEffect(() => { onEscapeRef.current = onEscape })

  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopImmediatePropagation()
      onEscapeRef.current()
    }
    // Capture fáze: dřív než posluchače dialogů pod ním
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [active])

  return createPortal(
    <div onClick={(e) => e.stopPropagation()} onSubmit={(e) => e.stopPropagation()}>
      {children}
    </div>,
    document.body
  )
}
