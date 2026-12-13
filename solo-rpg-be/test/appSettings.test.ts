import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { CurrencySettingsSchema, DEFAULT_CURRENCY_SETTINGS } from '@solo-rpg/shared'
import { loadConfig } from '../src/config.js'
import { AppSettingsStore } from '../src/storage/AppSettingsStore.js'
import { openDatabase, type Database } from '../src/storage/db.js'
import { appSettings } from '../src/storage/schema.js'
import { ExchangeRateError, parseCnbRate } from '../src/system/exchangeRates.js'

describe('parseCnbRate', () => {
  const LISTEK = '11.12.2026 #238\nzemě|měna|množství|kód|kurz\nAustrálie|dolar|1|AUD|14,793\nJaponsko|jen|100|JPY|14,512\nUSA|dolar|1|USD|22,647\n'

  it('čte kurz a datum lístku, dělí množstvím', () => {
    expect(parseCnbRate(LISTEK, 'USD')).toEqual({ rate: 22.647, date: '2026-12-11' })
    expect(parseCnbRate(LISTEK.replace('11.12.2026', '2.3.2027'), 'JPY')).toEqual({ rate: 0.14512, date: '2027-03-02' })
  })

  it('chybějící měna nebo poškozený lístek = ExchangeRateError', () => {
    expect(() => parseCnbRate(LISTEK, 'XYZ')).toThrow(ExchangeRateError)
    expect(() => parseCnbRate('<html>chyba</html>', 'USD')).toThrow(ExchangeRateError)
    expect(() => parseCnbRate(LISTEK.replace('22,647', 'n/a'), 'USD')).toThrow(ExchangeRateError)
  })
})

describe('AppSettingsStore', () => {
  const TENANT = `test-${Date.now()}`
  let database: Database
  let store: AppSettingsStore

  beforeAll(async () => {
    database = await openDatabase(loadConfig().databaseUrl)
    store = new AppSettingsStore(database.db, TENANT)
  })
  afterAll(async () => {
    await database.db.delete(appSettings).where(eq(appSettings.tenantId, TENANT))
    await database.close()
  })

  it('bez záznamu vrací výchozí hodnotu, uloží a přepíše nastavení', async () => {
    expect(await store.get('currency', CurrencySettingsSchema, DEFAULT_CURRENCY_SETTINGS)).toEqual(DEFAULT_CURRENCY_SETTINGS)
    await store.set('currency', CurrencySettingsSchema, { showCzk: false, usdCzk: { rate: 22.647, date: '2026-12-11' } })
    await store.set('currency', CurrencySettingsSchema, { showCzk: true, usdCzk: { rate: 22.5, date: '2026-12-14' } })
    expect(await store.get('currency', CurrencySettingsSchema, DEFAULT_CURRENCY_SETTINGS)).toEqual({ showCzk: true, usdCzk: { rate: 22.5, date: '2026-12-14' } })
  })

  it('neplatná uložená data = výchozí hodnota; neplatný zápis se odmítne', async () => {
    await database.db.update(appSettings).set({ data: { showCzk: 'ano' } }).where(eq(appSettings.tenantId, TENANT))
    expect(await store.get('currency', CurrencySettingsSchema, DEFAULT_CURRENCY_SETTINGS)).toEqual(DEFAULT_CURRENCY_SETTINGS)
    await expect(store.set('currency', CurrencySettingsSchema, { showCzk: true, usdCzk: { rate: -1, date: 'dnes' } })).rejects.toThrow()
  })
})
