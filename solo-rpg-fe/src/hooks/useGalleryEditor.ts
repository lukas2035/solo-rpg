import { useCallback, useEffect, useRef, useState } from 'react'
import { SCENE_GALLERY_MAX, type ImageRef } from '@solo-rpg/shared'
import { assetUrl, useAssetVersion } from '../utils/api'
import { imageFilesFrom, imageUrlFromTransfer } from '../utils/imageTransfer'

/** Galerie fotopříběhu a její změny – společné pro interaktivní pohled (`SceneGallery`) i sloupec u textu (`SceneGalleryColumn`) */
export interface SceneGallerySource {
  game: string
  /** Obrázky fotopříběhu v pořadí prohlížení */
  gallery: readonly string[]
  /** Obrázek galerie, na kterém prohlížení stojí; null = prázdná galerie */
  current: string | null
  /** V interaktivním pohledu je právě obrázek z textu, na který autor klikl – šipky se vrátí ke galerii */
  textImageShown: boolean
  onShow: (ref: string) => void
  /** Změní galerii (dostane její nejnovější stav) a uloží ji */
  onChange: (change: (gallery: readonly string[]) => string[]) => void
  /** Nahraje obrázek do knihovny kampaně a vrátí odkaz na něj */
  onUpload: (image: File | string) => Promise<ImageRef>
  onLibraryChanged: () => void | Promise<void>
}

/** Přesune `item` před / za `target`; ostatní pořadí zůstane */
function moveItem(list: readonly string[], item: string, target: string, after: boolean): string[] {
  if (item === target) return [...list]
  const rest = list.filter(ref => ref !== item)
  const index = rest.indexOf(target)
  if (index < 0 || rest.length === list.length) return [...list]
  rest.splice(index + (after ? 1 : 0), 0, item)
  return rest
}

/**
 * Prohlížení a úpravy galerie: přepínání, přidávání (soubory, schránka, obrázek z webu), řazení tažením a odebírání.
 * `axis` = směr, kterým jdou náhledy za sebou; prvek s `listProps` smí mít za přímé potomky jen náhledy.
 */
