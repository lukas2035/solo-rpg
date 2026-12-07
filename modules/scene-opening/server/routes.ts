import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { AcceptRequestSchema, GenerateRequestSchema, ImagePromptRequestSchema, type AcceptResponse, type GenerateResponse, type ImagePromptResponse } from '../shared/index.js'
import type { OpeningService } from './service.js'

const SceneParams = z.object({ game: z.string().min(1), scene: z.string().min(1) })

/** Routy modulu; prefix `/api/games/:game/modules/scene-opening` doplní host */
export function registerRoutes(app: FastifyInstance, service: OpeningService): void {
  /** Uloží zadání do scény a napíše úvod; vrací jen viditelný text */
  app.post('/scenes/:scene/generate', async (request): Promise<GenerateResponse> => {
    const { game, scene } = SceneParams.parse(request.params)
    return service.generate(game, scene, GenerateRequestSchema.parse(request.body ?? {}))
  })

  /** Prompt obrázku pro Midjourney z hotového textu úvodu */
  app.post('/scenes/:scene/image-prompt', async (request): Promise<ImagePromptResponse> => {
    const { game, scene } = SceneParams.parse(request.params)
    return service.imagePrompt(game, scene, ImagePromptRequestSchema.parse(request.body ?? {}))
  })

  /** Hráč úvod vložil do scény – tajné pozadí jde do skryté paměti */
  app.post('/scenes/:scene/accept', async (request): Promise<AcceptResponse> => {
    const { game, scene } = SceneParams.parse(request.params)
    const { runId } = AcceptRequestSchema.parse(request.body ?? {})
    return service.accept(game, scene, runId)
  })
}
