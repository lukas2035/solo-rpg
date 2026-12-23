import { useRef } from 'react'
import { imageFilesFrom } from '../utils/imageTransfer'

interface GalleryAddButtonsProps {
  /** Průběh nahrávání; null = nic se nenahrává */
  upload: { done: number; total: number } | null
  onFiles: (files: File[]) => void
  onOpenLibrary: () => void
  buttonClassName: string
}

/** Tlačítka pro přidání obrázků do galerie fotopříběhu: ze souborů a z knihovny kampaně */
export default function GalleryAddButtons({ upload, onFiles, onOpenLibrary, buttonClassName }: GalleryAddButtonsProps) {
  const fileRef = useRef<HTMLInputElement | null>(null)

  return (
    <>
      <button type="button" disabled={!!upload} onClick={() => fileRef.current?.click()} title="Přidat obrázky ze souborů (jde vybrat víc najednou)" className={buttonClassName}>
        {upload ? `Nahrávám ${upload.done} / ${upload.total}…` : '＋ Přidat obrázky'}
      </button>
      <button type="button" disabled={!!upload} onClick={onOpenLibrary} title="Přidat obrázek, který už v kampani je" className={buttonClassName}>
        🗂️ Z knihovny
      </button>
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={e => {
          const files = imageFilesFrom(e.target.files)
          e.target.value = ''
          onFiles(files)
        }}
      />
    </>
  )
}
