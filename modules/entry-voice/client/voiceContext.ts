import { createContext, useContext } from 'react'
import type { VoiceRecording, VoiceSettings } from '../shared/index.js'

/** Hromadné namlouvání: otevřený panel ve scéně, výběr replik a průběh */
export interface BulkState {
  sceneId: string
  /** Vybrané repliky (id) */
  selected: ReadonlySet<string>
  /** Další klik na repliku vybere ji a všechny nenamluvené pod ní */
  fromMode: boolean
  /** Běžící namlouvání: hotovo / celkem; null = neběží */
  progress: { done: number; total: number } | null
}

/** Přehrávání scény: nahrávky od vybrané repliky postupně až do konce scény */
export interface ListenState {
  sceneId: string
  /** Replika, která právě hraje (nebo je pozastavená); null = nic nehraje */
  entry: string | null
  paused: boolean
  /** Po poslední nahrávce scény pokračovat od první */
  loop: boolean
}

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
  /** Přehraje nahrávku; hraje‑li už, zastaví ji. V režimu přehrávání scény pokračuje od ní dál. */
  toggle(entryId: string): void
  setShowBadges(show: boolean): Promise<void>

  /** Hromadné namlouvání v aktuální scéně; null = panel zavřený */
  bulk: BulkState | null
  /** Repliky scény, které jde hromadně namluvit (nenamluvené nebo se změněným textem), v pořadí scény */
  eligible: readonly string[]
  /** Počet znaků k namluvení u vybraných replik (podle nich se u hlasové AI platí) */
  selectedChars: number
  openBulk(): void
  closeBulk(): void
  selectAll(): void
  clearSelection(): void
  setFromMode(on: boolean): void
  runBulk(): Promise<void>
  /** Zastaví hromadné namlouvání po dokončení aktuální repliky */
  stopBulk(): void

  /** Přehrávání scény; null = panel zavřený */
  listen: ListenState | null
  /** Namluvené repliky scény v pořadí scény */
  playable: readonly string[]
  openListen(): void
  closeListen(): void
  /** Přehraje repliku a po ní další namluvené až do konce scény */
  playFrom(entryId: string): void
  togglePause(): void
  /** Zastaví přehrávání (panel zůstane otevřený) */
  stopListen(): void
  /** Přeskočí na další (+1) / předchozí (−1) namluvenou repliku */
  skip(step: 1 | -1): void
  setLoop(loop: boolean): void
}

export const VoiceContext = createContext<VoiceContextValue | null>(null)

export function useVoice(): VoiceContextValue {
  const value = useContext(VoiceContext)
  if (!value) throw new Error('useVoice je dostupné jen uvnitř VoiceProvider.')
  return value
}
