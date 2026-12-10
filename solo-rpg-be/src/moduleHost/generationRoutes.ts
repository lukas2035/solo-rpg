import { ContextPreviewRequestSchema, type ContextPreview, type GenerationRun, type GenerationRunSummary, type SceneMemoryItem } from '@solo-rpg/shared'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { GenerationRepository } from '../storage/GenerationRepository.js'
import type { ModuleHost } from './host.js'
import { NotFoundError } from '../vault/StorageProvider.js'

const GameParams = z.object({ game: z.string().min(1) })
const RunParams = GameParams.extend({ runId: z.string().min(1) })
const RunsQuery = z.object({ scene: z.string().min(1).optional(), limit: z.coerce.number().int().min(1).max(200).default(50) })
const RunQuery = z.object({ reveal: z.enum(['1', 'true']).optional() })
const SceneParams = GameParams.extend({ scene: z.string().min(1) })
const MemoryParams = SceneParams.extend({ id: z.string().min(1) })

/** Položka paměti pro UI: obsah jen u odkryté */
const forPlayer = (item: SceneMemoryItem): SceneMemoryItem => {
  if (item.revealed) return item
  const { markdown: _markdown, data: _data, ...rest } = item
  return rest
}

/** Běh pro UI: u tajného bez odkrytí chybí vstup, výstup i stopa */
const runForPlayer = (run: GenerationRun, reveal: boolean): GenerationRun => {
  if (!run.secret || reveal) return run
  const { input: _input, output: _output, trace: _trace, ...rest } = run
  return rest
}

/**
 * Routy jádra pro AI generování (docs/ARCHITECTURE_AI_GENERATION.md §6.4, §7.3): záznamy běhů generátorů
 * a skrytá paměť scény. Chyby převádí error handler rodičovské instance.
 */
export function registerGenerationRoutes(app: FastifyInstance, repo: GenerationRepository, host: Pick<ModuleHost, 'previewContext'>): void {
  /** Náhled kontextu (§10); tajný kontext jen s `reveal` (hráč potvrdil varování) */
  app.post('/api/games/:game/generation/context-preview', async (request): Promise<ContextPreview> => {
    const { game } = GameParams.parse(request.params)
    const { sceneId, reveal } = ContextPreviewRequestSchema.parse(request.body ?? {})
    const context = await host.previewContext(game, sceneId)
    const secret = context.secret === true
    const hidden = secret && reveal !== true
    return {
      builderId: context.builderId,
      sections: hidden ? [] : context.sections,
      sources: context.sources,
      warnings: context.warnings,
      tokens: context.tokens,
      budgetTokens: context.budgetTokens,
      secret,
      hidden,
    }
  })

  app.get('/api/games/:game/generation/runs', async (request): Promise<GenerationRunSummary[]> => {
    const { game } = GameParams.parse(request.params)
    const { scene, limit } = RunsQuery.parse(request.query)
    return repo.listRuns(await repo.gameId(game), { sceneId: scene, limit })
  })

  app.get('/api/games/:game/generation/runs/:runId', async (request): Promise<GenerationRun> => {
    const { game, runId } = RunParams.parse(request.params)
    const { reveal } = RunQuery.parse(request.query)
    const run = await repo.getRun(await repo.gameId(game), runId)
    if (!run) throw new NotFoundError('Běh generování neexistuje (mohl být smazán – drží se jen posledních běhů kampaně).')
    return runForPlayer(run, reveal !== undefined)
  })

  app.get('/api/games/:game/scenes/:scene/memory', async (request): Promise<SceneMemoryItem[]> => {
    const { game, scene } = SceneParams.parse(request.params)
    return (await repo.listMemory(await repo.gameId(game), scene)).map(forPlayer)
  })

  app.post('/api/games/:game/scenes/:scene/memory/:id/reveal', async (request): Promise<SceneMemoryItem> => {
    const { game, scene, id } = MemoryParams.parse(request.params)
    const item = await repo.revealMemory(await repo.gameId(game), scene, id)
    if (!item) throw new NotFoundError('Položka skryté paměti scény neexistuje.')
    return item
  })

  app.delete('/api/games/:game/scenes/:scene/memory/:id', async (request, reply) => {
    const { game, scene, id } = MemoryParams.parse(request.params)
    if (!(await repo.deleteMemory(await repo.gameId(game), id, { sceneId: scene }))) throw new NotFoundError('Položka skryté paměti scény neexistuje.')
    return reply.code(204).send()
  })
}