export function useGalleryEditor({ game, gallery, current, textImageShown, onShow, onChange, onUpload }: SceneGallerySource, axis: 'x' | 'y') {
  const version = useAssetVersion()
  const [upload, setUpload] = useState<{ done: number; total: number } | null>(null)
  const [error, setError] = useState<string | null>(null)
  /** Nad plochou se drží soubor / obrázek z webu */
  const [fileOver, setFileOver] = useState(false)
  /** Přetahovaný náhled a místo, kam by se zařadil (ref = hned při prvním `dragover`, stav = vykreslení) */
  const draggedRef = useRef<string | null>(null)
  const [dragged, setDragged] = useState<string | null>(null)
  const [dropAt, setDropAt] = useState<{ ref: string; after: boolean } | null>(null)

  const index = current === null ? -1 : gallery.indexOf(current)

  const step = useCallback((delta: number) => {
    if (gallery.length === 0) return
    // Z obrázku v textu se první šipkou vrátí ke galerii tam, kde prohlížení skončilo
    const next = textImageShown ? Math.max(0, index) : (Math.max(0, index) + delta + gallery.length) % gallery.length
    onShow(gallery[next])
  }, [gallery, index, textImageShown, onShow])

  // Sousední obrázky načíst předem, ať přepnutí neproblikne
  useEffect(() => {
    if (index < 0 || gallery.length < 2) return
    for (const delta of [1, -1]) {
      const url = assetUrl(game, gallery[(index + delta + gallery.length) % gallery.length], version)
      if (url) new Image().src = url
    }
  }, [game, gallery, index, version])

  const append = (refs: readonly string[]) => {
    if (refs.length === 0) return
    onChange(list => [...new Set([...list, ...refs])])
    onShow(refs[0])
  }

  const add = async (images: readonly (File | string)[]) => {
    if (images.length === 0 || upload) return
    const room = SCENE_GALLERY_MAX - gallery.length
    const accepted = images.slice(0, Math.max(0, room))
    const problems: string[] = accepted.length < images.length ? [`Galerie pojme nejvýš ${SCENE_GALLERY_MAX} obrázků.`] : []
    setError(null)
    setUpload({ done: 0, total: accepted.length })
    const added: string[] = []
    for (const image of accepted) {
      try {
        const ref = await onUpload(image)
        if (ref) added.push(ref)
      } catch (err) {
        problems.push(`${image instanceof File ? image.name : 'Obrázek'}: ${err instanceof Error ? err.message : 'nahrání selhalo'}`)
      }
      setUpload(prev => (prev ? { ...prev, done: prev.done + 1 } : prev))
    }
    setUpload(null)
    if (problems.length) setError(problems.join(' · '))
    append(added)
  }

  const remove = (ref: string) => {
    const at = gallery.indexOf(ref)
    // Odebraný zobrazený obrázek nahradí následující (u posledního předchozí)
    const neighbor = gallery[at + 1] ?? gallery[at - 1]
    if (ref === current && neighbor && !textImageShown) onShow(neighbor)
    onChange(list => list.filter(r => r !== ref))
  }

  const endDrag = () => {
    draggedRef.current = null
    setDragged(null)
    setDropAt(null)
  }

  /** Tažení náhledu nad seznamem (i v mezerách): zařadí se před první náhled, jehož střed je za myší, jinak na konec */
  const reorder = (e: React.DragEvent<HTMLElement>) => {
    const item = draggedRef.current
    if (item === null) return
    e.preventDefault()
    e.stopPropagation()
    const before = [...e.currentTarget.children].findIndex(thumb => {
      const rect = thumb.getBoundingClientRect()
      return axis === 'x' ? e.clientX < rect.left + rect.width / 2 : e.clientY < rect.top + rect.height / 2
    })
    const target = before >= 0 ? gallery[before] : gallery[gallery.length - 1]
    const after = before < 0
    if (e.type === 'drop') {
      // Bez uložené pozice se ukazuje první obrázek – přesun nesmí zobrazený obrázek vyměnit
      if (current && !textImageShown) onShow(current)
      onChange(list => moveItem(list, item, target, after))
      endDrag()
    } else if (dropAt?.ref !== target || dropAt.after !== after) setDropAt({ ref: target, after })
  }

  return {
    index,
    step,
    upload,
    error,
    setError,
    fileOver,
    /** Právě se přetahuje náhled */
    dragging: dragged !== null,
    add,
    append,
    /** Plocha, která přijímá obrázky puštěním a vložením ze schránky */
    areaProps: {
      onPaste: (e: React.ClipboardEvent) => {
        const files = imageFilesFrom(e.clipboardData.files)
        if (files.length === 0) return
        e.preventDefault()
        void add(files)
      },
      onDragOver: (e: React.DragEvent) => {
        if (draggedRef.current !== null) return
        e.preventDefault()
        setFileOver(true)
      },
      onDragLeave: (e: React.DragEvent) => {
        if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) setFileOver(false)
      },
      onDrop: (e: React.DragEvent) => {
        if (draggedRef.current !== null) return
        e.preventDefault()
        setFileOver(false)
        const files = imageFilesFrom(e.dataTransfer.files)
        const url = files.length === 0 ? imageUrlFromTransfer(e.dataTransfer) : null
        if (files.length === 0 && !url) { setError('Tohle není obrázek.'); return }
        void add(files.length ? files : [url!])
      },
    },
    /** Seznam náhledů (řazení tažením) */
    listProps: { onDragOver: reorder, onDrop: reorder },
    /** Vlastnosti jednoho náhledu (`GalleryThumb`) */
    thumbProps: (ref: string) => ({
      axis,
      url: assetUrl(game, ref, version),
      number: gallery.indexOf(ref) + 1,
      dragged: dragged === ref,
      dropMark: dropAt?.ref === ref && dragged !== ref ? (dropAt.after ? 'after' as const : 'before' as const) : null,
      onRemove: () => remove(ref),
      onDragStart: (e: React.DragEvent) => {
        e.dataTransfer.effectAllowed = 'move'
        e.dataTransfer.setData('application/x-scene-gallery', ref)
        draggedRef.current = ref
        setDragged(ref)
      },
      onDragEnd: endDrag,
    }),
  }
}
