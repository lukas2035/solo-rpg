import ZoomableImage from './ZoomableImage'
import { INTERACTIVE_TEXT_WIDTH_DEFAULT } from '@solo-rpg/shared'
import { clampInteractiveTextWidth } from '../utils/interactiveView'

interface InteractiveBackdropProps {
  /** URL obrázku; null = žádný obrázek */
  image: string | null
  /** Šířka sloupce s textem vpravo v px (už omezená na šířku okna); obrázek zabírá zbytek vlevo */
  textWidth: number
  /** Nová šířka sloupce s textem v px (tažení předělu, dvojklik = výchozí) */
  onTextWidthChange: (width: number) => void
  /** Text uprostřed plochy, dokud není co zobrazit (próza: obrázek se vybírá klikem v textu) */
  hint?: string
  /** Obalí obrázek vlastním ovládáním přes celou levou plochu (galerie fotopříběhu) */
  frame?: (picture: React.ReactNode) => React.ReactNode
}

/**
 * Obrázek v interaktivním pohledu: levá část okna vedle sloupce s textem; užší obrázek je zarovnaný doprava k textu. Zvětšení kolečkem, posun tažením
 * nebo klávesami ↑ ↓ (mimo psaní),
 * dvojklik vrátí 100 % (viz `ZoomableImage`). Poměr šířek se mění tažením předělu mezi obrázkem a textem
 * (dvojklik na předěl vrátí výchozí šířku).
 */
export default function InteractiveBackdrop({ image, textWidth, onTextWidthChange, hint, frame }: InteractiveBackdropProps) {
  const resize = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
    const rect = e.currentTarget.parentElement?.getBoundingClientRect()
    if (!rect || rect.width === 0) return
    onTextWidthChange(clampInteractiveTextWidth(rect.right - e.clientX, rect.width))
  }

  return (
    <>
      {/* Užší obrázek se drží vpravo u sloupce s textem */}
      <div className="absolute inset-y-0 left-0" style={{ right: `${textWidth}px` }}>
        {frame ? frame(<ZoomableImage image={image} align="right" className="absolute inset-0" indicatorClassName="top-16 left-4" />) : (
          <ZoomableImage image={image} align="right" className="absolute inset-0" />
        )}
        {!image && hint && (
          <div className="absolute inset-0 flex items-center justify-center p-8 text-center text-white/40 pointer-events-none">
            {hint}
          </div>
        )}
      </div>
      <div
        role="separator"
        aria-orientation="vertical"
        title={`Tažením změníš šířku textu (teď ${textWidth} px; kampaň si ji pamatuje) – dvojklik = výchozí šířka ${INTERACTIVE_TEXT_WIDTH_DEFAULT} px`}
        className="absolute inset-y-0 z-20 w-2 translate-x-1/2 cursor-col-resize touch-none select-none hover:bg-[var(--accent)]/50 active:bg-[var(--accent)]/70 transition-colors"
        style={{ right: `${textWidth}px` }}
        onPointerDown={e => { if (e.button === 0) { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId) } }}
        onPointerMove={resize}
        onDoubleClick={() => onTextWidthChange(INTERACTIVE_TEXT_WIDTH_DEFAULT)}
      />
    </>
  )
}
