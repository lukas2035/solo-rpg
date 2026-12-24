import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { AcceptRequestSchema, ChooseRequestSchema, NeutralRequestSchema, RevertRequestSchema, StartRequestSchema, TurnRequestSchema, type ChooseResponse, type NeutralView, type SceneView } from '../shared/index.js'
import type { NeutralSummaries } from './neutral.js'
import type { GamebookService } from './service.js'

const SceneParams = z.object({ game: z.string().min(1), scene: z.string().min(1) })

/** Routy modulu; prefix `/api/games/:game/modules/gamebook` doplní host */
export function registerRoutes(app: FastifyInstance, service: GamebookService, neutral: NeutralSummaries): void {
  app.get('/scenes/:scene', async (request): Promise<SceneView> => {
    const { game, scene } = SceneParams.parse(request.params)
    return service.view(game, scene)
  })

  /** Uloží zadání a 🔞 do scény a vygeneruje úvod */
  app.post('/scenes/:scene/start', async (request): Promise<SceneView> => {
    const { game, scene } = SceneParams.parse(request.params)
    return service.start(game, scene, StartRequestSchema.parse(request.body ?? {}))
  })

  /** Vyhodnotí volbu (hodí) – text k ní vygeneruje až `/turn` */
  app.post('/scenes/:scene/choose', async (request): Promise<ChooseResponse> => {
    const { game, scene } = SceneParams.parse(request.params)
    return service.choose(game, scene, ChooseRequestSchema.parse(request.body ?? {}))
  })

  app.delete('/scenes/:scene/pending', async (request): Promise<SceneView> => {
    const { game, scene } = SceneParams.parse(request.params)
    return service.cancelPending(game, scene)
  })

  /** Vygeneruje pokračování; do prózy ho vloží klient a ohlásí přes `/accept` */
  app.post('/scenes/:scene/turn', async (request): Promise<SceneView> => {
    const { game, scene } = SceneParams.parse(request.params)
    return service.turn(game, scene, TurnRequestSchema.parse(request.body ?? {}))
  })

  app.post('/scenes/:scene/accept', async (request): Promise<SceneView> => {
    const { game, scene } = SceneParams.parse(request.params)
    return service.accept(game, scene, AcceptRequestSchema.parse(request.body ?? {}))
  })

  app.delete('/scenes/:scene/draft', async (request): Promise<SceneView> => {
    const { game, scene } = SceneParams.parse(request.params)
    return service.discardDraft(game, scene)
  })

  /** Jen varianty k hotovému textu scény */
  app.post('/scenes/:scene/choices', async (request): Promise<SceneView> => {
    const { game, scene } = SceneParams.parse(request.params)
    return service.choices(game, scene)
  })

  /** Odebere poslední tah; text z prózy odřízne klient */
  app.post('/scenes/:scene/revert', async (request): Promise<SceneView> => {
    const { game, scene } = SceneParams.parse(request.params)
    return service.revert(game, scene, RevertRequestSchema.parse(request.body ?? {}))
  })

  /** Neutrální shrnutí scény 🔞 pro formulář scény (v libovolném režimu scény) */
  app.get('/scenes/:scene/neutral', async (request): Promise<NeutralView> => {
    const { game, scene } = SceneParams.parse(request.params)
    return neutral.view(game, scene)
  })

  app.put('/scenes/:scene/neutral', async (request): Promise<NeutralView> => {
    const { game, scene } = SceneParams.parse(request.params)
    return neutral.save(game, scene, NeutralRequestSchema.parse(request.body ?? {}).text)
  })
}
