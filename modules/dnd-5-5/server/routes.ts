import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { ModuleServerContext } from '@solo-rpg/module-sdk/server'
import type { MonstersResponse, XpChangeResult, XpGrantRequest } from '../shared/index.js'
import { MonsterLibrary } from './monsters.js'
import { XpService } from './xp.js'

const GameParams = z.object({ game: z.string().min(1) })
const LogParams = GameParams.extend({ logId: z.string().min(1) })

/** Routy modulu; prefix `/api/games/:game/modules/dnd-5-5` doplní host */
export function registerRoutes(app: FastifyInstance, ctx: ModuleServerContext): void {
  const xp = new XpService(ctx)
  const monsters = new MonsterLibrary(ctx.dataDir)

  app.get('/monsters', async (): Promise<MonstersResponse> => monsters.load())
  app.post('/monsters/reload', async (): Promise<MonstersResponse> => monsters.load(true))

  app.post('/xp/grant', async (request): Promise<XpChangeResult> => {
    const { game } = GameParams.parse(request.params)
    return xp.grant(game, (request.body ?? {}) as XpGrantRequest)
  })

  app.post('/xp/revert/:logId', async (request): Promise<XpChangeResult> => {
    const { game, logId } = LogParams.parse(request.params)
    return xp.revert(game, logId)
  })
}
