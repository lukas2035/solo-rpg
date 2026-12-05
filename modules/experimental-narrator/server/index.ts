import { defineServerModule } from '@solo-rpg/module-sdk/server'
import { manifest } from '../manifest.js'
import { DirectorService } from './director/directorService.js'
import { createNarratorHooks } from './narratorHooks.js'
import { registerRoutes } from './routes.js'

// Hooky vypravěče jsou statická část modulu – službu nad kontextem hostu si proto drží modul sám (vzniká v `setup()`).
// Služba je bezstavová (vše je v úložišti), routy si proto můžou postavit vlastní instanci.
let service: DirectorService | null = null

function director(): DirectorService {
  if (!service) throw new Error('Modul experimental-narrator nebyl inicializován (chybí setup).')
  return service
}

export default defineServerModule({
  manifest,
  setup(ctx) {
    service = new DirectorService(ctx)
  },
  routes(app, ctx) {
    registerRoutes(app, ctx, new DirectorService(ctx))
  },
  narrator: createNarratorHooks(director),
})
