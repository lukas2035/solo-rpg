import { useSyncExternalStore } from 'react'
import type { SoundKind } from '@solo-rpg/shared'

/**
 * Stav přehrávače zvuků z prózy (plovoucí okno). Drží se mimo React strom editoru, aby přehrávání přežilo
 * přepnutí scény i výměnu editoru; samotné <audio> prvky vlastní okno přehrávače (AudioPlayerWindow).
 *
 * Namluvený příběh hraje vždy jen jeden (nový vystřídá předchozí), ambientních zvuků může hrát víc naráz.
 */
export interface AudioTrack {
  /** Namluvený příběh má vždy id `narration`; ambient = odkaz + úsek (jiný úsek téhož souboru je další stopa) */
  id: string
  url: string
  title: string
  kind: SoundKind
  /** Úsek nahrávky v sekundách; null = od začátku / do konce */
  start: number | null
  end: number | null
  loop: boolean
  /** 0–1 */
  volume: number
  /** Zvyšuje se při každém spuštění z textu – přehrávač skočí na začátek úseku a spustí */
  nonce: number
}

export interface PlaySoundRequest {
  url: string
  title: string
  kind: SoundKind
  start: number | null
  end: number | null
}

let tracks: AudioTrack[] = []
let nonce = 0
const listeners = new Set<() => void>()

function set(next: AudioTrack[]): void {
  tracks = next
  listeners.forEach(listener => listener())
}

/** Spustí zvuk z ikonky v textu (namluvený příběh nahradí ten předchozí, ambient přidá / spustí znovu) */
export function playSound(req: PlaySoundRequest): void {
  const file = req.url.replace(/\?.*$/, '')
  const id = req.kind === 'narration' ? 'narration' : `ambient|${file}|${req.start ?? ''}|${req.end ?? ''}`
  const existing = tracks.find(t => t.id === id)
  const same = !!existing && existing.url.replace(/\?.*$/, '') === file && existing.start === req.start && existing.end === req.end
  const track: AudioTrack = {
    id,
    ...req,
    // Namluvený příběh výchozí bez opakování, ambient s opakováním; nastavení hlasitosti se drží
    loop: same ? existing.loop : req.kind === 'ambient',
    volume: existing?.volume ?? 1,
    nonce: ++nonce,
  }
  // Namluvený příběh vždy nahoře, ambienty pod ním v pořadí spuštění
  set(existing ? tracks.map(t => (t.id === id ? track : t)) : req.kind === 'narration' ? [track, ...tracks] : [...tracks, track])
}

export function updateTrack(id: string, patch: Partial<Pick<AudioTrack, 'loop' | 'volume'>>): void {
  set(tracks.map(t => (t.id === id ? { ...t, ...patch } : t)))
}

export function removeTrack(id: string): void {
  set(tracks.filter(t => t.id !== id))
}

/** Zavře přehrávač (zastaví všechny zvuky) */
export function closePlayer(): void {
  set([])
}

export function useAudioTracks(): AudioTrack[] {
  return useSyncExternalStore(
    listener => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => tracks,
  )
}

/** Sekundy → `m:ss` (případně `h:mm:ss`) */
export function formatTime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = String(s % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

/**
 * Čas zadaný autorem → sekundy: `90`, `1:30`, `1:02:03`, desetinná čárka i tečka (`12,5`).
 * Prázdný text = null (od začátku / do konce); neplatný = undefined.
 */
export function parseTime(text: string): number | null | undefined {
  const value = text.trim().replace(',', '.')
  if (!value) return null
  const parts = value.split(':')
  if (parts.length > 3 || parts.some(p => !/^\d+(\.\d+)?$/.test(p))) return undefined
  const seconds = parts.reduce((acc, p) => acc * 60 + Number(p), 0)
  return Number.isFinite(seconds) ? seconds : undefined
}

/** Čas pro pole úseku: celé sekundy jako `m:ss`, zlomky se zachovají (`1:02.5`) */
export function formatTimeInput(seconds: number | null): string {
  if (seconds === null) return ''
  const whole = Math.floor(seconds)
  const fraction = Math.round((seconds - whole) * 10) / 10
  return fraction > 0 ? `${formatTime(whole)}${String(fraction).slice(1)}` : formatTime(whole)
}
