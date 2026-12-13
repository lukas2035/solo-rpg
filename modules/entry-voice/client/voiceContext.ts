import { createContext, useContext } from 'react'
import type { AltVoiceOption, SceneRecording, VoiceSettings } from '../shared/index.js'

/**
 * Co se ve scéně namlouvá: repliky hrané scény, nebo odstavce prózy (textové bloky s id, jen u scény se zapnutým
 * namlouváním prózy). „Replika“ v názvech níže znamená obojí.
 */
export type VoiceMode = 'play' | 'prose'

/** Hromadné namlouvání ve scéně: výběr replik a průběh (běží i se skrytým panelem) */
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
  /** Scéna, ve které jde namlouvat: hraná scéna, nebo próza se zapnutým namlouváním (null = žádná) */
  sceneId: string | null
  /** Co se v aktuální scéně namlouvá (null = žádná scéna) */
  mode: VoiceMode | null
  /** Aktuální scéna v próze (i s vypnutým namlouváním) – kvůli přepínači namlouvání */
  proseSceneId: string | null
  /** Namlouvání odstavců je u aktuální prózy zapnuté */
  proseEnabled: boolean
  /** Zapne / vypne namlouvání odstavců aktuální prózy (vypnutí smaže nahrávky i id odstavců – po potvrzení) */
  setProseEnabled(on: boolean): Promise<void>
  settings: VoiceSettings
  /** Nahrávka repliky aktuální scény (ve variantě hlasu, kterou scéna používá); null = nenamluvená */
  recording(entryId: string): SceneRecording | null
  /** Text repliky se od namluvení změnil */
  isStale(entryId: string): boolean
  /** Počet nahrávek aktuální scény */
  recordingCount: number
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

  /** Hromadné namlouvání v aktuální scéně (výběr, průběh); null = není rozpracované ani neběží */
  bulk: BulkState | null
  /** Panel hromadného namlouvání je vidět – jen tehdy klik na repliku vybírá místo editace */
  bulkOpen: boolean
  /** Repliky scény, které jde hromadně namluvit (nenamluvené nebo se změněným textem), v pořadí scény */
  eligible: readonly string[]
  /** Počet znaků k namluvení u vybraných replik (podle nich se u hlasové AI platí) */
  selectedChars: number
  /** Ukáže panel (běžící namlouvání i rozpracovaný výběr zůstanou) */
  openBulk(): void
  /** Skryje panel; běžící namlouvání pokračuje, jinak se výběr zahodí */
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

  /** Postavy kampaně s alternativním hlasem (nabídka 🎭 Hlasy) */
  altVoices: readonly AltVoiceOption[]
  /** Znovu načte postavy s alternativním hlasem (po uložení dialogu postavy) */
  reloadAltVoices(): void
  /** Postavy (id), které aktuální scéna čte alternativním hlasem */
  castAlt: ReadonlySet<string>
  /** Přepne postavu v aktuální scéně na alternativní / hlavní hlas a načte nahrávky zvolené varianty */
  setCastAlt(characterId: string, alt: boolean): Promise<void>
  /** Panel 🎭 Hlasy je vidět */
  castOpen: boolean
  openCast(): void
  closeCast(): void
}

export const VoiceContext = createContext<VoiceContextValue | null>(null)

export function useVoice(): VoiceContextValue {
  const value = useContext(VoiceContext)
  if (!value) throw new Error('useVoice je dostupné jen uvnitř VoiceProvider.')
  return value
}
