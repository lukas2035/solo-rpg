import { useCallback, useEffect, useRef, useState } from 'react'
import { IMAGE_USES, type ImageRef, type ImageUse, type ProseImage } from '@solo-rpg/shared'
import { assetUrl, deleteProseImage, listProseImages, replaceProseImage, useAssetVersion } from '../utils/api'
import PortraitModal from './PortraitModal'
import { useEscapeKey } from '../utils/escapeKey'

interface ProseImageLibraryModalProps {
  game: string
  /** Volitelný nadpis (např. „Vyber obrázek pozadí“) */
  title?: string
  /** Výběr obrázku: dialog nabídne tlačítko „Vybrat“ a po výběru se zavře */
  onSelect?: (path: ImageRef) => void
  /** Volá se po nahrazení / smazání obrázku – rodič si znovu načte scény a text (odkazy se mohly změnit) */
  onChanged?: () => void | Promise<void>
  onClose: () => void
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} kB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

const USE_LABELS: Record<ImageUse, { icon: string; label: string }> = {
  portrait: { icon: '👤', label: 'Portrét postavy' },
  background: { icon: '🖼', label: 'Pozadí' },
  prose: { icon: '✍️', label: 'Próza' },
  gallery: { icon: '📸', label: 'Fotopříběh' },
  notes: { icon: '📝', label: 'Poznámky' },
}

/** Filtr podle použití: `yes` = jen obrázky takto aktuálně použité, `no` = jen obrázky takto nepoužité */
type UseFilter = 'yes' | 'no'
const NEXT_FILTER: Record<'off' | UseFilter, UseFilter | undefined> = { off: 'yes', yes: 'no', no: undefined }

/**
 * Zmenšenina v knihovně: obrázek se začne načítat až ve chvíli, kdy se dlaždice přiblíží k viditelné části seznamu
 * (prohlížeč jinak načítá a rozbaluje všechny obrázky v plné velikosti najednou). Jednou načtený už zůstává.
 */
function LazyThumbnail({ url, alt, onOpen }: { url: string | null; alt: string; onOpen?: () => void }) {
  const boxRef = useRef<HTMLDivElement | null>(null)
  const [near, setNear] = useState(false)

  useEffect(() => {
    const box = boxRef.current
    if (!box || near) return
    const observer = new IntersectionObserver(
      entries => { if (entries.some(e => e.isIntersecting)) setNear(true) },
      // Sleduje se nejbližší scrollovací předek; s předstihem jedné řady dlaždic, ať při scrollování neproblikává
      { root: box.closest('[data-thumbnail-scroll]'), rootMargin: '250px 0px' },
    )
    observer.observe(box)
    return () => observer.disconnect()
  }, [near])

  return (
    <div
      ref={boxRef}
      className={`aspect-square bg-black/40 flex items-center justify-center overflow-hidden ${url && onOpen ? 'cursor-zoom-in' : ''}`}
      title={url && onOpen ? 'Zobrazit obrázek přes celou obrazovku' : undefined}
      onClick={url && onOpen ? onOpen : undefined}
      // Dvojklik na zmenšeninu nemá obrázek zároveň vybrat – první klik už otevřel zobrazení přes celou obrazovku
      onDoubleClick={url && onOpen ? (e) => e.stopPropagation() : undefined}
    >
      {!url ? (
        <span className="text-xs opacity-60">?</span>
      ) : near ? (
        <img src={url} alt={alt} decoding="async" className="w-full h-full object-contain" draggable={false} />
      ) : null}
    </div>
  )
}

/**
 * Knihovna obrázků kampaně: zmenšeniny všech obrázků – portréty postav, ilustrace v próze a poznámkách, pozadí scén.
 * Umožňuje obrázek vybrat (portrét / vložení do textu / pozadí), filtrovat podle toho, kde se aktuálně používá
 * (i opačně – kde se nepoužívá), nahradit jiným souborem (odkazy v kampani se přepíší)
 * nebo smazat – s varováním, kolikrát na něj kampaň odkazuje (odkazy se smažou spolu s ním).
 */
