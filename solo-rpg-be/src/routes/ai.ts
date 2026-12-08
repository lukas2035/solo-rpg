import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { AI_PROVIDER_KINDS, AiProviderIdSchema, SpeechTestRequestSchema, type AiModelInfo, type AiProviderInfo, type AiRequestsResponse, type AiVoiceInfo } from '@solo-rpg/shared'
import type { Config } from '../config.js'
import { listElevenLabsVoices } from '../ai/elevenLabs.js'
import { listProviderModels } from '../ai/models.js'
import { AI_PROVIDER_DEFS, AI_PROVIDER_IDS } from '../ai/registry.js'
import { synthesizeSpeech } from '../ai/speech.js'
import { AiError, type AiProvider } from '../ai/types.js'
import type { AiRequestLog } from '../storage/AiRequestLog.js'

const RequestsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(500).optional(),
  before: z.coerce.number().int().positive().optional(),
})

/**
 * AI společné pro všechny kampaně: seznam providerů daných natvrdo (informativní – klíče jsou v `.env`), katalogy
 * jejich modelů (u hlasových AI i hlasů), vyzkoušení hlasové AI a historie AI požadavků. Které AI kampaň používá,
 * je v `GET/PUT /api/games/:game/ai` (routes/games.ts).
 */
export async function registerAiRoutes(app: FastifyInstance, config: Config, requestLog: AiRequestLog): Promise<void> {
  /** Klíč hlasového providera; jinak 400 (textový provider) nebo 503 (chybí klíč) */
  const speechApiKey = (id: AiProvider): string => {
    const def = AI_PROVIDER_DEFS[id]
    if (AI_PROVIDER_KINDS[id] !== 'speech') throw new AiError(400, `${def.label} není hlasová AI.`)
    const apiKey = config.ai.providers[id].apiKey
    if (!apiKey) throw new AiError(503, `Hlasová AI ${def.label} nepoběží bez API klíče – doplň ${def.apiKeyEnv} do solo-rpg-be/.env a restartuj server.`)
    return apiKey
  }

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
        kind: AI_PROVIDER_KINDS[id],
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

  app.get('/api/ai/providers/:id/voices', async (request): Promise<AiVoiceInfo[]> => {
    const id = AiProviderIdSchema.parse((request.params as { id: string }).id)
    const apiKey = speechApiKey(id)
    switch (id) {
      case 'elevenlabs':
        return listElevenLabsVoices(apiKey)
      default:
        throw new AiError(500, `Provider ${id} nemá katalog hlasů.`)
    }
  })

  // Namluví krátký text a vrátí zvuk – nic se neukládá, jen záznam do historie AI požadavků
  app.post('/api/ai/speech/test', async (request, reply) => {
    const body = SpeechTestRequestSchema.parse(request.body)
    const result = await synthesizeSpeech(body.provider, {
      apiKey: speechApiKey(body.provider),
      model: body.model,
      voiceId: body.voiceId,
      text: body.text,
      meta: { purpose: 'speech-test', game: body.game },
    })
    return reply.header('content-type', result.contentType).header('cache-control', 'no-store').send(result.audio)
  })
}
