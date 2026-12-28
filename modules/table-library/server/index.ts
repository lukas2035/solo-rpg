import { NotFoundError, ValidationError, defineServerModule, type ModuleServerContext } from '@solo-rpg/module-sdk/server'
import { z } from 'zod'
import { manifest } from '../manifest.js'
import { BRIEF_MAX_LENGTH, BriefTextSchema, appendBrief, removeBrief } from '../shared/index.js'

const SceneParams = z.object({ game: z.string().min(1), scene: z.string().min(1) })

/** Změní zadání scény (`SceneMeta.aiPrompt`) – čtou ho generátory všech zapnutých modulů */
async function changeBrief(ctx: ModuleServerContext, game: string, sceneId: string, change: (brief: string) => string): Promise<void> {
  const scene = (await ctx.storage.getGame(game))?.scenes.find(s => s.id === sceneId)
  if (!scene) throw new NotFoundError(`Scéna „${sceneId}“ neexistuje.`)
  await ctx.storage.updateScene(game, scene.id, { title: scene.title, aiPrompt: change(scene.aiPrompt) })
}

export default defineServerModule({
  manifest,
  routes(app, ctx) {
    app.post('/scenes/:scene/brief', async (request, reply) => {
      const { game, scene } = SceneParams.parse(request.params)
      const { text } = BriefTextSchema.parse(request.body ?? {})
      await changeBrief(ctx, game, scene, brief => {
        const next = appendBrief(brief, text)
        if (next.length > BRIEF_MAX_LENGTH) throw new ValidationError(`Zadání scény by mělo ${next.length} znaků, vejde se jich ${BRIEF_MAX_LENGTH}. Zkrať ho v ✏️ úpravě scény.`)
        return next
      })
      return reply.code(204).send()
    })

    app.post('/scenes/:scene/brief/undo', async (request, reply) => {
      const { game, scene } = SceneParams.parse(request.params)
      const { text } = BriefTextSchema.parse(request.body ?? {})
      await changeBrief(ctx, game, scene, brief => {
        const next = removeBrief(brief, text)
        if (next === null) throw new ValidationError('Připsaný text už v zadání scény není, nebo ho někdo změnil. Uprav ho v ✏️ úpravě scény.')
        return next
      })
      return reply.code(204).send()
    })
  },
})
