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

/**
 * Přehrávání scény: nahrávky od zvolené repliky postupně až do konce scény. Repliky bez nahrávky přeskočí, na repliku,
 * která se teprve namlouvá, počká. Běží nezávisle na tom, jestli je panel přehrávání vidět.
 */
export interface ListenState {
  /** Replika, která hraje, je pozastavená nebo se čeká na její namluvení; null = přehrávání stojí */
  entry: string | null
  /** Čeká se, až se `entry` namluví (nebo dohraje jednotlivě puštěná nahrávka) */
  waiting: boolean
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
  /** Repliky, které se právě namlouvají (automatické namlouvání jich posílá víc naráz) */
  narrating: ReadonlySet<string>
  narrate(entryId: string): Promise<void>
  /** Replika, jejíž nahrávka právě hraje */
  playing: string | null
  /** Přehraje jen tuto nahrávku (přehrávání scény se zastaví); hraje‑li už, zastaví ji */
  toggle(entryId: string): void
  setShowBadges(show: boolean): Promise<void>
  /** Automatické namlouvání nových replik od AI / od hráče a jejich přehrání hned po namluvení */
  setAutoOption(option: 'autoAi' | 'autoPlayer' | 'autoPlay', on: boolean): Promise<void>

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

  /** Přehrávání scény (běží i se zavřeným panelem) */
  listen: ListenState
  /** Panel přehrávání je vidět – jen tehdy klik na repliku spouští přehrávání místo editace */
  listenOpen: boolean
  /** Namluvené repliky scény v pořadí scény */
  playable: readonly string[]
  /** Ukáže panel přehrávání */
  openListen(): void
  /** Skryje panel přehrávání; přehrávání běží dál */
  closeListen(): void
  /** Přehraje repliku a po ní další namluvené až do konce scény (pravé tlačítko na ▶️, klik v panelu) */
  playFrom(entryId: string): void
  togglePause(): void
  /** Zastaví přehrávání scény */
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
