import { defineServerModule } from '@solo-rpg/module-sdk/server'
import { manifest } from '../manifest.js'
import { registerRoutes } from './routes.js'
import { GraphUpdateService } from './service.js'

/** Služba vzniká v `setup` – sdílí ji routy i hook po shrnutí scény */
let service: GraphUpdateService | null = null

export default defineServerModule({
  manifest,
  setup(ctx) {
    service = new GraphUpdateService(ctx)
  },
  routes(app) {
    if (!service) throw new Error('graph-update: setup neproběhl')
    registerRoutes(app, service)
  },
  lifecycle: {
    async onSceneSummarized(game, sceneId) {
      await service?.onSummarized(game, sceneId)
    },
  },
})

/** Služba modulu – jen pro testy (čekání na dokončení fronty) */
export const graphUpdateService = () => service
