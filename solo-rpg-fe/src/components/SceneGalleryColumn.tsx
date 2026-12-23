import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { assetUrl, useAssetVersion } from '../utils/api'
import { useGalleryEditor, type SceneGallerySource } from '../hooks/useGalleryEditor'
import GalleryAddButtons from './GalleryAddButtons'
import GalleryThumb from './GalleryThumb'
import PortraitModal from './PortraitModal'
import ProseImageLibraryModal from './ProseImageLibraryModal'

/**
 * Obrázky fotopříběhu pod sebou vpravo od textu (běžné zobrazení, mimo interaktivní pohled). Klik otevře obrázek přes
 * celou obrazovku, kde se dá listovat celou galerií. Sloupec při posouvání textu zůstává na místě (`ProseEditor.aside`).
 */
export default function SceneGalleryColumn(source: SceneGallerySource) {
  const { game, gallery, current, onShow, onLibraryChanged } = source
  const version = useAssetVersion()
  const editor = useGalleryEditor(source, 'y')
  const { index, upload, error } = editor
  const listRef = useRef<HTMLDivElement | null>(null)
  const [fullscreen, setFullscreen] = useState(false)
  const [libraryOpen, setLibraryOpen] = useState(false)

  // Obrázek, na kterém prohlížení stojí (po listování přes celou obrazovku, po přidání), držet ve sloupci vidět
  useEffect(() => {
    const list = listRef.current
    const thumb = list?.children[index]
    if (!list || !(thumb instanceof HTMLElement)) return
    const top = thumb.offsetTop
    const bottom = top + thumb.offsetHeight
    if (top < list.scrollTop) list.scrollTo({ top })
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTo({ top: bottom - list.clientHeight })
  }, [index])

  const fullscreenUrl = fullscreen ? assetUrl(game, current, version) : null

  return (
    <>
      <div tabIndex={-1} className="relative h-full py-3 pr-2 flex flex-col gap-2 outline-none cursor-default font-sans text-sm leading-tight" {...editor.areaProps}>
        <div ref={listRef} className="relative min-h-0 flex flex-col gap-2 overflow-y-auto [scrollbar-width:none]" {...editor.listProps}>
          {gallery.map(ref => (
            <GalleryThumb
              key={ref}
              {...editor.thumbProps(ref)}
              clickHint="klik ho zobrazí přes celou obrazovku"
              onClick={() => { onShow(ref); setFullscreen(true) }}
              className="w-full"
              buttonClassName="min-h-16 border-transparent hover:border-[var(--accent)] cursor-zoom-in"
              imageClassName="h-auto"
            />
          ))}
        </div>
        {gallery.length === 0 && !upload && (
          <div className="px-2 py-4 rounded-md border border-dashed border-white/25 bg-black/60 text-center text-white/70">
            <div className="text-3xl mb-1">📸</div>
            Přetáhni sem obrázky fotopříběhu
          </div>
        )}
        {error && (
          <div className="shrink-0 flex items-start gap-1 px-2 py-1 rounded-md bg-red-900/90 border border-red-500 text-xs text-red-100 text-left">
            <span className="flex-1 min-w-0 break-words">{error}</span>
            <button type="button" onClick={() => editor.setError(null)} title="Skrýt">✕</button>
          </div>
        )}
        <div className="shrink-0 flex flex-col gap-1">
          <GalleryAddButtons
            upload={upload}
            onFiles={files => void editor.add(files)}
            onOpenLibrary={() => setLibraryOpen(true)}
            buttonClassName="w-full h-7 rounded-md border border-white/20 bg-black/60 text-white text-xs whitespace-nowrap hover:border-[var(--accent)] disabled:opacity-40"
          />
        </div>
        {editor.fileOver && (
          <div className="absolute inset-y-2 left-0 right-1 rounded-lg border-2 border-dashed border-[var(--accent)] bg-black/80 flex items-center justify-center p-2 text-center text-white pointer-events-none">
            Pusť obrázky – přidají se do galerie
          </div>
        )}
      </div>

      {/* Do <body>: sloupec leží uvnitř posuvné stránky a dialogy by zůstaly pod okolními lištami */}
      {fullscreenUrl && createPortal(
        <PortraitModal
          image={fullscreenUrl}
          character={`Obrázek ${index + 1}`}
          onStep={gallery.length > 1 ? editor.step : undefined}
          position={`${index + 1} / ${gallery.length}`}
          onClose={() => setFullscreen(false)}
        />,
        document.body,
      )}
      {libraryOpen && createPortal(
        <ProseImageLibraryModal
          game={game}
          title="Přidat obrázek do fotopříběhu"
          onSelect={ref => { setLibraryOpen(false); if (ref) editor.append([ref]) }}
          onChanged={onLibraryChanged}
          onClose={() => setLibraryOpen(false)}
        />,
        document.body,
      )}
    </>
  )
}
