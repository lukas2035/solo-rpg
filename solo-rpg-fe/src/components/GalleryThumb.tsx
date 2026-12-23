interface GalleryThumbProps {
  axis: 'x' | 'y'
  url: string | null
  /** Pořadí v galerii od 1 */
  number: number
  dragged: boolean
  /** Sem by se zařadil přetahovaný náhled */
  dropMark: 'before' | 'after' | null
  /** Co udělá klik (do nápovědy) */
  clickHint: string
  onClick: () => void
  onRemove: () => void
  onDragStart: (e: React.DragEvent) => void
  onDragEnd: () => void
  /** Velikost náhledu */
  className: string
  buttonClassName: string
  imageClassName: string
}

const DROP_MARK = {
  x: { before: 'inset-y-0 w-1 -left-1.5', after: 'inset-y-0 w-1 -right-1.5' },
  y: { before: 'inset-x-0 h-1 -top-1.5', after: 'inset-x-0 h-1 -bottom-1.5' },
}

/** Náhled obrázku v galerii fotopříběhu: klik, řazení tažením a křížek pro odebrání */
export default function GalleryThumb({ axis, url, number, dragged, dropMark, clickHint, onClick, onRemove, onDragStart, onDragEnd, className, buttonClassName, imageClassName }: GalleryThumbProps) {
  return (
    <div draggable onDragStart={onDragStart} onDragEnd={onDragEnd} className={`group relative shrink-0 ${className} ${dragged ? 'opacity-40' : ''}`}>
      <button
        type="button"
        onClick={onClick}
        title={`Obrázek ${number} – ${clickHint}, tažením změníš pořadí`}
        className={`block w-full rounded-md overflow-hidden border-2 bg-white/5 ${buttonClassName}`}
      >
        {url && <img src={url} alt="" loading="lazy" decoding="async" draggable={false} className={`block w-full ${imageClassName}`} />}
      </button>
      <button
        type="button"
        onClick={onRemove}
        title="Odebrat z galerie (v knihovně obrázků zůstane)"
        aria-label={`Odebrat obrázek ${number} z galerie`}
        className="absolute top-0.5 right-0.5 w-5 h-5 rounded bg-black/80 text-white text-xs leading-none opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:bg-red-600"
      >
        ✕
      </button>
      {dropMark && <div className={`absolute rounded bg-[var(--accent)] pointer-events-none ${DROP_MARK[axis][dropMark]}`} />}
    </div>
  )
}
