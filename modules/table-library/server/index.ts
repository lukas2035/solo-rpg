import { NotFoundError, ValidationError, defineServerModule, type ModuleServerContext } from '@solo-rpg/module-sdk/server'
import { z } from 'zod'
import { manifest } from '../manifest.js'
import { AppendBriefSchema, BRIEF_MAX_LENGTH, appendBrief } from '../shared/index.js'

const SceneParams = z.object({ game: z.string().min(1), scene: z.string().min(1) })

/** Připíše text na konec zadání scény – odtud ho dostanou generátory ✨ */
async function append(ctx: ModuleServerContext, game: string, sceneId: string, text: string): Promise<void> {
  const scene = (await ctx.storage.getGame(game))?.scenes.find(s => s.id === sceneId)
  if (!scene) throw new NotFoundError(`Scéna „${sceneId}“ neexistuje.`)
  const aiPrompt = appendBrief(scene.aiPrompt, text)
  if (aiPrompt.length > BRIEF_MAX_LENGTH) throw new ValidationError(`Zadání scény by mělo ${aiPrompt.length} znaků, vejde se jich ${BRIEF_MAX_LENGTH}. Zkrať ho ve formuláři scény.`)
  await ctx.storage.updateScene(game, scene.id, { title: scene.title, aiPrompt })
}

export default defineServerModule({
  manifest,
  routes(app, ctx) {
    app.post('/scenes/:scene/brief', async (request, reply) => {
      const { game, scene } = SceneParams.parse(request.params)
      await append(ctx, game, scene, AppendBriefSchema.parse(request.body ?? {}).text)
      return reply.code(204).send()
    })
  },
})
