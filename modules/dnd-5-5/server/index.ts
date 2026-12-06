import { defineServerModule, type ModuleServerContext } from '@solo-rpg/module-sdk/server'
import { manifest } from '../manifest.js'
import { onLevelingChanged } from './leveling.js'
import { registerRoutes } from './routes.js'

let context: ModuleServerContext | null = null

export default defineServerModule({
  manifest,
  setup(ctx) {
    context = ctx
  },
  routes(app, ctx) {
    registerRoutes(app, ctx)
  },
  lifecycle: {
    async onSettingsChanged(game, previous, next) {
      if (!context) throw new Error('Modul D&D 5.5 nebyl inicializován (setup).')
      const changed = await onLevelingChanged(context, game, previous, next)
      if (changed > 0) context.log.info(`[dnd-5-5] ${game}: XP zvednuty na minimum úrovně u ${changed} postav`)
    },
  },
})
