import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { AiProviderIdSchema, AiSettingsUpdateSchema, type AiModelInfo, type AiRequestsResponse, type AiSettings } from '@solo-rpg/shared'
import type { AiRequestLog } from '../storage/AiRequestLog.js'

const RequestsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(500).optional(),
  before: z.coerce.number().int().positive().optional(),
})
import type { Config } from '../config.js'
import { listProviderModels } from '../ai/models.js'
import { AI_PROVIDER_DEFS } from '../ai/registry.js'
import type { AiSettingsStore } from '../ai/settings.js'

/** Nastavení AI providerů (společné pro všechny hry): seznam providerů, aktivní provider, model každého z nich; historie AI požadavků */
export async function registerAiRoutes(app: FastifyInstance, config: Config, settings: AiSettingsStore, requestLog: AiRequestLog): Promise<void> {
  app.get('/api/ai/requests', async (request): Promise<AiRequestsResponse> => {
    const { limit, before } = RequestsQuerySchema.parse(request.query)
    return requestLog.list({ limit, before })
  })

  app.get('/api/ai/settings', async (): Promise<AiSettings> => settings.get())

  app.put('/api/ai/settings', async (request): Promise<AiSettings> => {
    const saved = await settings.update(AiSettingsUpdateSchema.parse(request.body))
    request.log.info(`[AI] nastavení providerů: aktivní=${saved.activeProvider} ${saved.providers.map(p => `${p.id}=${p.model}`).join(' ')}`)
    return saved
  })

  app.get('/api/ai/providers/:id/models', async (request): Promise<AiModelInfo[]> => {
    const id = AiProviderIdSchema.parse((request.params as { id: string }).id)
    return listProviderModels(AI_PROVIDER_DEFS[id], config.ai.providers[id].apiKey)
  })
}
