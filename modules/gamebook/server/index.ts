import { defineServerModule, type ModuleServerContext } from '@solo-rpg/module-sdk/server'
import { manifest } from '../manifest.js'
import { parseSettings, type NeutralSummary } from '../shared/index.js'
import { buildPreviousScenes } from './context.js'
import { NEUTRAL_KEY, NeutralSummaries } from './neutral.js'
import { registerRoutes } from './routes.js'
import { GamebookService } from './service.js'

/** Služby vznikají v `setup` – sdílí je routy, sestavovač kontextu i hook po shrnutí scény */
let parts: { ctx: ModuleServerContext; service: GamebookService; neutral: NeutralSummaries } | null = null
function required() {
  if (!parts) throw new Error('gamebook: setup neproběhl')
  return parts
}

export default defineServerModule({
  manifest,
  setup(ctx) {
    const neutral = new NeutralSummaries(ctx)
    parts = { ctx, neutral, service: new GamebookService(ctx, neutral) }
  },
  routes(app) {
    const { service, neutral } = required()
    registerRoutes(app, service, neutral)
  },
  contextBuilder: {
    async build({ game, detail, scene, budgetTokens }) {
      const { ctx } = required()
      const { summaryCount } = parseSettings(await ctx.settings<unknown>(game))
      const neutral = scene.adult ? {} : await ctx.data.byEntity<NeutralSummary>(game, NEUTRAL_KEY)
      return buildPreviousScenes({ detail, scene, count: summaryCount, neutral, budgetTokens })
    },
  },
  lifecycle: {
    async onSceneSummarized(game, sceneId) {
      await parts?.neutral.onSummarized(game, sceneId)
    },
  },
})

/** Služba modulu – jen pro testy (podstrčený hod) */
export const gamebookService = () => parts?.service ?? null
