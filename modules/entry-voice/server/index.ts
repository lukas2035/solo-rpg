import { defineServerModule } from '@solo-rpg/module-sdk/server'
import { manifest } from '../manifest.js'
import { registerRoutes } from './routes.js'
import { VoiceService } from './service.js'

let service: VoiceService

export default defineServerModule({
  manifest,
  setup(ctx) {
    service = new VoiceService(ctx)
  },
  routes(app) {
    registerRoutes(app, service)
  },
  lifecycle: {
    onSceneDeleting: (game, sceneId) => service.forgetScene(game, sceneId),
    onEntriesDeleted: (game, sceneId, entryIds) => service.forgetItems(game, sceneId, entryIds),
  },
})
