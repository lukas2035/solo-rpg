import { useEffect, useState } from 'react'
import ImageDropField from './ImageDropField'

interface NarratorModalProps {
  /** Jméno vypravěče kampaně (mění se v nastavení kampaně) */
  name: string
  /** Aktuální portrét jako URL použitelná v <img> */
  image: string | null
  /** Uloží portrét: null = odstranit, string = nový (data:/http URL); při chybě vyhodí výjimku s hláškou pro uživatele */
  onSubmit: (image: string | null) => Promise<void>
  onClose: () => void
}

/** Dialog s portrétem jediného vypravěče kampaně */
export default function NarratorModal({ name, image, onSubmit, onClose }: NarratorModalProps) {
  const [editImage, setEditImage] = useState<string | null>(image)
  const [imageChanged, setImageChanged] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const handleImageChange = (next: string | null) => {
    setEditImage(next)
    setImageChanged(true)
  }

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault()
    if (saving) return
    if (!imageChanged) {
      onClose()
      return
    }
    setSaving(true)
    setError(null)
    try {
      await onSubmit(editImage)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Uložení portrétu vypravěče selhalo.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4" onClick={onClose}>
      <form
        onSubmit={handleSubmit}
        className="bg-[#111] border-2 border-[var(--accent)]/60 rounded-xl p-6 w-[360px] max-w-full max-h-full overflow-y-auto flex flex-col gap-4"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="text-xl font-bold text-[var(--accent)]">🎭 {name}</h2>
        <p className="text-sm text-[var(--text)] opacity-70">Jméno vypravěče se mění v nastavení kampaně.</p>

        <ImageDropField label="Portrét" value={editImage} onChange={handleImageChange} removeLabel="Odebrat portrét" />

        {error && (
          <div className="px-3 py-2 rounded-lg bg-red-900/70 border border-red-500 text-sm text-red-100">{error}</div>
        )}

        <div className="flex gap-3 justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-[var(--accent)]/40 text-[var(--text)] hover:border-[var(--accent)] transition-colors"
          >
            Zrušit
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 rounded-lg bg-[var(--accent)] text-white font-semibold hover:opacity-80 transition-opacity disabled:opacity-50"
          >
            {saving ? 'Ukládám…' : 'Uložit'}
          </button>
        </div>
      </form>
    </div>
  )
}
