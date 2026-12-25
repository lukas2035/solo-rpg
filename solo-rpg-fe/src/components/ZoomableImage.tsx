import { useCallback, useEffect, useRef, useState } from 'react'
import { isTextField } from '../utils/keyboard'
import { useUiConfig } from '../utils/uiConfig'

interface ZoomableImageProps {
  /** URL obrázku; null = žádný obrázek */
  image: string | null
  /** Umístění a velikost plochy (např. `absolute inset-0`) */
  className?: string
  /** Umístění, které nejde vyjádřit třídou (např. šířka měněná tažením) */
  style?: React.CSSProperties
  /**
   * Klik bez tažení (např. zavření zobrazení přes celou obrazovku). Tažení zvětšeného obrázku se jako klik nepočítá.
   * Bez této funkce dvojklik vrací zvětšení na 100 %.
   */
  onClick?: () => void
  /** Vodorovné zarovnání obrázku užšího než plocha (výchozí na střed); drží se i při zvětšení, dokud se obrázek vejde */
  align?: 'center' | 'right'
  /** Umístění ukazatele zvětšení (výchozí vlevo dole) – jinde, když dole něco leží */
  indicatorClassName?: string
  /**
   * Obrázek zakrývá celou aplikaci: klávesy ↑ ↓ patří vždy jemu, i když kurzor zůstal v textu pod ním. Jinak je
   * dostane jen mimo psaní a když ho nezakrývá dialog.
   */
  coversApp?: boolean
}

const MIN_ZOOM = 1
const MAX_ZOOM = 8
/** Násobek zvětšení na jeden krok kolečka */
const WHEEL_STEP = 1.1
/** Jak dlouho po změně zůstane vidět ukazatel zvětšení (ms) */
const INDICATOR_MS = 1200
/** O kolik pixelů se musí myš se stisknutým tlačítkem pohnout, aby šlo o tažení a ne o klik */
const DRAG_THRESHOLD = 4
/** Posun na jeden stisk klávesy ↑ / ↓ (px); podržená klávesa ho opakuje */
const KEY_STEP = 60

interface View {
  zoom: number
  /** Posun středu obrázku vůči středu plochy (px) */
  x: number
  y: number
}

const FIT: View = { zoom: 1, x: 0, y: 0 }

/**
 * Prohlížeč obrázku se zvětšováním a posunem – společný pro interaktivní pohled i zobrazení přes celou obrazovku.
 * Při 100 % se obrázek vejde celý. Kolečko myši zvětšuje / zmenšuje kolem kurzoru (v rohu se krátce ukáže zvětšení
 * v procentech, je-li to zapnuté v `.env`), zvětšený obrázek se posouvá tažením levým tlačítkem a nejde odtáhnout
 * z plochy. Klávesy ↑ ↓ posouvají obrázek vyšší než plocha (↓ ukáže jeho nižší část). Při změně obrázku se pohled
 * vrátí na 100 % a obrázky se pozvolna prolnou.
 */
