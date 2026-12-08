import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { AcceptRequestSchema, RejectRequestSchema, TurnRequestSchema, type TurnState } from '../shared/index.js'
import type { TurnService } from './service.js'

const SceneParams = z.object({ game: z.string().min(1), scene: z.string().min(1) })

/** Routy modulu; prefix `/api/games/:game/modules/narrator-turn` doplní host */
export function registerRoutes(app: FastifyInstance, service: TurnService): void {
  /** Stav scény: rozpracovaný návrh a důvody odmítnutí */
  app.get('/scenes/:scene', async (request): Promise<TurnState> => {
    const { game, scene } = SceneParams.parse(request.params)
    return service.state(game, scene)
  })

  /** Vygeneruje tah (volitelně s jednorázovým pokynem) a uloží ho jako návrh */
  app.post('/scenes/:scene/turn', async (request): Promise<TurnState> => {
    const { game, scene } = SceneParams.parse(request.params)
    return service.turn(game, scene, TurnRequestSchema.parse(request.body ?? {}))
  })

  /** Návrh přijat (repliky vložil klient do scény) */
  app.post('/scenes/:scene/accept', async (request): Promise<TurnState> => {
    const { game, scene } = SceneParams.parse(request.params)
    return service.accept(game, scene, AcceptRequestSchema.parse(request.body ?? {}).runId)
  })

  /** Návrh odmítnut, volitelně s důvodem pro další běh */
  app.post('/scenes/:scene/reject', async (request): Promise<TurnState> => {
    const { game, scene } = SceneParams.parse(request.params)
    return service.reject(game, scene, RejectRequestSchema.parse(request.body ?? {}))
  })

  /** Zapomene důvody odmítnutí */
  app.delete('/scenes/:scene/reasons', async (request): Promise<TurnState> => {
    const { game, scene } = SceneParams.parse(request.params)
    return service.clearReasons(game, scene)
  })
}
