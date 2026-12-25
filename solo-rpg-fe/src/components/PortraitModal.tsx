import { useEffect } from 'react'
import { useEscapeKey } from '../utils/escapeKey'
import ZoomableImage from './ZoomableImage'

interface PortraitModalProps {
  image: string
  character: string
  /** Listování sadou obrázků (−1 = předchozí, 1 = další): přidá šipky po stranách a klávesy ← → */
  onStep?: (delta: number) => void
  /** Poloha v sadě obrázků (např. „2 / 7“) */
  position?: string
  onClose: () => void
}

/**
 * Obrázek přes celou obrazovku (portrét, pozadí, ilustrace, galerie fotopříběhu). Kolečko myši zvětšuje, zvětšený
 * obrázek se posouvá tažením nebo klávesami ↑ ↓; klik bez tažení nebo Esc zobrazení zavře.
 */
export default function PortraitModal({ image, character, onStep, position, onClose }: PortraitModalProps) {
  // Esc zavře jen toto zobrazení, ne dialogy pod ním
  useEscapeKey(onClose)

  useEffect(() => {
    if (!onStep) return
    // Capture: obrázek zakrývá celou aplikaci, šipky nesmí hýbat kurzorem v textu pod ním
    const onKey = (e: KeyboardEvent) => {
      if ((e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return
      e.preventDefault()
      e.stopPropagation()
      onStep(e.key === 'ArrowLeft' ? -1 : 1)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onStep])

  const arrowClass = 'absolute top-1/2 -translate-y-1/2 w-12 h-20 rounded-lg bg-black/50 border border-white/15 text-white text-3xl opacity-60 hover:opacity-100 hover:bg-black/80 hover:border-[var(--accent)] transition-opacity'

  return (
    <div className="fixed inset-0 bg-black z-[70]" role="dialog" aria-label={character}>
      <ZoomableImage image={image} className="absolute inset-0" onClick={onClose} coversApp />
      {onStep && (
        <>
          <button type="button" onClick={e => { e.stopPropagation(); onStep(-1) }} title="Předchozí obrázek (←)" aria-label="Předchozí obrázek" className={`left-4 ${arrowClass}`}>‹</button>
          <button type="button" onClick={e => { e.stopPropagation(); onStep(1) }} title="Další obrázek (→)" aria-label="Další obrázek" className={`right-4 ${arrowClass}`}>›</button>
        </>
      )}
      {position && (
        <div className="absolute top-4 right-4 px-3 h-8 flex items-center rounded-md bg-black/60 text-white text-sm tabular-nums opacity-70 pointer-events-none">{position}</div>
      )}
    </div>
  )
}
