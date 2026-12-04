import { createContext } from 'react'
import type { SoundKind } from '@solo-rpg/shared'
import { formatTime } from './audioPlayer'

/** Hra pro překlad odkazů zvuků na URL v NodeView (vykresluje se uvnitř stromu editoru, takže context projde) */
export const ProseAudioContext = createContext<{ game: string }>({ game: '' })

export const SOUND_KIND_LABELS: Record<SoundKind, { icon: string; label: string }> = {
  narration: { icon: '🎙', label: 'Namluvený příběh' },
  ambient: { icon: '🌧', label: 'Ambientní zvuk' },
}

/** Název souboru bez přípony (výchozí popisek ikonky v textu) */
export function soundTitle(name: string): string {
  return name.replace(/\.[^.]+$/, '')
}

/** Popisek úseku nahrávky (`1:20–2:05`, `od 1:20`, `do 2:05`); celá nahrávka = prázdný */
export function rangeLabel(start: number | null, end: number | null): string {
  if (start !== null && end !== null) return `${formatTime(start)}–${formatTime(end)}`
  if (start !== null) return `od ${formatTime(start)}`
  if (end !== null) return `do ${formatTime(end)}`
  return ''
}
