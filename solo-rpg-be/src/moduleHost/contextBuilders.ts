import type { GameAiConfig, GameDetail, SceneMeta } from '@solo-rpg/shared'
import { estimateTokens, type BuiltContext, type ServerModule } from '@solo-rpg/module-sdk/server'
import type { FastifyBaseLogger as Logger } from 'fastify'

/** Co host dává výběru builderu – registr a stav modulů kampaně */
export interface ContextBuilderLookup {
  find(moduleId: string): ServerModule | undefined
  isEnabled(game: string, moduleId: string): Promise<boolean>
}

export type GenerationContext = BuiltContext & { builderId: string | null; warnings: string[]; tokens: number }

export const EMPTY_CONTEXT: GenerationContext = { sections: [], sources: [], warnings: [], builderId: null, tokens: 0 }

/**
 * Účinný builder kampaně (docs/ARCHITECTURE_AI_GENERATION.md §5.2): modul z `GameAiConfig.contextBuilder`, pokud je
 * v registru, má `contextBuilder` a je v kampani zapnutý. Jinak žádný.
 */
export async function effectiveContextBuilder(lookup: ContextBuilderLookup, game: string, aiConfig: GameAiConfig): Promise<ServerModule | null> {
  const id = aiConfig.contextBuilder
  if (!id) return null
  const module = lookup.find(id)
  if (!module?.contextBuilder) return null
  return (await lookup.isEnabled(game, id)) ? module : null
}

/**
 * Kontext pro běh generátoru (§5.3). Bez účinného builderu prázdný; výjimka builderu jde ven (běh se zastaví).
 * Velikost se jen měří – přes rozpočet se zaloguje varování, neořezává se.
 */
export async function buildGenerationContext(
  lookup: ContextBuilderLookup,
  request: { game: string; aiConfig: GameAiConfig; detail: GameDetail; scene: SceneMeta; consumer: { moduleId: string; generatorId: string }; budgetTokens: number },
  log: Logger,
): Promise<GenerationContext> {
  const module = await effectiveContextBuilder(lookup, request.game, request.aiConfig)
  if (!module) return EMPTY_CONTEXT
  const built = await module.contextBuilder!.build({
    game: request.game,
    detail: request.detail,
    scene: request.scene,
    consumer: request.consumer,
    budgetTokens: request.budgetTokens,
  })
  const tokens = built.sections.reduce((sum, s) => sum + estimateTokens(s.title) + estimateTokens(s.markdown), 0)
  if (tokens > request.budgetTokens) {
    log.warn(`[generování] builder ${module.manifest.id} vrátil ~${tokens} tokenů kontextu, rozpočet je ${request.budgetTokens}.`)
  }
  return { sections: built.sections, sources: built.sources, warnings: built.warnings ?? [], secret: built.secret === true, builderId: module.manifest.id, tokens }
}
