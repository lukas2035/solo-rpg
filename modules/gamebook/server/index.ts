import { defineServerModule } from '@solo-rpg/module-sdk/server'
import { manifest } from '../manifest.js'
import { registerRoutes } from './routes.js'
import { GamebookService } from './service.js'

/** Služba vzniká v `setup` – sdílí ji všechny části modulu */
let service: GamebookService | null = null

export default defineServerModule({
  manifest,
  setup(ctx) {
    service = new GamebookService(ctx)
  },
  routes(app) {
    if (!service) throw new Error('gamebook: setup neproběhl')
    registerRoutes(app, service)
  },
})

/** Služba modulu – jen pro testy (podstrčený hod) */
export const gamebookService = () => service