export default function ZoomableImage({ image, className = '', style, onClick, align = 'center', indicatorClassName = 'bottom-4 left-4', coversApp = false }: ZoomableImageProps) {
  const { showZoomPercent } = useUiConfig()
  const areaRef = useRef<HTMLDivElement | null>(null)
  const [view, setView] = useState<View>(FIT)
  /** Poměr stran obrázku (šířka / výška); null = ještě nenačten */
  const [ratio, setRatio] = useState<number | null>(null)
  const [indicator, setIndicator] = useState(false)
  const [dragging, setDragging] = useState(false)
  /** Poslední posun byl klávesou – animuje se, aby neskákal; tažení a kolečko musí reagovat hned */
  const [glide, setGlide] = useState(false)
  /** Stisk levého tlačítka: výchozí poloha myši a obrázku; `moved` = už jde o tažení */
  const pressRef = useRef<{ pointerId: number; startX: number; startY: number; x: number; y: number; moved: boolean } | null>(null)
  const ratioRef = useRef<number | null>(null)

  // Nový obrázek: zjistit poměr stran (pro meze posunu) a vrátit pohled na 100 %
  useEffect(() => {
    ratioRef.current = null
    setRatio(null)
    setGlide(false)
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

  /**
   * Omezí posun tak, aby zvětšený obrázek nešel odtáhnout z plochy. Co se do plochy vejde, zůstává vycentrované,
   * při `align="right"` vodorovně u pravého okraje. `x` / `y` jsou posun navíc k výchozí poloze obrázku (při 100 %).
   */
  const clamp = useCallback((next: View): View => {
    const area = areaRef.current
    if (!area) return next
    const { width, height } = area.getBoundingClientRect()
    const r = ratioRef.current ?? width / height
    // Velikost obrázku při 100 % (vejde se celý)
    const fitWidth = Math.min(width, height * r)
    const fitHeight = fitWidth / r
    // Odsazení středu obrázku od středu plochy při 100 % (zarovnání doprava); zvětšení ho násobí
    const offset = align === 'right' ? (width - fitWidth) / 2 : 0
    const scaledWidth = fitWidth * next.zoom
    const center = next.x + offset * next.zoom
    const clampedCenter = scaledWidth <= width
      ? (align === 'right' ? (width - scaledWidth) / 2 : 0)
      : Math.min((scaledWidth - width) / 2, Math.max(-(scaledWidth - width) / 2, center))
    const maxY = Math.max(0, (fitHeight * next.zoom - height) / 2)
    return { zoom: next.zoom, x: clampedCenter - offset * next.zoom, y: Math.min(maxY, Math.max(-maxY, next.y)) }
  }, [align])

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
      setGlide(false)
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

  // Klávesy ↑ ↓: posun obrázku vyššího než plocha
  const zoom = view.zoom
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return
      const overflows = clamp({ zoom, x: 0, y: Infinity }).y > 0
      if (!coversApp) {
        const area = areaRef.current
        if (!area || !overflows || e.defaultPrevented || isTextField(e.target)) return
        // Levý okraj plochy zakrývá jen dialog přes celé okno – šipky pak patří jemu
        const rect = area.getBoundingClientRect()
        if (!area.contains(document.elementFromPoint(rect.left + 2, rect.top + rect.height / 2))) return
      }
      e.preventDefault()
      if (coversApp) e.stopPropagation()
      if (!overflows || pressRef.current) return
      setGlide(true)
      setView(prev => clamp({ ...prev, y: prev.y + (e.key === 'ArrowUp' ? KEY_STEP : -KEY_STEP) }))
    }
    window.addEventListener('keydown', onKey, coversApp)
    return () => window.removeEventListener('keydown', onKey, coversApp)
  }, [zoom, coversApp, clamp])

  const zoomed = zoom > 1

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    pressRef.current = { pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, x: view.x, y: view.y, moved: false }
  }
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const press = pressRef.current
    if (!press || press.pointerId !== e.pointerId) return
    const dx = e.clientX - press.startX
    const dy = e.clientY - press.startY
    // Táhnout jde jen zvětšený obrázek; při 100 % je každé puštění tlačítka klik
    if (!zoomed) return
    if (!press.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return
    press.moved = true
    setDragging(true)
    setGlide(false)
    setView(prev => clamp({ zoom: prev.zoom, x: press.x + dx, y: press.y + dy }))
  }
  /** Poslední stisk skončil tažením – následující událost `click` se pak nepočítá jako klik */
  const draggedRef = useRef(false)
  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const press = pressRef.current
    if (!press || press.pointerId !== e.pointerId) return
    pressRef.current = null
    setDragging(false)
    draggedRef.current = press.moved
  }
  const onPointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    if (pressRef.current?.pointerId !== e.pointerId) return
    pressRef.current = null
    setDragging(false)
    draggedRef.current = true
  }
  // Klik se vyřizuje až v události `click` (ne při puštění tlačítka), aby po zavření nedopadl na prvek pod obrázkem,
  // a nesmí probublat k dialogu, ze kterého se zobrazení otevřelo
  const handleClick = (e: React.MouseEvent) => {
    e.stopPropagation()
    if (!draggedRef.current) onClick?.()
    draggedRef.current = false
  }

  const cursor = dragging ? 'cursor-grabbing' : zoomed ? 'cursor-grab' : onClick ? 'cursor-pointer' : 'cursor-default'

  return (
    <div
      ref={areaRef}
      className={`overflow-hidden select-none touch-none ${cursor} ${className}`}
      style={style}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onClick={handleClick}
      onDoubleClick={onClick ? undefined : () => { setGlide(false); setView(FIT); flashIndicator() }}
    >
      <div
        className={`absolute inset-0 bg-no-repeat bg-contain ${glide ? 'transition-[background-image,transform] [transition-duration:700ms,150ms]' : 'transition-[background-image] duration-700'} ${align === 'right' ? 'bg-right' : 'bg-center'}`}
        style={{
          backgroundImage: image ? `url('${image}')` : undefined,
          transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`,
        }}
      />
      {showZoomPercent && (
        <div
          className={`absolute ${indicatorClassName} px-3 py-1.5 rounded-lg bg-black/70 border border-white/20 text-white text-lg font-semibold tabular-nums pointer-events-none transition-opacity duration-300 ${indicator ? 'opacity-100' : 'opacity-0'}`}
        >
          {Math.round(view.zoom * 100)} %
        </div>
      )}
    </div>
  )
}
