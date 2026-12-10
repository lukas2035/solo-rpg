import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { AcceptProposalSchema, type CloseResult, type ScenePendingProposals, type UpdateResult, type UpdateStatus } from '../shared/index.js'
import type { GraphUpdateService } from './service.js'

const GameParams = z.object({ game: z.string().min(1) })
const SceneParams = GameParams.extend({ scene: z.string().min(1) })
const ProposalParams = SceneParams.extend({ proposal: z.string().min(1) })
const StorylineParams = GameParams.extend({ storyline: z.string().min(1) })

/** Routy modulu; prefix `/api/games/:game/modules/graph-update` doplní host */
export function registerRoutes(app: FastifyInstance, service: GraphUpdateService): void {
  /** Fronta, nezpracované scény a poslední chyba */
  app.get('/status', async (request): Promise<UpdateStatus> => {
    const { game } = GameParams.parse(request.params)
    return service.status(game)
  })

  /** Zařadit scénu ke zpracování (tlačítko u scény) */
  app.post('/scenes/:scene/update', async (request): Promise<UpdateStatus> => {
    const { game, scene } = SceneParams.parse(request.params)
    return service.requestUpdate(game, scene)
  })

  /** Zařadit všechny nezpracované scény v pořadí děje */
  app.post('/catch-up', async (request): Promise<UpdateStatus> => {
    const { game } = GameParams.parse(request.params)
    return service.catchUp(game)
  })

  /** Výsledek posledního běhu scény: provedené, přeskočené a zahozené změny, návrhy */
  app.get('/scenes/:scene/result', async (request): Promise<UpdateResult> => {
    const { game, scene } = SceneParams.parse(request.params)
    return service.result(game, scene)
  })

  /** Čekající návrhy nových entit ze všech scén */
  app.get('/proposals', async (request): Promise<ScenePendingProposals[]> => {
    const { game } = GameParams.parse(request.params)
    return service.pendingProposals(game)
  })

  app.post('/scenes/:scene/proposals/:proposal/accept', async (request): Promise<UpdateResult> => {
    const { game, scene, proposal } = ProposalParams.parse(request.params)
    return service.acceptProposal(game, scene, proposal, AcceptProposalSchema.parse(request.body ?? {}))
  })

  app.post('/scenes/:scene/proposals/:proposal/reject', async (request): Promise<UpdateResult> => {
    const { game, scene, proposal } = ProposalParams.parse(request.params)
    return service.rejectProposal(game, scene, proposal)
  })

  /** Shrnout a uzavřít dějovou linku */
  app.post('/storylines/:storyline/close', async (request): Promise<CloseResult> => {
    const { game, storyline } = StorylineParams.parse(request.params)
    return service.closeStoryline(game, storyline)
  })
}
