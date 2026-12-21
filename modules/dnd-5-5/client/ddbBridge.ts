import { useSyncExternalStore } from 'react'

/**
 * Most do sheetů D&D Beyond: taby otevřené odsud běží s userscriptem `userscripts/dndbeyond-bridge.user.js`,
 * který posílá stav postavy a na pokyn upraví HP. Komunikace jde přes `postMessage` mezi tímto oknem a taby.
 */

const DDB_ORIGIN = 'https://www.dndbeyond.com'
/** Sheet, který se tak dlouho neohlásil, bereme jako zavřený (userscript se hlásí po 5 s, tab na pozadí i řidčeji) */
const STALE_MS = 90_000

export interface DdbAttack {
  name: string
  /** „+10“ nebo „DC 14 DEX“; prázdné = bez hodu */
  toHit: string
  damage: string
  range: string
  notes: string
}

export interface DdbSpell {
  name: string
  /** 0 = cantrip */
  level: number
  /** Zkratka D&D Beyond: „1A“, „1BA“, „1R“, „1m“… */
  activation: string
  range: string
  /** „+6“ nebo „DC 14 WIS“; prázdné = bez hodu */
  hit: string
  damage: string
  notes: string
}

export interface DdbSlots {
  level: number
  total: number
  used: number
}

export interface DdbState {
  name?: string
  ac: number | null
  hp: { current: number | null; max: number | null; temp: number } | null
  // null / chybí = sheet je ještě nepřečetl (starší verze userscriptu, nebo záložka ještě nebyla otevřená)
  attacks?: DdbAttack[] | null
  spells?: DdbSpell[] | null
  slots?: DdbSlots[] | null
  casting?: { modifier: string; attack: string; dc: number } | null
}

export interface DdbSheet {
  state: DdbState
  lastSeen: number
}

/** ID postavy v D&D Beyond z odkazu na sheet; null = odkaz nevede na D&D Beyond */
export const ddbCharacterId = (link: string | null | undefined): string | null =>
  link?.match(/^https:\/\/www\.dndbeyond\.com\/characters\/(\d+)/)?.[1] ?? null

const tabs = new Map<string, Window>()
let sheets: Record<string, DdbSheet> = {}
const listeners = new Set<() => void>()
const pendingRequests = new Map<string, { resolve(): void; reject(error: Error): void; timer: number }>()
let listening = false

const emit = () => listeners.forEach(l => l())

function onMessage(event: MessageEvent) {
  if (event.origin !== DDB_ORIGIN) return
  const data = event.data as { source?: string; characterId?: string; type?: string; state?: DdbState; requestId?: string; ok?: boolean; error?: string }
  if (!data || data.source !== 'solo-rpg-ddb' || !data.characterId) return
  // Odkaz na tab z ohlášení – po obnovení aplikace se tak most znovu spojí s už otevřenými taby
  if (event.source) tabs.set(data.characterId, event.source as Window)
  if (data.type === 'state' && data.state) {
    sheets = { ...sheets, [data.characterId]: { state: data.state, lastSeen: Date.now() } }
    emit()
  } else if (data.type === 'result' && data.requestId) {
    const request = pendingRequests.get(data.requestId)
    if (!request) return
    pendingRequests.delete(data.requestId)
    window.clearTimeout(request.timer)
    if (data.ok) request.resolve()
    else request.reject(new Error(data.error || 'D&D Beyond změnu odmítl'))
  }
}

function ensureListening() {
  if (listening) return
  listening = true
  window.addEventListener('message', onMessage)
}

const subscribe = (listener: () => void) => {
  ensureListening()
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const useDdbSheets = () => useSyncExternalStore(subscribe, () => sheets)

export const isConnected = (sheet: DdbSheet | undefined, now: number) => !!sheet && now - sheet.lastSeen < STALE_MS

/**
 * Otevře sheety v tabech (volat z kliknutí). Pojmenovaný cíl znovu použije tab, který už otevřený je.
 * Vrací počet tabů, které prohlížeč zablokoval.
 */
export function openSheets(links: string[]): number {
  ensureListening()
  let blocked = 0
  for (const link of links) {
    const id = ddbCharacterId(link)
    if (!id) continue
    const tab = window.open(link, `solo-rpg-ddb-${id}`)
    if (tab) tabs.set(id, tab)
    else blocked++
  }
  return blocked
}

/** Požádá sheet, ať znovu projde záložky Spells a Actions (útoky, kouzla a sloty); false = sheet není otevřený */
export function rescan(characterId: string): boolean {
  const tab = tabs.get(characterId)
  if (!tab || tab.closed) return false
  tab.postMessage({ source: 'solo-rpg', type: 'scan' }, DDB_ORIGIN)
  return true
}

/** Pokyn sheetu, na který userscript odpoví výsledkem; `noAnswer` = hláška, když neodpoví */
function request(characterId: string, message: Record<string, unknown>, noAnswer: string): Promise<void> {
  const tab = tabs.get(characterId)
  if (!tab || tab.closed) return Promise.reject(new Error('Sheet postavy není otevřený – otevři ho tlačítkem v panelu'))
  const requestId = crypto.randomUUID()
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      pendingRequests.delete(requestId)
      reject(new Error(noAnswer))
    }, 20_000)
    pendingRequests.set(requestId, { resolve, reject, timer })
    tab.postMessage({ source: 'solo-rpg', ...message, requestId }, DDB_ORIGIN)
  })
}

export const adjustHp = (characterId: string, mode: 'damage' | 'heal', amount: number) =>
  request(characterId, { type: 'hp', mode, amount }, 'Sheet neodpověděl – je nainstalovaný userscript a tab je otevřený?')

/** Utratí (`use`) nebo vrátí jeden slot kouzel dané úrovně */
export const changeSlot = (characterId: string, level: number, use: boolean) =>
  request(characterId, { type: 'slot', level, use }, 'Sheet neodpověděl – je v Tampermonkey userscript verze 1.2 a tab je otevřený?')
