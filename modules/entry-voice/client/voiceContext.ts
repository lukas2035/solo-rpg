import { createContext, useContext } from 'react'
import type { VoiceRecording, VoiceSettings } from '../shared/index.js'

export interface VoiceContextValue {
  /** Aktuální hraná scéna (null = žádná / próza) */
  sceneId: string | null
  settings: VoiceSettings
  /** Nahrávka repliky aktuální scény; null = nenamluvená */
  recording(entryId: string): VoiceRecording | null
  /** Text repliky se od namluvení změnil */
  isStale(entryId: string): boolean
  /** Replika, která se právě namlouvá */
  narrating: string | null
  narrate(entryId: string): Promise<void>
  /** Replika, jejíž nahrávka právě hraje */
  playing: string | null
  /** Přehraje nahrávku; hraje‑li už, zastaví ji */
  toggle(entryId: string, url: string): void
  setShowBadges(show: boolean): Promise<void>
}

export const VoiceContext = createContext<VoiceContextValue | null>(null)

export function useVoice(): VoiceContextValue {
  const value = useContext(VoiceContext)
  if (!value) throw new Error('useVoice je dostupné jen uvnitř VoiceProvider.')
  return value
}
