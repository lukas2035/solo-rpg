import { createContext } from 'react'
import type { SoundKind } from '@solo-rpg/shared'
import { formatTime } from './audioPlayer'

/** Hra pro překlad odkazů zvuků na URL v NodeView (vykresluje se uvnitř stromu editoru, takže context projde) */
export const ProseAudioContext = createContext<{ game: string }>({ game: '' })

export const SOUND_KIND_LABELS: Record<SoundKind, { icon: string; label: string }> = {
  narration: { icon: '🎙', label: 'Namluvený příběh' },
  ambient: { icon: '🌧', label: 'Ambientní zvuk' },
  music: { icon: '🎵', label: 'Hudba' },
}

/** Barvy podle druhu: `chip` = ikonka v textu, `card` = stopa v přehrávači, `accent` = posuvníky stopy */
export const SOUND_KIND_STYLES: Record<SoundKind, { chip: string; card: string; accent: string }> = {
  narration: { chip: 'bg-cyan-950/80 border-cyan-400/60 hover:bg-cyan-800/80', card: 'border-cyan-400/40 bg-cyan-950/40', accent: 'accent-cyan-400' },
  ambient: { chip: 'bg-emerald-950/80 border-emerald-400/60 hover:bg-emerald-800/80', card: 'border-emerald-400/40 bg-emerald-950/40', accent: 'accent-emerald-400' },
  music: { chip: 'bg-violet-950/80 border-violet-400/60 hover:bg-violet-800/80', card: 'border-violet-400/40 bg-violet-950/40', accent: 'accent-violet-400' },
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
