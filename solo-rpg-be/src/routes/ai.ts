import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { AiProviderIdSchema, type AiModelInfo, type AiProviderInfo, type AiRequestsResponse } from '@solo-rpg/shared'
import type { Config } from '../config.js'
import { listProviderModels } from '../ai/models.js'
import { AI_PROVIDER_DEFS, AI_PROVIDER_IDS } from '../ai/registry.js'
import type { AiRequestLog } from '../storage/AiRequestLog.js'

const RequestsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(500).optional(),
  before: z.coerce.number().int().positive().optional(),
})

/**
 * AI společné pro všechny kampaně: seznam providerů daných natvrdo (informativní – klíče jsou v `.env`), katalogy
 * jejich modelů a historie AI požadavků. Které AI kampaň používá, je v `GET/PUT /api/games/:game/ai` (routes/games.ts).
 */
export async function registerAiRoutes(app: FastifyInstance, config: Config, requestLog: AiRequestLog): Promise<void> {
  app.get('/api/ai/requests', async (request): Promise<AiRequestsResponse> => {
    const { limit, before } = RequestsQuerySchema.parse(request.query)
    return requestLog.list({ limit, before })
  })

  app.get('/api/ai/providers', async (): Promise<AiProviderInfo[]> =>
    AI_PROVIDER_IDS.map(id => {
      const def = AI_PROVIDER_DEFS[id]
      const current = config.ai.providers[id]
      return {
        id,
        label: def.label,
        description: def.description,
        baseUrl: def.baseUrl,
        apiKeyEnv: def.apiKeyEnv,
        hasApiKey: current.apiKey !== null,
        defaultModel: current.defaultModel,
        modelsUrl: def.modelsUrl,
      }
    }),
  )

  app.get('/api/ai/providers/:id/models', async (request): Promise<AiModelInfo[]> => {
    const id = AiProviderIdSchema.parse((request.params as { id: string }).id)
    return listProviderModels(AI_PROVIDER_DEFS[id], config.ai.providers[id].apiKey)
  })
}
