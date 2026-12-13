import { useEffect, useSyncExternalStore } from 'react'
import type { CurrencySettings } from '@solo-rpg/shared'
import * as api from './api'

/*
 * Zobrazení cen AI ($ / Kč) – nastavení celé aplikace sdílené všemi okny, která ceny ukazují
 * (historie požadavků, stopa běhu generování): změna v jednom se hned projeví i v ostatních.
 */
let current: CurrencySettings | null = null
let loading = false
const listeners = new Set<() => void>()

const setCurrent = (next: CurrencySettings) => {
  current = next
  listeners.forEach(listener => listener())
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
const getSnapshot = () => current

/** Načte nastavení jednou; nepovede-li se, zůstanou ceny v USD a další otevření okna to zkusí znovu */
function ensureLoaded(): void {
  if (current || loading) return
  loading = true
  api.getCurrencySettings()
    .then(setCurrent)
    .catch(() => { /* ceny zůstanou v USD */ })
    .finally(() => { loading = false })
}

export function useCurrencySettings(): CurrencySettings | null {
  useEffect(ensureLoaded, [])
  return useSyncExternalStore(subscribe, getSnapshot)
}

/** Kurz, kterým se ceny přepočítávají; null = zobrazovat v USD */
export const czkRateOf = (settings: CurrencySettings | null): number | null =>
  settings?.showCzk && settings.usdCzk ? settings.usdCzk.rate : null

export async function setShowCzk(showCzk: boolean): Promise<void> {
  // Bez kurzu nejde Kč ukázat – při zapnutí ho napoprvé stáhnout
  if (showCzk && !current?.usdCzk) setCurrent(await api.refreshUsdCzkRate())
  setCurrent(await api.saveCurrencySettings({ showCzk }))
}

export async function refreshUsdCzkRate(): Promise<void> {
  setCurrent(await api.refreshUsdCzkRate())
}

/**
 * Cena v USD, případně přepočtená na Kč. Ceny jednoho požadavku bývají zlomky centu – proto víc desetinných míst
 * u malých částek.
 */
export function formatCost(usd: number, czkRate: number | null): string {
  if (czkRate === null) return `$${usd.toFixed(usd >= 1 ? 2 : usd >= 0.01 ? 3 : 5)}`
  const czk = usd * czkRate
  const digits = czk >= 10 ? 2 : czk >= 0.1 ? 3 : 4
  return `${czk.toLocaleString('cs-CZ', { minimumFractionDigits: digits, maximumFractionDigits: digits })} Kč`
}

/** Datum YYYY-MM-DD česky (11. 12. 2026) */
export function formatRateDate(date: string): string {
  const [year, month, day] = date.split('-').map(Number)
  return `${day}. ${month}. ${year}`
}