export default function ProseImageLibraryModal({ game, title, onSelect, onChanged, onClose }: ProseImageLibraryModalProps) {
  const version = useAssetVersion()
  const [images, setImages] = useState<ProseImage[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const replaceRef = useRef<HTMLInputElement | null>(null)
  const replacingRef = useRef<string | null>(null)
  /** Filtry podle použití; chybějící klíč = použití se neřeší */
  const [filters, setFilters] = useState<Partial<Record<ImageUse, UseFilter>>>({})
  const [onlyUnused, setOnlyUnused] = useState(false)
  /** Obrázek zobrazený přes celou obrazovku (klik na zmenšeninu) */
  const [fullscreen, setFullscreen] = useState<{ url: string; name: string } | null>(null)
  // Esc = totéž co klik mimo dialog; obrázek přes celou obrazovku otevřený nad knihovnou si Esc vezme sám
  useEscapeKey(() => { if (!busy) onClose() })
  const filtering = onlyUnused || IMAGE_USES.some(use => filters[use])
  const visible = (images ?? []).filter(img =>
    onlyUnused ? img.usage === 0 : IMAGE_USES.every(use => (filters[use] === 'yes' ? img.uses[use] > 0 : filters[use] === 'no' ? img.uses[use] === 0 : true)),
  )

  const reload = useCallback(async () => {
    try {
      setImages(await listProseImages(game))
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Načtení knihovny selhalo.')
    }
  }, [game])

  useEffect(() => { void reload() }, [reload])

  const handleReplaceFile = async (file: File) => {
    const path = replacingRef.current
    replacingRef.current = null
    if (!path) return
    setBusy(path)
    try {
      await replaceProseImage(game, path, file)
      await reload()
      await onChanged?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nahrazení obrázku selhalo.')
    } finally {
      setBusy(null)
    }
  }

  const handleDelete = async (image: ProseImage) => {
    const warning = image.usage > 0
      ? `Na obrázek „${image.name}“ odkazuje kampaň ${image.usage}×:\n${image.places.map(p => `• ${p}`).join('\n')}\n\nSmazáním se všechny tyto odkazy odstraní.\n\nOpravdu smazat?`
      : `Opravdu smazat obrázek „${image.name}“ z knihovny?`
    if (!window.confirm(warning)) return
    setBusy(image.path)
    try {
      await deleteProseImage(game, image.path)
      if (selected === image.path) setSelected(null)
      await reload()
      await onChanged?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Smazání obrázku selhalo.')
    } finally {
      setBusy(null)
    }
  }

  const smallButton = 'px-2 h-7 rounded-md text-xs border border-white/15 hover:border-cyan-400/60 hover:bg-white/10 disabled:opacity-40 disabled:cursor-not-allowed'

  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4" onClick={e => { e.stopPropagation(); if (!busy) onClose() }}>
      <div
        className="bg-[#111] border-2 border-cyan-500/60 rounded-xl p-6 w-[900px] max-w-full max-h-full overflow-hidden flex flex-col gap-4"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center gap-3">
          <h2 className="text-xl font-bold text-cyan-300">🗂️ {title ?? 'Knihovna obrázků'}</h2>
          <span className="text-xs opacity-60">{images ? (filtering ? `${visible.length} z ${images.length} obrázků` : `${images.length} obrázků`) : ''}</span>
          <button type="button" onClick={() => void reload()} title="Načíst knihovnu znovu a přepočítat použití obrázků z aktuálního stavu kampaně" className="ml-auto px-3 h-8 rounded-md border border-white/15 hover:bg-white/10 text-sm">↻ Aktualizovat</button>
          <button type="button" onClick={onClose} className="px-3 h-8 rounded-md border border-white/15 hover:bg-white/10 text-sm">Zavřít</button>
        </div>
        <p className="text-sm text-[var(--text)] opacity-80">
          Všechny obrázky této kampaně – portréty postav, ilustrace v próze a poznámkách, galerie fotopříběhů i pozadí scén. Nahrazení přepíše obrázek všude,
          kde se používá; smazání odstraní i odkazy na něj. Kde se obrázek používá, se počítá z aktuálního stavu kampaně.
        </p>
        <div className="flex items-center gap-2 flex-wrap text-xs">
          <span className="opacity-70">Filtr podle použití:</span>
          {IMAGE_USES.map(use => {
            const state = filters[use]
            return (
              <button
                key={use}
                type="button"
                disabled={onlyUnused}
                onClick={() => setFilters(prev => ({ ...prev, [use]: NEXT_FILTER[state ?? 'off'] }))}
                title={`${USE_LABELS[use].label}: klikáním přepínáš – nefiltrovat → jen obrázky takto použité → jen obrázky takto nepoužité`}
                className={`px-2 h-7 rounded-md border transition-colors disabled:opacity-40 ${
                  state === 'yes' ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200' : state === 'no' ? 'border-red-400 bg-red-500/20 text-red-200' : 'border-white/15 hover:border-white/40'
                }`}
              >
                {state === 'yes' ? '✓ ' : state === 'no' ? '✕ ' : ''}{USE_LABELS[use].icon} {USE_LABELS[use].label}
              </button>
            )
          })}
          <button
            type="button"
            onClick={() => setOnlyUnused(v => !v)}
            title="Jen obrázky, které se v kampani nikde nepoužívají"
            className={`px-2 h-7 rounded-md border transition-colors ${onlyUnused ? 'border-amber-400 bg-amber-500/20 text-amber-200' : 'border-white/15 hover:border-white/40'}`}
          >
            {onlyUnused ? '✓ ' : ''}Nikde nepoužité
          </button>
          {filtering && (
            <button type="button" onClick={() => { setFilters({}); setOnlyUnused(false) }} className="px-2 h-7 rounded-md text-cyan-300 hover:underline">Zrušit filtry</button>
          )}
        </div>
        {error && <div className="text-sm text-red-300">{error}</div>}

        <div className="flex-1 min-h-0 overflow-y-auto" data-thumbnail-scroll>
          {images === null ? (
            <div className="text-sm opacity-60 py-8 text-center">Načítám…</div>
          ) : images.length === 0 ? (
            <div className="text-sm opacity-60 py-8 text-center">Knihovna je prázdná – obrázky se do ní přidávají nastavením portrétu postavy, vložením do textu nebo nastavením pozadí scény.</div>
          ) : visible.length === 0 ? (
            <div className="text-sm opacity-60 py-8 text-center">Zvoleným filtrům neodpovídá žádný obrázek.</div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
              {visible.map(img => {
                const url = assetUrl(game, img.path, version)
                const isSelected = selected === img.path
                const isBusy = busy === img.path
                return (
                  <div
                    key={img.path}
                    className={`flex flex-col rounded-lg border overflow-hidden bg-white/5 cursor-pointer transition-colors ${
                      isSelected ? 'border-cyan-400 ring-1 ring-cyan-400/60' : 'border-white/10 hover:border-white/30'
                    }`}
                    onClick={() => setSelected(img.path)}
                    onDoubleClick={() => onSelect?.(img.path)}
                    title={onSelect ? 'Klik na obrázek = zobrazit celý; dvojklik na popisek nebo tlačítko „Vybrat“ = vybrat' : undefined}
                  >
                    <LazyThumbnail url={url} alt={img.name} onOpen={url ? () => setFullscreen({ url, name: img.name }) : undefined} />
                    <div className="p-2 flex flex-col gap-1 text-xs">
                      <div className="truncate" title={img.name}>{img.name}</div>
                      <div className="flex items-center gap-2 opacity-60">
                        <span>{formatSize(img.size)}</span>
                        <span className={img.usage === 0 ? 'text-amber-300' : ''} title={img.usage === 0 ? 'Obrázek se v kampani nikde nepoužívá' : `Kde se používá:\n${img.places.join('\n')}`}>
                          {img.usage === 0 ? 'nepoužitý' : `${img.usage}× použitý`}
                        </span>
                      </div>
                      {img.usage > 0 && (
                        <div className="flex gap-1 flex-wrap" title={`Kde se používá:\n${img.places.join('\n')}`}>
                          {IMAGE_USES.filter(use => img.uses[use] > 0).map(use => (
                            <span key={use} className="px-1.5 py-0.5 rounded bg-white/10">
                              {USE_LABELS[use].icon} {USE_LABELS[use].label}{img.uses[use] > 1 ? ` ${img.uses[use]}×` : ''}
                            </span>
                          ))}
                        </div>
                      )}
                      <div className="flex gap-1 mt-1">
                        {onSelect && (
                          <button type="button" disabled={isBusy} onClick={e => { e.stopPropagation(); onSelect(img.path) }} className={`${smallButton} text-cyan-300 flex-1`}>
                            Vybrat
                          </button>
                        )}
                        <button
                          type="button"
                          title="Nahradit jiným souborem (všude v kampani)"
                          disabled={isBusy}
                          onClick={e => { e.stopPropagation(); replacingRef.current = img.path; replaceRef.current?.click() }}
                          className={smallButton}
                        >
                          🔁
                        </button>
                        <button
                          type="button"
                          title="Smazat z knihovny i z textů"
                          disabled={isBusy}
                          onClick={e => { e.stopPropagation(); void handleDelete(img) }}
                          className={`${smallButton} hover:bg-red-500/30 hover:border-red-400/60`}
                        >
                          🗑
                        </button>
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        <input
          ref={replaceRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={e => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (file) void handleReplaceFile(file)
          }}
        />
      </div>

      {/* Celý obrázek po kliknutí na zmenšeninu – zvětšení kolečkem, posun tažením; klik nebo Esc zavře */}
      {fullscreen && <PortraitModal image={fullscreen.url} character={fullscreen.name} onClose={() => setFullscreen(null)} />}
    </div>
  )
}
