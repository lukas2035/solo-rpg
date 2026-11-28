import { useEffect, useRef, useState } from 'react'
import type { ImageRef, ProseBackground, ProseBackgroundMode } from '@solo-rpg/shared'
import { PROSE_BACKGROUND_DARK_COLOR, PROSE_BACKGROUND_LIGHT_COLOR } from '@solo-rpg/shared'
import { assetUrl, useAssetVersion } from '../utils/api'
import { inputClass } from '../utils/forms'
import { PROSE_BACKGROUND_MODES, proseBackgroundStyle } from '../utils/proseStyle'
import ColorField from './ColorField'
import ProseImageLibraryModal from './ProseImageLibraryModal'

/** Nové pozadí k uložení: obrázek buď odkaz z knihovny / beze změny (string), nový soubor či URL k nahrání, nebo null = bez obrázku */
export interface ProseBackgroundDraft {
  image: ImageRef | File
  mode: ProseBackgroundMode
  color: string
}

interface ProseBackgroundModalProps {
  game: string
  value: ProseBackground
  onSave: (draft: ProseBackgroundDraft) => Promise<void>
  /** Po změně knihovny (nahrazení / smazání obrázku) – rodič znovu načte scény a text */
  onLibraryChanged?: () => void | Promise<void>
  /** `play` = pozadí hrané scény: jen obrázek přes celou plochu (bez způsobu vykreslení a barvy podkladu) */
  variant?: 'prose' | 'play'
  /** Text potvrzovacího tlačítka (výchozí „Uložit pozadí“) */
  saveLabel?: string
  /** Vlastní nadpis a úvodní text dialogu (výchozí podle varianty) */
  title?: string
  description?: string
  onClose: () => void
}

/**
 * Dialog pozadí stránky prózy: obrázek (soubor, URL, nebo z knihovny kampaně), způsob vykreslení
 * (dlaždice v původní velikosti / originál / roztažení na šířku či výšku se zachováním poměru stran)
 * a barva podkladu. Náhled ukazuje výsledek v poměru stránky. Ve variantě `play` (hraná scéna) se vybírá jen obrázek.
 */
