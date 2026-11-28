import { useEffect } from 'react'
import ZoomableImage from './ZoomableImage'

interface PortraitModalProps {
  image: string
  character: string
  onClose: () => void
}

/**
 * Obrázek přes celou obrazovku (portrét, pozadí, ilustrace). Kolečko myši zvětšuje, zvětšený obrázek se posouvá
 * tažením; klik bez tažení nebo Esc zobrazení zavře.
 */
export default function PortraitModal({ image, character, onClose }: PortraitModalProps) {
  useEffect(() => {
    // Zachytit dřív než dialogy pod obrázkem, aby Esc zavřel jen toto zobrazení
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      onClose()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])

  return (
    <div className="fixed inset-0 bg-black z-[70]" role="dialog" aria-label={character}>
      <ZoomableImage image={image} className="absolute inset-0" onClick={onClose} />
    </div>
  )
}
