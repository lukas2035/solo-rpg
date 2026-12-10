import { defineServerModule, type ModuleServerContext } from '@solo-rpg/module-sdk/server'
import { manifest } from '../manifest.js'
import type { ContextGraphSettings } from '../shared/index.js'
import { buildGraphContext } from './build.js'

/** Kontext modulu – sestavovač ho potřebuje ke čtení grafu a nastavení kampaně */
let ctx: ModuleServerContext | null = null

export default defineServerModule({
  manifest,
  setup(moduleCtx) {
    ctx = moduleCtx
  },
  contextBuilder: {
    async build(request) {
      if (!ctx) throw new Error('context-graph: setup neproběhl')
      const settings = await ctx.settings<ContextGraphSettings>(request.game)
      const graph = await ctx.storage.getGraph(request.game)
      const secrets = settings.includeSecrets
        ? await ctx.storage.getGraphSecrets(request.game, graph.entities.filter(e => e.hasSecret).map(e => e.id))
        : {}
      return buildGraphContext({ graph, secrets, detail: request.detail, scene: request.scene, settings, budgetTokens: request.budgetTokens })
    },
  },
})
