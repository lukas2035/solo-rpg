import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { InterpretRequestSchema, RollRequestSchema, TableRequestSchema, type InterpretResponse, type RollResponse, type TableResponse } from '../shared/index.js'
import type { TableService } from './service.js'

const SceneParams = z.object({ game: z.string().min(1), scene: z.string().min(1) })

/** Routy modulu; prefix `/api/games/:game/modules/random-table` doplní host */
export function registerRoutes(app: FastifyInstance, service: TableService): void {
  /** Vyrobí tabulku; u skryté tabulky řádky nevrací */
  app.post('/scenes/:scene/table', async (request): Promise<TableResponse> => {
    const { game, scene } = SceneParams.parse(request.params)
    return service.table(game, scene, TableRequestSchema.parse(request.body ?? {}))
  })

  /** Hod na tabulku (číslo od hráče, nebo vylosované serverem); skrytý hod jde do skryté paměti */
  app.post('/scenes/:scene/roll', async (request): Promise<RollResponse> => {
    const { game, scene } = SceneParams.parse(request.params)
    return service.roll(game, scene, RollRequestSchema.parse(request.body ?? {}))
  })

  /** Výklad hodu – vyprávění, co postavy vnímají */
  app.post('/scenes/:scene/interpret', async (request): Promise<InterpretResponse> => {
    const { game, scene } = SceneParams.parse(request.params)
    return service.interpret(game, scene, InterpretRequestSchema.parse(request.body ?? {}))
  })
}
