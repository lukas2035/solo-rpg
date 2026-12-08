import { defineServerModule } from '@solo-rpg/module-sdk/server'
import { manifest } from '../manifest.js'
import { registerRoutes } from './routes.js'
import { TableService } from './service.js'

export default defineServerModule({
  manifest,
  routes(app, ctx) {
    registerRoutes(app, new TableService(ctx))
  },
})
