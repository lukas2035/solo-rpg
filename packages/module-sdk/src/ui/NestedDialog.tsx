import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useEscapeKey } from './escapeKey.js'

interface NestedDialogProps {
  /** Esc zavírá tento dialog (false = Esc patří dialogu otevřenému nad ním) */
  active?: boolean
  onEscape: () => void
  children: ReactNode
}

/**
 * Obal dialogu otevřeného nad jiným dialogem: vykreslí ho do <body> (žádné vnořené <form>), nepustí kliknutí ani
 * odeslání formuláře do rodičovského dialogu a Esc zavře jen tento dialog.
 */
export function NestedDialog({ active = true, onEscape, children }: NestedDialogProps) {
  useEscapeKey(onEscape, active)

  return createPortal(
    <div onClick={(e) => e.stopPropagation()} onSubmit={(e) => e.stopPropagation()}>
      {children}
    </div>,
    document.body
  )
}
