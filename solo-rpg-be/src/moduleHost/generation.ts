import { moduleAiPurpose, moduleAiUsageId, type ModuleManifest } from '@solo-rpg/module-sdk'
import { AiError, type ChatMessage, type GenerationMaterial, type ModuleGeneration, type ModuleSceneMemory } from '@solo-rpg/module-sdk/server'
import type { GameAiConfig, GenerationRunStatus, GenerationTrace, SceneMemoryItem } from '@solo-rpg/shared'
import type { FastifyBaseLogger as Logger } from 'fastify'
import { requireModuleAi } from '../ai/gameAi.js'
import { chatCompletionWith } from '../ai/provider.js'
import type { Config } from '../config.js'
import type { GenerationRepository } from '../storage/GenerationRepository.js'
import { newPrefixedId } from '../storage/ids.js'
import { NotFoundError, ValidationError, type StorageProvider } from '../vault/StorageProvider.js'
import { buildGenerationContext, EMPTY_CONTEXT, type ContextBuilderLookup, type GenerationContext } from './contextBuilders.js'

export interface GenerationDeps {
  storage: StorageProvider
  generation: GenerationRepository
  config: Config
  log: Logger
  builders: ContextBuilderLookup
}

const MEMORY_INTRO = 'Následující je pravda této scény. Drž se jí. Hráč ji nezná – neprozrazuj ji přímo; smí ji zjistit jen jednáním postav.'

/** `## Zadání kampaně` (docs/ARCHITECTURE_AI_GENERATION.md §5a); prázdné zadání = prázdný řetězec */
export function briefMarkdown(aiConfig: GameAiConfig): string {
  const text = aiConfig.generationBrief.trim()
  return text ? `## Zadání kampaně\n${text}` : ''
}

/** `## Zadání scény` (§5b) z `SceneMeta.aiPrompt` */
export function sceneBriefMarkdown(aiPrompt: string): string {
  const text = aiPrompt.trim()
  return text ? `## Zadání scény\n${text}` : ''
}

/** `## Souvislosti z kampaně` (§5.4) */
export function contextMarkdown(context: GenerationContext): string {
  if (!context.sections.length) return ''
  return ['## Souvislosti z kampaně', ...context.sections.map(s => `### ${s.title}\n${s.markdown.trim()}`)].join('\n')
}

/** `## Co ví jen vypravěč` (§7.2); odkryté položky s poznámkou u nadpisu */
export function memoryMarkdown(items: SceneMemoryItem[]): string {
  if (!items.length) return ''
  return ['## Co ví jen vypravěč', MEMORY_INTRO, ...items.map(i => `### ${i.title}${i.revealed ? ' (hráč už zná)' : ''}\n${(i.markdown ?? '').trim()}`)].join('\n')
}

const describe = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 1000)