export default function ProseBackgroundModal({ game, value, onSave, onLibraryChanged, variant = 'prose', saveLabel = 'Uložit pozadí', title, description, onClose }: ProseBackgroundModalProps) {
  const play = variant === 'play'
  const version = useAssetVersion()
  const [image, setImage] = useState<ImageRef | File>(value.image)
  const [mode, setMode] = useState<ProseBackgroundMode>(value.mode)
  const [color, setColor] = useState(value.color)
  const [url, setUrl] = useState('')
  const [libraryOpen, setLibraryOpen] = useState(false)
  /** Celý obrázek přes obrazovku (klik na náhled) */
  const [zoomed, setZoomed] = useState(false)
  useEffect(() => {
    if (!zoomed) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setZoomed(false) } }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [zoomed])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement | null>(null)

  // Náhled nového souboru přes object URL (uvolnit při změně)
  const [filePreview, setFilePreview] = useState<string | null>(null)
  useEffect(() => {
    if (!(image instanceof File)) { setFilePreview(null); return }
    const objectUrl = URL.createObjectURL(image)
    setFilePreview(objectUrl)
    return () => URL.revokeObjectURL(objectUrl)
  }, [image])

  // Rozpracovaný obrázek z dialogu scény může být data: URL – ten se zobrazí přímo
  const inlineImage = typeof image === 'string' && /^(data|blob):/i.test(image)
  const previewUrl = image instanceof File ? filePreview : inlineImage ? image : image ? assetUrl(game, image, version) : null
  const imageLabel = !image ? 'bez obrázku' : image instanceof File ? image.name : inlineImage ? 'nový obrázek' : image.split('/').pop()

  const applyUrl = () => {
    const trimmed = url.trim()
    if (!/^https?:\/\//i.test(trimmed)) { setError('Zadej URL obrázku začínající http(s)://'); return }
    setImage(trimmed)
    setUrl('')
    setError(null)
  }

  /** Obrázek ze schránky jako soubor (schránka dává jen `image.png` bez smysluplného názvu) */
  const clipboardFile = (blob: Blob) => new File([blob], `schranka-${Date.now()}.${blob.type.split('/')[1]?.replace('jpeg', 'jpg') ?? 'png'}`, { type: blob.type })

  /** Tlačítko „Ze schránky“: obrázek (např. výřez obrazovky nebo zkopírovaný obrázek z webu), případně zkopírovaná URL obrázku */
  const pasteFromClipboard = async () => {
    setError(null)
    try {
      for (const item of await navigator.clipboard.read()) {
        const type = item.types.find(t => t.startsWith('image/'))
        if (type) { setImage(clipboardFile(await item.getType(type))); return }
      }
      const text = (await navigator.clipboard.readText()).trim()
      if (/^https?:\/\/\S+$/i.test(text)) { setImage(text); return }
      setError('Ve schránce není obrázek ani URL obrázku.')
    } catch {
      setError('Schránku se nepodařilo přečíst – povol prohlížeči přístup ke schránce, nebo obrázek vlož přes Ctrl+V.')
    }
  }

  // Ctrl+V kdekoli v dialogu: obrázek ze schránky; text (URL) jen mimo textová pole, ať jde dál normálně vkládat do pole URL
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (libraryOpen) return
      const file = [...(e.clipboardData?.files ?? [])].find(f => f.type.startsWith('image/'))
      if (file) {
        e.preventDefault()
        setImage(clipboardFile(file))
        setError(null)
        return
      }
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return
      const text = e.clipboardData?.getData('text/plain').trim() ?? ''
      if (/^https?:\/\/\S+$/i.test(text)) {
        e.preventDefault()
        setImage(text)
        setError(null)
      }
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [libraryOpen])

  const handleSave = async () => {
    setSaving(true)
    setError(null)
    try {
      await onSave({ image, mode, color })
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Uložení pozadí selhalo.')
    } finally {
      setSaving(false)
    }
  }

  const button = 'px-3 h-8 rounded-md text-sm border border-white/15 hover:border-cyan-400/60 hover:bg-white/10 disabled:opacity-40 disabled:cursor-not-allowed'

  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4" onClick={() => { if (!saving) onClose() }}>
      <div
        className="bg-[#111] border-2 border-cyan-500/60 rounded-xl p-6 w-[860px] max-w-full max-h-full overflow-y-auto flex flex-col gap-4"
        onClick={e => e.stopPropagation()}
      >
        <h2 className="text-xl font-bold text-cyan-300">{title ?? `🖼 ${play ? 'Pozadí scény' : 'Pozadí stránky'}`}</h2>
        <p className="text-sm text-[var(--text)] opacity-80">
          {description ?? (play
            ? 'Obrázek na pozadí této scény – ze souboru, z URL, nebo z knihovny obrázků kampaně. Roztáhne se přes celou plochu; bez obrázku se použije pozadí hry.'
            : 'Pozadí je buď opakující se textura v původní velikosti, nebo velký obrázek roztažený na šířku či výšku stránky (poměr stran se vždy zachová, přesah se ořízne). Pod obrázkem – a bez obrázku – se zobrazí barva podkladu.')}
        </p>

        <div className="flex flex-col sm:flex-row gap-5">
          {/* Náhled v poměru stránky */}
          <div className="sm:w-80 flex-shrink-0 flex flex-col gap-2">
            <div className="text-sm">Náhled</div>
            <div
              className={`w-full rounded-lg border border-white/15 overflow-hidden ${play ? 'aspect-video bg-[#222] bg-cover bg-center' : 'aspect-[3/4]'} ${previewUrl ? 'cursor-zoom-in hover:border-cyan-400/60' : ''}`}
              title={previewUrl ? 'Klikni pro zobrazení celého obrázku' : undefined}
              onClick={() => { if (previewUrl) setZoomed(true) }}
              style={play ? (previewUrl ? { backgroundImage: `url('${previewUrl}')` } : undefined) : proseBackgroundStyle({ image: previewUrl ? 'x' : null, mode, color }, previewUrl)}
            >
              <div className="h-full flex items-end justify-center p-3">
                <span className="text-xs px-2 py-1 rounded bg-black/60 text-white/80">{imageLabel}</span>
              </div>
            </div>
          </div>

          <div className="flex-1 flex flex-col gap-4">
            {/* Obrázek */}
            <div className="flex flex-col gap-2">
              <div className="text-sm">Obrázek</div>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => fileRef.current?.click()} className={button}>📁 Ze souboru</button>
                <button type="button" onClick={() => setLibraryOpen(true)} className={button}>🗂 Z knihovny</button>
                <button type="button" onClick={() => void pasteFromClipboard()} title="Vložit obrázek ze schránky (funguje i Ctrl+V kdekoli v tomto dialogu)" className={button}>📋 Ze schránky</button>
                {image && <button type="button" onClick={() => setImage(null)} className={`${button} hover:border-red-400/60 hover:bg-red-500/20`}>✕ Bez obrázku</button>}
              </div>
              <div className="flex gap-2">
                <input
                  type="url"
                  value={url}
                  onChange={e => setUrl(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); applyUrl() } }}
                  placeholder="…nebo URL obrázku"
                  className={`${inputClass} flex-1`}
                />
                <button type="button" disabled={!url.trim()} onClick={applyUrl} className={button}>Použít</button>
              </div>
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={e => {
                  const file = e.target.files?.[0]
                  e.target.value = ''
                  if (file) { setImage(file); setError(null) }
                }}
              />
            </div>

            {/* Režim */}
            {!play && (
            <div className="flex flex-col gap-2">
              <div className="text-sm">Způsob vykreslení</div>
              <div className="grid grid-cols-2 gap-1.5">
                {PROSE_BACKGROUND_MODES.map(m => (
                  <label
                    key={m.value}
                    title={m.hint}
                    className={`flex items-start gap-2 px-2.5 py-1.5 rounded-md border cursor-pointer text-sm ${
                      mode === m.value ? 'border-cyan-400 bg-cyan-700/30' : 'border-white/15 hover:border-white/30'
                    }`}
                  >
                    <input type="radio" name="prose-bg-mode" value={m.value} checked={mode === m.value} onChange={() => setMode(m.value)} className="mt-1" />
                    <span className="flex flex-col">
                      <span>{m.label}</span>
                      <span className="text-xs opacity-60 leading-tight">{m.hint}</span>
                    </span>
                  </label>
                ))}
              </div>
            </div>
            )}

            {/* Barva podkladu */}
            {!play && (
            <div className="flex flex-col gap-2">
              <div className="text-sm">Barva podkladu</div>
              <ColorField
                value={color}
                onChange={setColor}
                swatches={[
                  [PROSE_BACKGROUND_DARK_COLOR, 'Tmavý podklad (výchozí)'],
                  [PROSE_BACKGROUND_LIGHT_COLOR, 'Světlý podklad (papír)'],
                  ['#000000', 'Černá'],
                  ['#ffffff', 'Bílá'],
                ]}
              />
            </div>
            )}
          </div>
        </div>

        {error && <div className="text-sm text-red-300">{error}</div>}

        <div className="flex gap-2 justify-end">
          <button type="button" disabled={saving} onClick={onClose} className={button}>Zrušit</button>
          <button type="button" disabled={saving} onClick={() => void handleSave()} className={`${button} border-cyan-400 bg-cyan-700/50 text-cyan-50 font-semibold`}>
            {saving ? 'Ukládám…' : saveLabel}
          </button>
        </div>
      </div>

      {libraryOpen && (
        <ProseImageLibraryModal
          game={game}
          title="Vyber obrázek pozadí"
          onSelect={path => { setImage(path); setLibraryOpen(false); setError(null) }}
          onChanged={onLibraryChanged}
          onClose={() => setLibraryOpen(false)}
        />
      )}

      {/* Celý obrázek po kliknutí na náhled; klik nebo Esc zavře */}
      {zoomed && previewUrl && (
        <div
          className="fixed inset-0 z-[60] bg-black/95 flex items-center justify-center p-4 cursor-zoom-out"
          onClick={e => { e.stopPropagation(); setZoomed(false) }}
        >
          <img src={previewUrl} alt="Obrázek pozadí" className="max-w-full max-h-full object-contain" draggable={false} />
        </div>
      )}
    </div>
  )
}
