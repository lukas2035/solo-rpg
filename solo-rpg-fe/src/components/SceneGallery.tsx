import { useCallback, useEffect, useRef, useState } from 'react'
import { useGalleryEditor, type SceneGallerySource } from '../hooks/useGalleryEditor'
import GalleryAddButtons from './GalleryAddButtons'
import GalleryThumb from './GalleryThumb'
import ProseImageLibraryModal from './ProseImageLibraryModal'

interface SceneGalleryProps extends SceneGallerySource {
  /** Ukončí interaktivní pohled */
  onExit: () => void
  /** Zvětšovatelný obrázek přes celou plochu */
  children: React.ReactNode
}

/** Jak dlouho po posledním pohybu myši zůstanou ovládací prvky vidět (ms) */
const IDLE_MS = 2500

const isTextField = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))

/**
 * Galerie fotopříběhu nad obrázkem v interaktivním pohledu: šipky, klávesy ← →, pás náhledů s přidáváním, řazením
 * a odebíráním. Obrázky se mění jen ručně – nezávisle na textu i namlouvání. Ovládání se bez pohybu myši schová.
 */
export default function SceneGallery({ onExit, children, ...source }: SceneGalleryProps) {
  const { game, gallery, current, textImageShown, onShow, onLibraryChanged } = source
  const editor = useGalleryEditor(source, 'x')
  const { index, step, upload, error } = editor
  const areaRef = useRef<HTMLDivElement | null>(null)
  const stripRef = useRef<HTMLDivElement | null>(null)
  const [awake, setAwake] = useState(true)
  const [libraryOpen, setLibraryOpen] = useState(false)

  const empty = gallery.length === 0
  const controlsVisible = awake || empty || !!upload || !!error || editor.dragging

  // ---------- schovávání ovládání ----------

  const idleTimer = useRef<number | undefined>(undefined)
  /** Myš je na ovládacím prvku – nesmí zmizet pod rukou */
  const overControls = useRef(false)
  const sleepLater = useCallback(() => {
    window.clearTimeout(idleTimer.current)
    const sleep = () => {
      if (overControls.current) idleTimer.current = window.setTimeout(sleep, IDLE_MS)
      else setAwake(false)
    }
    idleTimer.current = window.setTimeout(sleep, IDLE_MS)
  }, [])
  const wake = () => {
    setAwake(true)
    sleepLater()
  }
  useEffect(() => {
    sleepLater()
    return () => window.clearTimeout(idleTimer.current)
  }, [sleepLater])
  const controlsHover = {
    onPointerEnter: () => { overControls.current = true },
    onPointerLeave: () => { overControls.current = false },
  }

  // ---------- přepínání ----------

  // Klávesy ← → kdekoli mimo psaní (i po kliknutí na přehrávání v panelu namlouvání)
  useEffect(() => {
    if (libraryOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
      if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || isTextField(e.target)) return
      e.preventDefault()
      step(e.key === 'ArrowLeft' ? -1 : 1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [step, libraryOpen])

  // Náhled zobrazeného obrázku držet v pásu vidět
  useEffect(() => {
    const strip = stripRef.current
    const thumb = strip?.children[index]
    if (!strip || !(thumb instanceof HTMLElement)) return
    strip.scrollTo({ left: thumb.offsetLeft - (strip.clientWidth - thumb.clientWidth) / 2, behavior: 'smooth' })
  }, [index])

  const fade = `transition-opacity duration-300 ${controlsVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'}`
  const arrowClass = `absolute top-1/2 -translate-y-1/2 w-12 h-20 rounded-lg bg-black/50 border border-white/15 text-white text-3xl hover:bg-black/80 hover:border-[var(--accent)] ${fade}`
  const addClass = 'px-3 h-8 rounded-md border border-white/20 bg-black/60 text-white text-sm whitespace-nowrap hover:border-[var(--accent)] disabled:opacity-40'

  return (
    <>
      <div
        ref={areaRef}
        tabIndex={-1}
        className="absolute inset-0 overflow-hidden outline-none"
        onPointerMove={wake}
        // Klik do obrázku ukončí psaní v textu, aby šipky a Ctrl+V patřily galerii (ZoomableImage si zaměření sám nebere)
        onPointerDownCapture={e => { if (!(e.target instanceof Element && e.target.closest('button'))) areaRef.current?.focus({ preventScroll: true }) }}
        {...editor.areaProps}
      >
        {children}

        <button type="button" onClick={onExit} title="Ukončit interaktivní pohled – vrátí horní lišty a výběr scény (zpět tlačítkem 📺)" className={`absolute top-4 left-4 ${addClass} ${fade}`} {...controlsHover}>
          ✕ Zpět do aplikace
        </button>
        {!empty && (
          <div className={`absolute top-4 right-4 px-3 h-8 flex items-center rounded-md bg-black/60 text-white text-sm tabular-nums ${fade} !pointer-events-none`}>
            {textImageShown ? 'obrázek z textu' : `${index + 1} / ${gallery.length}`}
          </div>
        )}

        {(gallery.length > 1 || (textImageShown && !empty)) && (
          <>
            <button type="button" onClick={() => step(-1)} title="Předchozí obrázek (←)" aria-label="Předchozí obrázek" className={`left-4 ${arrowClass}`} {...controlsHover}>‹</button>
            <button type="button" onClick={() => step(1)} title="Další obrázek (→)" aria-label="Další obrázek" className={`right-4 ${arrowClass}`} {...controlsHover}>›</button>
          </>
        )}

        {empty && !textImageShown && !upload && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-8 text-center text-white/50 pointer-events-none">
            <span className="text-5xl">📸</span>
            <span>Přetáhni sem obrázky fotopříběhu – klidně víc najednou.</span>
            <span className="text-sm">Nebo klikni sem a vlož je přes Ctrl+V, případně použij tlačítka dole.</span>
          </div>
        )}

        <div className={`absolute inset-x-0 bottom-0 p-3 pt-8 flex flex-col gap-2 bg-gradient-to-t from-black/90 to-transparent ${fade}`} {...controlsHover}>
          {error && (
            <div className="flex items-start gap-2 px-3 py-2 rounded-md bg-red-900/80 border border-red-500 text-sm text-red-100 text-left">
              <span className="flex-1">{error}</span>
              <button type="button" onClick={() => editor.setError(null)} title="Skrýt">✕</button>
            </div>
          )}
          <div className="flex items-end gap-3">
            <div
              ref={stripRef}
              className="relative flex-1 min-w-0 flex gap-2 overflow-x-auto pb-1"
              {...editor.listProps}
              onWheel={e => { if (e.deltaY) e.currentTarget.scrollLeft += e.deltaY }}
            >
              {gallery.map(ref => (
                <GalleryThumb
                  key={ref}
                  {...editor.thumbProps(ref)}
                  clickHint="klik ho zobrazí"
                  onClick={() => onShow(ref)}
                  className="w-16 h-16"
                  buttonClassName={`h-full ${ref === current && !textImageShown ? 'border-[var(--accent)]' : 'border-transparent opacity-70 hover:opacity-100'}`}
                  imageClassName="h-full object-cover"
                />
              ))}
            </div>
            <div className="shrink-0 flex flex-col gap-1">
              <GalleryAddButtons upload={upload} onFiles={files => void editor.add(files)} onOpenLibrary={() => setLibraryOpen(true)} buttonClassName={addClass} />
            </div>
          </div>
        </div>

        {editor.fileOver && (
          <div className="absolute inset-2 rounded-xl border-4 border-dashed border-[var(--accent)] bg-black/60 flex items-center justify-center text-white text-xl pointer-events-none">
            Pusť obrázky – přidají se do galerie
          </div>
        )}
      </div>

      {libraryOpen && (
        <ProseImageLibraryModal
          game={game}
          title="Přidat obrázek do fotopříběhu"
          onSelect={ref => { setLibraryOpen(false); if (ref) editor.append([ref]) }}
          onChanged={onLibraryChanged}
          onClose={() => setLibraryOpen(false)}
        />
      )}
    </>
  )
}
