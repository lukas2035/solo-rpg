import { useEscapeKey } from '../utils/escapeKey'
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
  // Esc zavře jen toto zobrazení, ne dialogy pod ním
  useEscapeKey(onClose)

  return (
    <div className="fixed inset-0 bg-black z-[70]" role="dialog" aria-label={character}>
      <ZoomableImage image={image} className="absolute inset-0" onClick={onClose} />
    </div>
  )
}
