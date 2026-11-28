import ZoomableImage from './ZoomableImage'

interface InteractiveBackdropProps {
  /** URL obrázku pozadí; null = žádný obrázek */
  image: string | null
}

/**
 * Obrázek pozadí v interaktivním pohledu: levých 80 % okna vedle sloupce se scénou. Zvětšení kolečkem, posun tažením,
 * dvojklik vrátí 100 % (viz `ZoomableImage`).
 */
export default function InteractiveBackdrop({ image }: InteractiveBackdropProps) {
  return <ZoomableImage image={image} className="absolute inset-y-0 left-0 right-[20%]" />
}
