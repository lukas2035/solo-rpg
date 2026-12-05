import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { ModuleServerContext } from '@solo-rpg/module-sdk/server'
import {
  BriefPatchSchema,
  BriefRequestSchema,
  SceneDataPatchSchema,
  type DirectorState,
  type NarrativeBrief,
  type SceneContextSuggestionResponse,
  type SceneSettings,
} from '../shared/index.js'
import { suggestContextScenes } from './context/suggestContextScenes.js'
import type { DirectorService } from './director/directorService.js'

const SceneParams = z.object({ game: z.string().min(1), scene: z.string().min(1) })

/** Routy modulu; prefix `/api/games/:game/modules/experimental-narrator` doplní host */
export function registerRoutes(app: FastifyInstance, ctx: ModuleServerContext, director: DirectorService): void {
  /** Nastavení modulu ve scéně (zapnutí + ručně vybrané kontextové scény) */
  app.get('/scenes/:scene', async (request): Promise<SceneSettings> => {
    const { game, scene } = SceneParams.parse(request.params)
    const { active, contextSceneIds } = await director.sceneData(game, scene)
    return { active, contextSceneIds }
  })

  app.put('/scenes/:scene', async (request): Promise<SceneSettings> => {
    const { game, scene } = SceneParams.parse(request.params)
    const { inherit, ...patch } = SceneDataPatchSchema.parse(request.body ?? {})
    const data = { ...(await director.sceneData(game, scene)), ...patch }
    if (inherit && patch.active === undefined) {
      const scenes = [...(await ctx.storage.listScenes(game))].sort((a, b) => a.order - b.order)
      const index = scenes.findIndex(s => s.id === scene)
      const neighbor = index > 0 ? scenes[index - 1] : scenes[index + 1]
      if (neighbor) data.active = (await director.sceneData(game, neighbor.id)).active
    }
    await director.saveSceneData(game, scene, data)
    return { active: data.active, contextSceneIds: data.contextSceneIds }
  })

  /** Aktuální puls kampaně, rozpracovaný brief a probíhající událost scény */
  app.get('/scenes/:scene/director', async (request): Promise<DirectorState> => {
    const { game, scene } = SceneParams.parse(request.params)
    return director.get(game, scene)
  })

  /** Nový brief (nahradí rozpracovaný); bez `seed` náhodný = „přehodit“; `resolve` uzavře probíhající událost rozuzlením */
  app.post('/scenes/:scene/director/brief', async (request): Promise<NarrativeBrief> => {
    const { game, scene } = SceneParams.parse(request.params)
    const { seed, resolve } = BriefRequestSchema.parse(request.body ?? {})
    return director.create(game, scene, seed, resolve)
  })

  /** Ruční úprava briefu hráčem (typ, obtížnost, výsledek hodu, poznámka…) */
  app.patch('/scenes/:scene/director/brief', async (request): Promise<NarrativeBrief> => {
    const { game, scene } = SceneParams.parse(request.params)
    return director.patch(game, scene, BriefPatchSchema.parse(request.body))
  })

  /** Přeskočit režii – další návrh AI vznikne bez briefu */
  app.delete('/scenes/:scene/director/brief', async (request, reply) => {
    const { game, scene } = SceneParams.parse(request.params)
    await director.clear(game, scene)
    return reply.code(204).send()
  })

  /** Zahodit probíhající událost bez rozuzlení */
  app.delete('/scenes/:scene/director/event', async (request): Promise<DirectorState> => {
    const { game, scene } = SceneParams.parse(request.params)
    return director.abandonEvent(game, scene)
  })

  /** AI výběr předchozích scén relevantních pro tuto scénu – nic neukládá, klient výsledek vloží do formuláře scény */
  app.post('/scenes/:scene/context-scenes', async (request): Promise<SceneContextSuggestionResponse> => {
    const { game, scene } = SceneParams.parse(request.params)
    return suggestContextScenes(ctx, game, scene)
  })
}