/** `ctx.generation` modulu (§4.2) – jeden běh = jedno volání AI, vždy se uloží se stopou */
export function createModuleGeneration(manifest: ModuleManifest, deps: GenerationDeps): ModuleGeneration {
  const { storage, generation: repo, config, log } = deps
  const usageOf = (key: string) => {
    const def = manifest.aiUsages?.find(u => u.key === key)
    if (!def) throw new Error(`Modul ${manifest.id} nemá v manifestu použití AI „${key}“.`)
    if (def.kind === 'speech') throw new Error(`Modul ${manifest.id}: generování nejde spustit hlasovým použitím AI „${key}“.`)
    return def
  }

  return {
    async run(request) {
      const spec = manifest.generators?.find(g => g.id === request.generatorId)
      if (!spec) throw new ValidationError(`Modul „${manifest.name}“ nemá generátor „${request.generatorId}“.`)
      const gameId = await repo.gameId(request.game)
      const detail = await storage.getGame(request.game)
      if (!detail) throw new NotFoundError(`Hra „${request.game}“ neexistuje.`)
      const scene = detail.scenes.find(s => s.id === request.sceneId)
      if (!scene) throw new ValidationError(`Scéna „${request.sceneId}“ v kampani neexistuje.`)
      if (!spec.sceneModes.includes(scene.mode)) throw new ValidationError(`Generátor „${spec.label}“ nejde použít ve scéně v režimu „${scene.mode}“.`)
      if (request.parentRunId !== undefined) {
        const parent = await repo.getRun(gameId, request.parentRunId)
        if (!parent || parent.moduleId !== manifest.id) throw new ValidationError(`Navazující běh „${request.parentRunId}“ neexistuje.`)
      }

      const runId = newPrefixedId('gen')
      const started = Date.now()
      const options = request.options ?? {}
      const trace: GenerationTrace = {
        ai: null,
        messages: [],
        responseText: null,
        context: { builderId: null, sections: [], sources: [], warnings: [], tokens: 0 },
        memory: [],
        tokens: { prompt: null, completion: null, costUsd: null },
      }
      let secret = request.secret === true
      let status: GenerationRunStatus = 'error'
      let output: unknown = null
      let failure: unknown = null
      let responded = false

      try {
        const usageKey = options.aiUsage ?? (scene.adult && spec.aiUsageAdult ? spec.aiUsageAdult : spec.aiUsage)
        const usage = usageOf(usageKey)
        const aiConfig = await storage.getGameAi(request.game)
        const ai = requireModuleAi(config, aiConfig, moduleAiUsageId(manifest.id, usage.key), usage.fallback)
        trace.ai = { name: ai.name, provider: ai.provider, model: ai.model, usage: usage.key }

        const context =
          options.context === false
            ? EMPTY_CONTEXT
            : await buildGenerationContext(
                deps.builders,
                {
                  game: request.game,
                  aiConfig,
                  detail,
                  scene,
                  consumer: { moduleId: manifest.id, generatorId: spec.id },
                  budgetTokens: options.contextBudgetTokens ?? config.ai.contextTokens,
                },
                log,
              )
        if (context.secret) secret = true
        trace.context = { builderId: context.builderId, sections: context.sections, sources: context.sources, warnings: context.warnings, tokens: context.tokens }

        const memory = options.memory === false ? [] : await repo.listMemory(gameId, scene.id)
        if (memory.length) secret = true
        trace.memory = memory.map(m => ({ id: m.id, title: m.title }))

        const material: GenerationMaterial = {
          detail,
          scene,
          context: { sections: context.sections, sources: context.sources, warnings: context.warnings, builderId: context.builderId },
          memory,
          briefMarkdown: briefMarkdown(aiConfig),
          sceneBriefMarkdown: sceneBriefMarkdown(scene.aiPrompt),
          contextMarkdown: contextMarkdown(context),
          memoryMarkdown: memoryMarkdown(memory),
        }
        const messages: ChatMessage[] = await request.buildMessages(material)
        trace.messages = messages.map(m => ({ role: m.role, content: m.content }))

        // Pojistka (§4.2 bod 4): generátor nesmí zadání, kontext ani tajnou paměť „zapomenout“
        const blocks = { briefMarkdown: 'zadání kampaně', sceneBriefMarkdown: 'zadání scény', contextMarkdown: 'kontext', memoryMarkdown: 'skrytou paměť scény' } as const
        for (const [key, label] of Object.entries(blocks) as [keyof typeof blocks, string][]) {
          const block = material[key]
          if (block && !messages.some(m => m.content.includes(block))) {
            throw new Error(`Modul ${manifest.id}, generátor ${spec.id}: zprávy pro AI neobsahují ${label} (${key}).`)
          }
        }

        output = await chatCompletionWith(
          ai.provider,
          messages,
          {
            apiKey: ai.apiKey,
            model: ai.model,
            maxTokens: options.maxTokens ?? config.ai.maxTokens,
            temperature: options.temperature ?? config.ai.temperature,
            meta: { purpose: moduleAiPurpose(manifest.id, usage.key), game: request.game, scene: scene.title, generationRunId: runId },
          },
          async result => {
            responded = true
            trace.responseText = result.refusal ? `${result.content}\n\n[refusal] ${result.refusal}` : result.content
            trace.tokens = { prompt: result.usage.promptTokens, completion: result.usage.completionTokens, costUsd: result.usage.costUsd }
            return request.parse(result)
          },
        )
        status = 'ok'
      } catch (error) {
        failure = error
        status = responded ? 'rejected' : 'error'
        if (error instanceof AiError) {
          if (trace.responseText === null && error.responseText !== undefined) trace.responseText = error.responseText
          if (error.usage) trace.tokens = { prompt: error.usage.promptTokens, completion: error.usage.completionTokens, costUsd: error.usage.costUsd }
        }
      }

      try {
        await repo.insertRun({
          id: runId,
          gameId,
          sceneId: scene.id,
          moduleId: manifest.id,
          generatorId: spec.id,
          parentRunId: request.parentRunId ?? null,
          status,
          error: failure === null ? null : describe(failure),
          secret,
          input: request.input ?? {},
          output: status === 'ok' ? (output ?? null) : null,
          trace,
          durationMs: Date.now() - started,
        })
        await repo.pruneRuns(gameId, config.ai.generationRunsKept)
      } catch (error) {
        log.warn(`[generování] běh ${runId} (${manifest.id}/${spec.id}) se nepodařilo uložit: ${describe(error)}`)
        throw failure ?? error
      }
      if (failure !== null) throw failure
      return { runId, output: output as never }
    },

    async getRun(game, runId) {
      const run = await repo.getRun(await repo.gameId(game), runId)
      return run && run.moduleId === manifest.id ? run : null
    },
  }
}

/** `ctx.memory` modulu (§7.3) */
export function createModuleSceneMemory(manifest: ModuleManifest, deps: Pick<GenerationDeps, 'generation'>): ModuleSceneMemory {
  const repo = deps.generation
  return {
    async add(game, sceneId, item) {
      if (!manifest.generators?.some(g => g.id === item.generatorId)) {
        throw new Error(`Modul ${manifest.id} nemá v manifestu generátor „${item.generatorId}“.`)
      }
      const gameId = await repo.gameId(game)
      if (!(await repo.sceneExists(gameId, sceneId))) throw new ValidationError(`Scéna „${sceneId}“ v kampani neexistuje.`)
      return repo.addMemory({
        id: newPrefixedId('mem'),
        gameId,
        sceneId,
        moduleId: manifest.id,
        generatorId: item.generatorId,
        runId: item.runId ?? null,
        title: item.title,
        markdown: item.markdown,
        data: item.data,
      })
    },
    async list(game, sceneId) {
      return repo.listMemory(await repo.gameId(game), sceneId)
    },
    async remove(game, itemId) {
      await repo.deleteMemory(await repo.gameId(game), itemId, { moduleId: manifest.id })
    },
  }
}
