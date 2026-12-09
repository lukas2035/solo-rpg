import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import {
  GraphChangesQuerySchema,
  GraphEntityCreateInputSchema,
  GraphEntityUpdateInputSchema,
  GraphLinkInputSchema,
  type GraphChange,
  type GraphOrigin,
  type GraphSnapshot,
  type GraphWriteResult,
} from '@solo-rpg/shared'
import type { StorageProvider } from '../vault/StorageProvider.js'

/** Routy grafu entit (docs/TASK_GRAPH_2_CORE.md §7.2) – všechno, co jde přes ně, je úprava hráče */
const PLAYER: GraphOrigin = { by: 'player' }

const GameParams = z.object({ game: z.string().min(1) })
const EntityParams = GameParams.extend({ entity: z.string().min(1) })
const LinkParams = GameParams.extend({ a: z.string().min(1), b: z.string().min(1) })
const ChangeParams = GameParams.extend({ change: z.coerce.number().int() })
const RunParams = GameParams.extend({ run: z.string().min(1) })

const ChangesQuery = z.object({
  entityId: z.string().min(1).optional(),
  sceneId: z.string().min(1).optional(),
  runId: z.string().min(1).optional(),
  beforeId: z.coerce.number().int().optional(),
  limit: z.coerce.number().int().optional(),
  /** `1` = odkrýt texty tajemství v historii */
  reveal: z.string().optional(),
})

export function registerGraphRoutes(app: FastifyInstance, storage: () => StorageProvider): void {
  app.get('/api/games/:game/graph', async (request): Promise<GraphSnapshot> => {
    const { game } = GameParams.parse(request.params)
    return storage().getGraph(game)
  })

  // ---------- entity ----------

  app.post('/api/games/:game/graph/entities', async (request, reply) => {
    const { game } = GameParams.parse(request.params)
    const input = GraphEntityCreateInputSchema.parse(request.body)
    const result: GraphWriteResult = await storage().createGraphEntity(game, input, PLAYER)
    return reply.code(201).send(result)
  })

  app.patch('/api/games/:game/graph/entities/:entity', async (request): Promise<GraphWriteResult> => {
    const { game, entity } = EntityParams.parse(request.params)
    return storage().updateGraphEntity(game, entity, GraphEntityUpdateInputSchema.parse(request.body), PLAYER)
  })

  app.delete('/api/games/:game/graph/entities/:entity', async (request): Promise<GraphWriteResult> => {
    const { game, entity } = EntityParams.parse(request.params)
    return storage().deleteGraphEntity(game, entity, PLAYER)
  })

  /** Odkrytí tajemství – jediná cesta, kterou text tajemství jde ke klientovi */
  app.get('/api/games/:game/graph/entities/:entity/secret', async (request): Promise<{ secret: string }> => {
    const { game, entity } = EntityParams.parse(request.params)
    const secrets = await storage().getGraphSecrets(game, [entity])
    return { secret: secrets[entity] ?? '' }
  })

  /** Sloučení: entita z cesty zůstane, `removeId` zanikne */
  app.post('/api/games/:game/graph/entities/:entity/merge', async (request): Promise<GraphWriteResult> => {
    const { game, entity } = EntityParams.parse(request.params)
    const { removeId } = z.object({ removeId: z.string().min(1) }).parse(request.body)
    return storage().mergeGraphEntities(game, entity, removeId, PLAYER)
  })

  // ---------- vazby (jedna mezi dvojicí bez ohledu na směr) ----------

  app.put('/api/games/:game/graph/links/:a/:b', async (request): Promise<GraphWriteResult> => {
    const { game, a, b } = LinkParams.parse(request.params)
    return storage().setGraphLink(game, a, b, GraphLinkInputSchema.parse(request.body), PLAYER)
  })

  app.delete('/api/games/:game/graph/links/:a/:b', async (request): Promise<GraphWriteResult> => {
    const { game, a, b } = LinkParams.parse(request.params)
    return storage().removeGraphLink(game, a, b, PLAYER)
  })

  // ---------- scény ----------

  /** Hromadné přiřazení dějové linky scénám (`storylineId: null` = bez linky) */
  app.put('/api/games/:game/graph/scenes/storyline', async (request): Promise<GraphWriteResult> => {
    const { game } = GameParams.parse(request.params)
    const { sceneIds, storylineId } = z.object({ sceneIds: z.array(z.string().min(1)).min(1), storylineId: z.string().min(1).nullable() }).parse(request.body)
    return storage().setScenesStoryline(game, sceneIds, storylineId, PLAYER)
  })

  // ---------- historie ----------

  app.get('/api/games/:game/graph/changes', async (request): Promise<GraphChange[]> => {
    const { game } = GameParams.parse(request.params)
    const { reveal, ...query } = ChangesQuery.parse(request.query)
    return storage().listGraphChanges(game, GraphChangesQuerySchema.parse(query), { revealSecrets: reveal === '1' })
  })

  app.post('/api/games/:game/graph/changes/:change/revert', async (request): Promise<GraphWriteResult> => {
    const { game, change } = ChangeParams.parse(request.params)
    return storage().revertGraphChange(game, change, PLAYER)
  })

  /** „Obnovit tuto verzi“ – pole dostane hodnotu před (`before`) nebo po (`after`) dané změně */
  app.post('/api/games/:game/graph/changes/:change/restore', async (request): Promise<GraphWriteResult> => {
    const { game, change } = ChangeParams.parse(request.params)
    const { side } = z.object({ side: z.enum(['before', 'after']) }).parse(request.body)
    return storage().restoreGraphChange(game, change, side, PLAYER)
  })

  app.post('/api/games/:game/graph/runs/:run/revert', async (request): Promise<GraphWriteResult> => {
    const { game, run } = RunParams.parse(request.params)
    return storage().revertGraphRun(game, run, PLAYER)
  })
}
