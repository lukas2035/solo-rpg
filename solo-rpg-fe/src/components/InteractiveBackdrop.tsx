import { useCallback, useEffect, useRef, useState } from 'react'

interface InteractiveBackdropProps {
  /** URL obrázku pozadí; null = žádný obrázek */
  image: string | null
  /** Ukazovat při změně zvětšení v rohu procenta (UI_SHOW_ZOOM_PERCENT v `solo-rpg-be/.env`; výchozí ne) */
  showZoomPercent?: boolean
}

const MIN_ZOOM = 1
const MAX_ZOOM = 8
/** Násobek zvětšení na jeden krok kolečka */
const WHEEL_STEP = 1.1
/** Jak dlouho po změně zůstane vidět ukazatel zvětšení (ms) */
const INDICATOR_MS = 1200

interface View {
  zoom: number
  /** Posun středu obrázku vůči středu plochy (px) */
  x: number
  y: number
}

const FIT: View = { zoom: 1, x: 0, y: 0 }

/**
 * Obrázek pozadí v interaktivním pohledu: levých 80 % okna, celý obrázek (100 % = vejde se celý).
 * Kolečko myši zvětšuje / zmenšuje kolem kurzoru (v rohu se krátce ukáže zvětšení v procentech), zvětšený obrázek
 * se posouvá tažením levým tlačítkem, dvojklik vrátí 100 %. Při změně obrázku (jiná scéna, změna pozadí ve scéně)
 * se pohled vrátí na 100 % a obrázky se pozvolna prolnou.
 */
export default function InteractiveBackdrop({ image, showZoomPercent = false }: InteractiveBackdropProps) {
  const areaRef = useRef<HTMLDivElement | null>(null)
  const [view, setView] = useState<View>(FIT)
  /** Poměr stran obrázku (šířka / výška); null = ještě nenačten */
  const [ratio, setRatio] = useState<number | null>(null)
  const [indicator, setIndicator] = useState(false)
  const [dragging, setDragging] = useState(false)
  const dragRef = useRef<{ pointerId: number; startX: number; startY: number; x: number; y: number } | null>(null)
  const ratioRef = useRef<number | null>(null)

  // Nový obrázek: zjistit poměr stran (pro meze posunu) a vrátit pohled na 100 %
  useEffect(() => {
    ratioRef.current = null
    setRatio(null)
    setView(FIT)
    if (!image) return
    const probe = new Image()
    probe.onload = () => {
      if (probe.naturalWidth > 0 && probe.naturalHeight > 0) {
        ratioRef.current = probe.naturalWidth / probe.naturalHeight
        setRatio(ratioRef.current)
      }
    }
    probe.src = image
    return () => { probe.onload = null }
  }, [image])

  /** Omezí posun tak, aby zvětšený obrázek nešel odtáhnout z plochy; co se do plochy vejde, zůstává vycentrované */
  const clamp = useCallback((next: View): View => {
    const area = areaRef.current
    if (!area) return next
    const { width, height } = area.getBoundingClientRect()
    const r = ratioRef.current ?? width / height
    // Velikost obrázku při 100 % (vejde se celý)
    const fitWidth = Math.min(width, height * r)
    const fitHeight = fitWidth / r
    const maxX = Math.max(0, (fitWidth * next.zoom - width) / 2)
    const maxY = Math.max(0, (fitHeight * next.zoom - height) / 2)
    return { zoom: next.zoom, x: Math.min(maxX, Math.max(-maxX, next.x)), y: Math.min(maxY, Math.max(-maxY, next.y)) }
  }, [])

  // Ukazatel zvětšení se po chvíli schová
  const indicatorTimer = useRef<number | undefined>(undefined)
  const flashIndicator = useCallback(() => {
    setIndicator(true)
    window.clearTimeout(indicatorTimer.current)
    indicatorTimer.current = window.setTimeout(() => setIndicator(false), INDICATOR_MS)
  }, [])
  useEffect(() => () => window.clearTimeout(indicatorTimer.current), [])

  // Kolečko: zvětšení kolem místa pod kurzorem (listener ručně kvůli preventDefault – React ho registruje jako pasivní)
  useEffect(() => {
    const area = areaRef.current
    if (!area) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const rect = area.getBoundingClientRect()
      const cx = e.clientX - rect.left - rect.width / 2
      const cy = e.clientY - rect.top - rect.height / 2
      setView(prev => {
        const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, prev.zoom * (e.deltaY < 0 ? WHEEL_STEP : 1 / WHEEL_STEP)))
        // Blízko 100 % dorovnat přesně, ať nezůstane 101 %
        const snapped = Math.abs(zoom - 1) < 0.03 ? 1 : zoom
        const k = snapped / prev.zoom
        return clamp({ zoom: snapped, x: cx - (cx - prev.x) * k, y: cy - (cy - prev.y) * k })
      })
      flashIndicator()
    }
    area.addEventListener('wheel', onWheel, { passive: false })
    return () => area.removeEventListener('wheel', onWheel)
  }, [clamp, flashIndicator])

  // Změna velikosti okna: přepočítat meze posunu
  useEffect(() => {
    const area = areaRef.current
    if (!area) return
    const observer = new ResizeObserver(() => setView(prev => clamp(prev)))
    observer.observe(area)
    return () => observer.disconnect()
  }, [clamp])

  // Po načtení poměru stran dorovnat posun podle skutečných rozměrů obrázku
  useEffect(() => { setView(prev => clamp(prev)) }, [ratio, clamp])

  const zoomed = view.zoom > 1

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !zoomed) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    dragRef.current = { pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, x: view.x, y: view.y }
    setDragging(true)
  }
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== e.pointerId) return
    setView(prev => clamp({ zoom: prev.zoom, x: drag.x + e.clientX - drag.startX, y: drag.y + e.clientY - drag.startY }))
  }
  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId !== e.pointerId) return
    dragRef.current = null
    setDragging(false)
  }

  return (
    <div
      ref={areaRef}
      className={`absolute inset-y-0 left-0 right-[20%] overflow-hidden select-none touch-none ${zoomed ? (dragging ? 'cursor-grabbing' : 'cursor-grab') : 'cursor-default'}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onDoubleClick={() => { setView(FIT); flashIndicator() }}
    >
      <div
        className="absolute inset-0 bg-no-repeat bg-center bg-contain transition-[background-image] duration-700"
        style={{
          backgroundImage: image ? `url('${image}')` : undefined,
          transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`,
        }}
      />
      {showZoomPercent && (
      <div
        className={`absolute bottom-4 left-4 px-3 py-1.5 rounded-lg bg-black/70 border border-white/20 text-white text-lg font-semibold tabular-nums pointer-events-none transition-opacity duration-300 ${indicator ? 'opacity-100' : 'opacity-0'}`}
      >
        {Math.round(view.zoom * 100)} %
      </div>
      )}
    </div>
  )
}
