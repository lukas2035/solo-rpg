import { ModuleStateUpdateSchema, type GameModulesState } from '@solo-rpg/module-sdk'
import type { ModuleDataInfo } from '@solo-rpg/shared'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { ConflictError } from '../vault/StorageProvider.js'
import { registerGenerationRoutes } from './generationRoutes.js'
import type { ModuleHost } from './host.js'

const ModuleParams = z.object({ game: z.string().min(1), moduleId: z.string().min(1) })
const DataParams = ModuleParams.extend({ key: z.string().min(1) })
const ItemParams = DataParams.extend({ itemId: z.string().min(1) })
const EntityQuery = z.object({ entity: z.string().min(1).optional() })

/** Části adresy pod prefixem modulu, které patří hostu – modul si na ně routy registrovat nesmí */
const RESERVED = /^\/?$|^\/data(\/|$)/

/**
 * Routy hostu modulů (docs/ARCHITECTURE_MODULES.md §4.2, §4.3, §5.3) a vlastní routy modulů s prefixem
 * `/api/games/:game/modules/<id>`. Chyby převádí error handler rodičovské instance.
 */
export async function registerModuleRoutes(app: FastifyInstance, host: ModuleHost): Promise<void> {
  registerGenerationRoutes(app, host.generation, host)

  app.put('/api/games/:game/modules/:moduleId', async (request): Promise<GameModulesState> => {
    const { game, moduleId } = ModuleParams.parse(request.params)
    return host.update(game, moduleId, ModuleStateUpdateSchema.parse(request.body ?? {}))
  })

  app.get('/api/games/:game/modules/:moduleId/data', async (request): Promise<ModuleDataInfo> => {
    const { game, moduleId } = ModuleParams.parse(request.params)
    return { hasData: await host.hasData(game, moduleId) }
  })

  app.delete('/api/games/:game/modules/:moduleId/data', async (request, reply) => {
    const { game, moduleId } = ModuleParams.parse(request.params)
    await host.deleteData(game, moduleId)
    return reply.code(204).send()
  })

  // ---------- obecné datové API (§5.3) – jen u zapnutého modulu ----------

  const enabledModule = async (game: string, moduleId: string) => {
    const hosted = host.require(moduleId)
    if (!(await host.isEnabled(game, moduleId))) throw new ConflictError(disabledMessage(hosted.module.manifest.name))
    return hosted
  }
  const writable = (hosted: ReturnType<ModuleHost['require']>, key: string) => {
    const { name, spec } = hosted.data.resolve(key)
    if (!spec.clientWritable) throw new ForbiddenError(`Data „${name}“ modulu „${hosted.module.manifest.name}“ zapisuje jen serverová část modulu.`)
  }
  // `null` jako tělo odpovědi by Fastify poslal prázdné – hodnotu proto serializujeme sami
  const json = (value: unknown) => JSON.stringify(value ?? null)

  app.get('/api/games/:game/modules/:moduleId/data/:key', async (request, reply) => {
    const { game, moduleId, key } = DataParams.parse(request.params)
    const { entity } = EntityQuery.parse(request.query)
    const { data } = await enabledModule(game, moduleId)
    return reply.type('application/json').send(json(await data.get(game, key, entity)))
  })

  app.get('/api/games/:game/modules/:moduleId/data/:key/by-entity', async request => {
    const { game, moduleId, key } = DataParams.parse(request.params)
    const { data } = await enabledModule(game, moduleId)
    return data.byEntity(game, key)
  })

  app.get('/api/games/:game/modules/:moduleId/data/:key/items', async request => {
    const { game, moduleId, key } = DataParams.parse(request.params)
    const { entity } = EntityQuery.parse(request.query)
    const { data } = await enabledModule(game, moduleId)
    return data.list(game, key, entity)
  })

  app.get('/api/games/:game/modules/:moduleId/data/:key/items/:itemId', async (request, reply) => {
    const { game, moduleId, key, itemId } = ItemParams.parse(request.params)
    const { entity } = EntityQuery.parse(request.query)
    const { data } = await enabledModule(game, moduleId)
    return reply.type('application/json').send(json(await data.get(game, `${key}/${itemId}`, entity)))
  })

  const put = async (params: { game: string; moduleId: string; key: string }, entity: string | undefined, body: unknown) => {
    const hosted = await enabledModule(params.game, params.moduleId)
    writable(hosted, params.key)
    return json(await hosted.data.put(params.game, params.key, body, entity))
  }
  const remove = async (params: { game: string; moduleId: string; key: string }, entity: string | undefined) => {
    const hosted = await enabledModule(params.game, params.moduleId)
    writable(hosted, params.key)
    await hosted.data.delete(params.game, params.key, entity)
  }

  app.put('/api/games/:game/modules/:moduleId/data/:key', async (request, reply) => {
    const params = DataParams.parse(request.params)
    const { entity } = EntityQuery.parse(request.query)
    return reply.type('application/json').send(await put(params, entity, request.body))
  })

  app.put('/api/games/:game/modules/:moduleId/data/:key/items/:itemId', async (request, reply) => {
    const { itemId, ...params } = ItemParams.parse(request.params)
    const { entity } = EntityQuery.parse(request.query)
    return reply.type('application/json').send(await put({ ...params, key: `${params.key}/${itemId}` }, entity, request.body))
  })

  app.delete('/api/games/:game/modules/:moduleId/data/:key', async (request, reply) => {
    const params = DataParams.parse(request.params)
    const { entity } = EntityQuery.parse(request.query)
    await remove(params, entity)
    return reply.code(204).send()
  })

  app.delete('/api/games/:game/modules/:moduleId/data/:key/items/:itemId', async (request, reply) => {
    const { itemId, ...params } = ItemParams.parse(request.params)
    const { entity } = EntityQuery.parse(request.query)
    await remove({ ...params, key: `${params.key}/${itemId}` }, entity)
    return reply.code(204).send()
  })

  // ---------- vlastní routy modulů ----------

  for (const { module, ctx } of host.modules) {
    if (!module.routes) continue
    const { manifest } = module
    const prefix = `/api/games/:game/modules/${manifest.id}`
    await app.register(
      async instance => {
        instance.addHook('onRoute', route => {
          const relative = route.url.startsWith(prefix) ? route.url.slice(prefix.length) : route.url
          if (RESERVED.test(relative)) throw new Error(`Modul „${manifest.id}“ nesmí registrovat routu „${route.url}“ – kořen a /data patří hostu.`)
        })
        instance.addHook('preHandler', async request => {
          const game = (request.params as { game?: unknown }).game
          if (typeof game !== 'string' || !(await host.isEnabled(game, manifest.id))) throw new ConflictError(disabledMessage(manifest.name))
        })
        module.routes!(instance, ctx)
      },
      { prefix },
    )
  }
}

function disabledMessage(name: string): string {
  return `Modul „${name}“ není v této kampani zapnutý.`
}

/** 403 – error handler ho převede podle `statusCode` */
class ForbiddenError extends Error {
  readonly statusCode = 403
}
