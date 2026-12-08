import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import {
  AiCharactersRequestSchema,
  RegenerateRequestSchema,
  TurnRequestSchema,
  WrittenRequestSchema,
  type AiCharactersResponse,
  type RegenerateResponse,
  type TurnResponse,
  type TurnState,
} from '../shared/index.js'
import type { TurnService } from './service.js'

const SceneParams = z.object({ game: z.string().min(1), scene: z.string().min(1) })

/** Routy modulu; prefix `/api/games/:game/modules/narrator-turn` doplní host */
export function registerRoutes(app: FastifyInstance, service: TurnService): void {
  /** Stav scény: repliky napsané tahem */
  app.get('/scenes/:scene', async (request): Promise<TurnState> => {
    const { game, scene } = SceneParams.parse(request.params)
    return service.state(game, scene)
  })

  /** Vygeneruje tah (volitelně s jednorázovým pokynem); do scény ho vloží klient */
  app.post('/scenes/:scene/turn', async (request): Promise<TurnResponse> => {
    const { game, scene } = SceneParams.parse(request.params)
    return service.turn(game, scene, TurnRequestSchema.parse(request.body ?? {}))
  })

  /** Klient vložil repliky tahu do scény – id replik, které půjde přegenerovat */
  app.post('/scenes/:scene/written', async (request): Promise<TurnState> => {
    const { game, scene } = SceneParams.parse(request.params)
    return service.written(game, scene, WrittenRequestSchema.parse(request.body ?? {}))
  })

  /** Napíše znovu jednu repliku tahu podle pokynu hráče; do scény ji dá klient */
  app.post('/scenes/:scene/regenerate', async (request): Promise<RegenerateResponse> => {
    const { game, scene } = SceneParams.parse(request.params)
    return service.regenerate(game, scene, RegenerateRequestSchema.parse(request.body ?? {}))
  })

  /** Označí postavy scény jako hrané AI (z upozornění „scéna nemá postavu hranou AI“) */
  app.post('/scenes/:scene/ai-characters', async (request): Promise<AiCharactersResponse> => {
    const { game, scene } = SceneParams.parse(request.params)
    return service.addAiCharacters(game, scene, AiCharactersRequestSchema.parse(request.body ?? {}).characters)
  })
}
