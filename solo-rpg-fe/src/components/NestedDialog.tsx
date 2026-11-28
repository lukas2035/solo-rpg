import { createPortal } from 'react-dom'
import { useEscapeKey } from '../utils/escapeKey'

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
  useEscapeKey(onEscape, active)

  return createPortal(
    <div onClick={(e) => e.stopPropagation()} onSubmit={(e) => e.stopPropagation()}>
      {children}
    </div>,
    document.body
  )
}
