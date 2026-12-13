import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { CurrencySettingsSchema, DEFAULT_CURRENCY_SETTINGS, type CurrencySettings } from '@solo-rpg/shared'
import type { AppSettingsStore } from '../storage/AppSettingsStore.js'
import { ExchangeRateError, fetchCnbUsdCzk } from '../system/exchangeRates.js'

const CURRENCY_KEY = 'currency'
const CurrencyUpdateSchema = z.object({ showCzk: z.boolean() })

/** Nastavení celé aplikace (ne kampaně): zobrazení cen AI v Kč a kurz USD → CZK z ČNB */
export async function registerSettingsRoutes(app: FastifyInstance, settings: AppSettingsStore): Promise<void> {
  const load = () => settings.get(CURRENCY_KEY, CurrencySettingsSchema, DEFAULT_CURRENCY_SETTINGS)

  app.get('/api/settings/currency', async (): Promise<CurrencySettings> => load())

  app.put('/api/settings/currency', async (request): Promise<CurrencySettings> => {
    const { showCzk } = CurrencyUpdateSchema.parse(request.body)
    return settings.set(CURRENCY_KEY, CurrencySettingsSchema, { ...(await load()), showCzk })
  })

  // Stáhne aktuální kurz z ČNB a uloží ho i s datem, ke kterému platí
  app.post('/api/settings/currency/refresh', async (_request, reply) => {
    try {
      const usdCzk = await fetchCnbUsdCzk()
      return await settings.set(CURRENCY_KEY, CurrencySettingsSchema, { ...(await load()), usdCzk })
    } catch (error) {
      if (error instanceof ExchangeRateError) return reply.code(502).send({ error: error.message })
      throw error
    }
  })
}
