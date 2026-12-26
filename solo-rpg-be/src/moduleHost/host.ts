import path from 'node:path'
import type { GameModulesState, ModuleState, ModuleStateUpdate } from '@solo-rpg/module-sdk'
import type { ModuleServerContext, ServerModule } from '@solo-rpg/module-sdk/server'
import type { FastifyBaseLogger as Logger } from 'fastify'
import type { Config } from '../config.js'
import type { GenerationRepository } from '../storage/GenerationRepository.js'
import { newPrefixedId } from '../storage/ids.js'
import type { ModuleRepository } from '../storage/ModuleRepository.js'
import { ConflictError, NotFoundError, ValidationError, type StorageProvider } from '../vault/StorageProvider.js'
import { buildGenerationContext, type ContextBuilderLookup, type GenerationContext } from './contextBuilders.js'
import { ModuleData } from './dataStore.js'
import { createModuleGeneration, createModuleSceneMemory } from './generation.js'
import { createModuleAi } from './moduleAi.js'

const MODULE_ID = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/

export interface ModuleHostDeps {
  storage: StorageProvider
  repo: ModuleRepository
  /** Běhy generátorů a skrytá paměť scén (docs/ARCHITECTURE_AI_GENERATION.md §6, §7) */
  generation: GenerationRepository
  config: Config
  log: Logger
}

/** Registrovaný modul s kontextem, který mu host dává */
export interface HostedModule {
  module: ServerModule
  ctx: ModuleServerContext
  data: ModuleData
}

/**
 * Kontrola registru: unikátní kebab-case id, existující `requires`, klíče dat bez „/“, unikátní klíče použití AI;
 * generátory s unikátním kebab-case id a existujícím použitím AI; `manifest.contextBuilder` právě když má modul builder
 */
export function validateRegistry(modules: readonly ServerModule[]): void {
  const ids = new Set<string>()
  for (const { manifest } of modules) {
    if (!MODULE_ID.test(manifest.id)) throw new Error(`Modul „${manifest.id}“: id musí být kebab-case.`)
    if (ids.has(manifest.id)) throw new Error(`Modul „${manifest.id}“ je registrovaný dvakrát.`)
    ids.add(manifest.id)
  }
  for (const { manifest, contextBuilder } of modules) {
    for (const required of manifest.requires ?? []) {
      if (required === manifest.id) throw new Error(`Modul „${manifest.id}“ vyžaduje sám sebe.`)
      if (!ids.has(required)) throw new Error(`Modul „${manifest.id}“ vyžaduje neexistující modul „${required}“.`)
    }
    for (const key of Object.keys(manifest.data ?? {})) {
      if (!key || key.includes('/')) throw new Error(`Modul „${manifest.id}“: klíč dat „${key}“ nesmí být prázdný ani obsahovat „/“.`)
    }
    const declared = new Set<string>()
    /** Textová použití – jen ta smějí generátory použít */
    const usages = new Set<string>()
    for (const usage of manifest.aiUsages ?? []) {
      if (declared.has(usage.key)) throw new Error(`Modul „${manifest.id}“: použití AI „${usage.key}“ je deklarované dvakrát.`)
      declared.add(usage.key)
      if (usage.kind !== 'speech') usages.add(usage.key)
    }
    const generators = new Set<string>()
    for (const generator of manifest.generators ?? []) {
      if (!MODULE_ID.test(generator.id)) throw new Error(`Modul „${manifest.id}“: id generátoru „${generator.id}“ musí být kebab-case.`)
      if (generators.has(generator.id)) throw new Error(`Modul „${manifest.id}“: generátor „${generator.id}“ je deklarovaný dvakrát.`)
      generators.add(generator.id)
      for (const usage of [generator.aiUsage, generator.aiUsageAdult]) {
        if (usage !== undefined && !usages.has(usage)) throw new Error(`Modul „${manifest.id}“: generátor „${generator.id}“ používá nedeklarované nebo hlasové použití AI „${usage}“.`)
      }
    }
    if (!!manifest.contextBuilder !== !!contextBuilder) {
      throw new Error(`Modul „${manifest.id}“: \`manifest.contextBuilder\` a serverový \`contextBuilder\` musí být uvedené oba, nebo žádný.`)
    }
  }
}

/**
 * Host modulů na serveru (docs/ARCHITECTURE_MODULES.md §4, §6): drží registr, každému modulu staví kontext,
 * spravuje stav modulů v kampani a skládá pipeline vypravěče ze zapnutých modulů.
 */
/** Kdo žádá o kontext při náhledu – builder podle něj může volit obsah jako u generátoru */
export const PREVIEW_CONSUMER = { moduleId: 'core', generatorId: 'context-preview' } as const

export class ModuleHost {
  private readonly hosted = new Map<string, HostedModule>()
  private readonly builders: ContextBuilderLookup
  /** Fronta `onSceneSummarized` per kampaň – hooky dalšího uložení počkají na předchozí (pořadí děje) */
  private readonly summaryQueue = new Map<string, Promise<void>>()

  constructor(
    modules: readonly ServerModule[],
    private readonly deps: ModuleHostDeps,
  ) {
    validateRegistry(modules)
    const builders: ContextBuilderLookup = {
      find: id => this.hosted.get(id)?.module,
      isEnabled: (game, id) => this.isEnabled(game, id),
    }
    this.builders = builders
    for (const module of modules) {
      const { manifest } = module
      const id = manifest.id
      const log = deps.log.child({ module: id })
      const data = new ModuleData(manifest, deps.repo, log)
      const prefix = `module.${id}.`
      const ctx: ModuleServerContext = {
        moduleId: id,
        log,
        storage: deps.storage,
        data,
        settings: <S>(game: string) => this.settingsOf(game, id) as Promise<S>,
        enabled: (game: string) => this.isEnabled(game, id),
        events: {
          append: (game, event) => deps.storage.appendEvent(game, { sceneId: event.sceneId ?? null, kind: prefix + event.kind, payload: event.payload }),
          list: async (game, query) => {
            const events = await deps.storage.listEvents(game, { ...query, kinds: query.kinds.map(kind => prefix + kind) })
            return events.map(e => ({ ...e, kind: e.kind.slice(prefix.length) }))
          },
        },
        ai: createModuleAi(manifest, deps.storage, deps.config),
        files: {
          save: (game, file) => deps.storage.saveModuleFile(game, id, file),
          delete: (game, ref) => deps.storage.deleteModuleFile(game, id, ref),
        },
        generation: createModuleGeneration(manifest, { storage: deps.storage, generation: deps.generation, config: deps.config, log, builders }),
        memory: createModuleSceneMemory(manifest, { generation: deps.generation }),
        dataDir: path.join(deps.config.dataDir, 'modules', id),
        newId: newPrefixedId,
      }
      this.hosted.set(id, { module, ctx, data })
    }
  }

  /** Moduly v pořadí registrace */
  get modules(): HostedModule[] {
    return [...this.hosted.values()]
  }

  /**
   * Náhled kontextu (docs/ARCHITECTURE_AI_GENERATION.md §10): co by účinný builder kampaně dodal generátoru ve scéně.
   * Builder dostane `consumer` jádra (`core` / `context-preview`) a stejný rozpočet jako běh bez vlastního rozpočtu.
   */
  async previewContext(game: string, sceneId: string): Promise<GenerationContext & { budgetTokens: number }> {
    const detail = await this.deps.storage.getGame(game)
    if (!detail) throw new NotFoundError(`Hra „${game}“ neexistuje.`)
    const scene = detail.scenes.find(s => s.id === sceneId)
    if (!scene) throw new NotFoundError(`Scéna „${sceneId}“ v kampani neexistuje.`)
    const aiConfig = await this.deps.storage.getGameAi(game)
    const budgetTokens = this.deps.config.ai.contextTokens
    const context = await buildGenerationContext(
      this.builders,
      { game, aiConfig, detail, scene, consumer: PREVIEW_CONSUMER, budgetTokens },
      this.deps.log,
    )
    return { ...context, budgetTokens }
  }

  /** Úložiště běhů generátorů a skryté paměti – pro routy jádra */
  get generation(): GenerationRepository {
    return this.deps.generation
  }

  /** Jednou při startu BE */
  async setup(): Promise<void> {
    for (const { module, ctx } of this.hosted.values()) await module.setup?.(ctx)
  }

  require(moduleId: string): HostedModule {
    const hosted = this.hosted.get(moduleId)
    if (!hosted) throw new NotFoundError(`Modul „${moduleId}“ neexistuje.`)
    return hosted
  }

  async isEnabled(game: string, moduleId: string): Promise<boolean> {
    return (await this.deps.repo.state(game))[moduleId]?.enabled === true
  }

  /** Nastavení modulu v kampani; chybějící nebo neplatné = výchozí */
  async settingsOf(game: string, moduleId: string): Promise<unknown> {
    const { manifest } = this.require(moduleId).module
    if (!manifest.settings) return undefined
    const stored = (await this.deps.repo.state(game))[moduleId]?.settings
    if (stored === undefined) return manifest.settings.defaults
    const parsed = manifest.settings.schema.safeParse(stored)
    if (!parsed.success) {
      this.deps.log.warn(`[moduly] ${moduleId}: uložené nastavení neodpovídá schématu – platí výchozí.`)
      return manifest.settings.defaults
    }
    return parsed.data
  }

  /**
   * Zapnutí / vypnutí / nastavení modulu v kampani. Zapnutí zapne i moduly z `requires` (tranzitivně);
   * lifecycle hooky se volají po zápisu a jejich chyby se jen zalogují.
   */
  async update(game: string, moduleId: string, update: ModuleStateUpdate): Promise<GameModulesState> {
    const { module: updated } = this.require(moduleId)
    const { manifest } = updated
    let settings: unknown
    let previousSettings: unknown
    if (update.settings !== undefined) {
      if (!manifest.settings) throw new ValidationError(`Modul „${manifest.name}“ nemá nastavení.`)
      const parsed = manifest.settings.schema.safeParse(update.settings)
      if (!parsed.success) throw new ValidationError(`Nastavení modulu „${manifest.name}“ je neplatné: ${parsed.error.issues.map(i => `${i.path.join('.') || '(kořen)'}: ${i.message}`).join('; ')}`)
      settings = parsed.data
      previousSettings = await this.settingsOf(game, moduleId)
    }

    const toggled: { id: string; enabled: boolean }[] = []
    const next = await this.deps.repo.updateModules(game, state => {
      const changes: Record<string, ModuleState> = {}
      const current = (id: string): ModuleState => changes[id] ?? state[id] ?? { enabled: false, settings: undefined }
      const setEnabled = (id: string, enabled: boolean) => {
        if (current(id).enabled !== enabled) toggled.push({ id, enabled })
        changes[id] = { ...current(id), enabled }
      }
      if (settings !== undefined) changes[moduleId] = { ...current(moduleId), settings }
      if (update.enabled === false) setEnabled(moduleId, false)
      if (update.enabled === true) {
        const visit = (id: string, seen: Set<string>) => {
          if (seen.has(id)) return
          seen.add(id)
          setEnabled(id, true)
          for (const required of this.hosted.get(id)?.module.manifest.requires ?? []) visit(required, seen)
        }
        visit(moduleId, new Set())
      }
      return changes
    })

    await this.syncContextBuilder(game, toggled, next)

    for (const { id, enabled } of toggled) {
      const { module } = this.require(id)
      const hook = enabled ? module.lifecycle?.onEnabled : module.lifecycle?.onDisabled
      if (!hook) continue
      try {
        await hook.call(module.lifecycle, game)
      } catch (error) {
        this.deps.log.warn(`[moduly] ${id}.${enabled ? 'onEnabled' : 'onDisabled'} selhal: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    const onSettingsChanged = updated.lifecycle?.onSettingsChanged
    if (settings !== undefined && onSettingsChanged && JSON.stringify(settings) !== JSON.stringify(previousSettings)) {
      try {
        await onSettingsChanged.call(updated.lifecycle, game, previousSettings, settings)
      } catch (error) {
        this.deps.log.warn(`[moduly] ${moduleId}.onSettingsChanged selhal: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    return next
  }

  /**
   * Kontext pro generátory jde za zapínáním modulů (rozhodl Lukáš 13. 12. 2026; docs/ARCHITECTURE_AI_GENERATION.md §5.2):
   * zapnutý modul se sestavovačem se rovnou stane sestavovačem kampaně; vypnutím vybraného se přepne na jiný zapnutý
   * sestavovač, a není‑li žádný, na „žádný“. Ručně jde výběr dál změnit v nastavení AI kampaně.
   */
  private async syncContextBuilder(game: string, toggled: readonly { id: string; enabled: boolean }[], state: GameModulesState): Promise<void> {
    const isBuilder = (id: string) => this.hosted.get(id)?.module.contextBuilder !== undefined
    const builderToggles = toggled.filter(t => isBuilder(t.id))
    if (!builderToggles.length) return
    const aiConfig = await this.deps.storage.getGameAi(game)
    const current = aiConfig.contextBuilder
    const enabledBuilders = [...this.hosted.keys()].filter(id => isBuilder(id) && state[id]?.enabled === true)
    const turnedOn = builderToggles.find(t => t.enabled)?.id
    const next = turnedOn ?? (current !== null && enabledBuilders.includes(current) ? current : (enabledBuilders[0] ?? null))
    if (next === current) return
    await this.deps.storage.saveGameAi(game, { ...aiConfig, contextBuilder: next })
    this.deps.log.info(`[moduly] ${game}: kontext pro generátory ${current ?? 'žádný'} → ${next ?? 'žádný'}`)
  }

  /** Před smazáním scény: `lifecycle.onSceneDeleting` všech modulů (i vypnutých – mohou mít u scény data); chyby se jen zalogují */
  async sceneDeleting(game: string, sceneId: string): Promise<void> {
    for (const { module } of this.hosted.values()) {
      const hook = module.lifecycle?.onSceneDeleting
      if (!hook) continue
      try {
        await hook.call(module.lifecycle, game, sceneId)
      } catch (error) {
        this.deps.log.warn(`[moduly] ${module.manifest.id}.onSceneDeleting selhal: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }

  /**
   * Po uložení replik hrané scény: zmizely‑li nějaké, `lifecycle.onEntriesDeleted` všech modulů (i vypnutých – mohou mít
   * k replikám data); chyby se jen zalogují
   */
  async entriesSaved(game: string, sceneId: string, previousIds: readonly string[], ids: readonly string[]): Promise<void> {
    const kept = new Set(ids)
    const deleted = previousIds.filter(id => !kept.has(id))
    if (!deleted.length) return
    for (const { module } of this.hosted.values()) {
      const hook = module.lifecycle?.onEntriesDeleted
      if (!hook) continue
      try {
        await hook.call(module.lifecycle, game, sceneId, deleted)
      } catch (error) {
        this.deps.log.warn(`[moduly] ${module.manifest.id}.onEntriesDeleted selhal: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }

  /**
   * Po uložení scény: změnilo‑li se shrnutí a není prázdné, `lifecycle.onSceneSummarized` zapnutých modulů.
   * Volající na výsledek nečeká – hooky běží na pozadí, v kampani za sebou v pořadí uložení, chyby se jen zalogují;
   * promise (dokončení těchto hooků) je kvůli testům.
   */
  sceneSaved(game: string, sceneId: string, previousSummary: string | undefined, summary: string): Promise<void> {
    if (!summary.trim() || summary === previousSummary) return Promise.resolve()
    const notify = async () => {
      for (const { module } of this.hosted.values()) {
        const hook = module.lifecycle?.onSceneSummarized
        if (!hook) continue
        try {
          if (!(await this.isEnabled(game, module.manifest.id))) continue
          await hook.call(module.lifecycle, game, sceneId)
        } catch (error) {
          this.deps.log.warn(`[moduly] ${module.manifest.id}.onSceneSummarized selhal: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
    }
    const queued = (this.summaryQueue.get(game) ?? Promise.resolve()).then(notify)
    this.summaryQueue.set(game, queued)
    void queued.then(() => {
      if (this.summaryQueue.get(game) === queued) this.summaryQueue.delete(game)
    })
    return queued
  }

  /** Zda má modul v kampani co smazat (data, události, uložené nastavení) – pro „Smazat data modulu“ */
  async hasData(game: string, moduleId: string): Promise<boolean> {
    this.require(moduleId)
    if ((await this.deps.repo.state(game))[moduleId]?.settings !== undefined) return true
    return this.deps.repo.hasData(await this.deps.repo.gameId(game), moduleId)
  }

  /** „Smazat data modulu“ – jen u vypnutého modulu: data, soubory, události, běhy generátorů modulu i jeho nastavení (skrytá paměť scén zůstává) */
  async deleteData(game: string, moduleId: string): Promise<GameModulesState> {
    const { manifest } = this.require(moduleId).module
    if (await this.isEnabled(game, moduleId)) throw new ConflictError(`Modul „${manifest.name}“ je zapnutý – data jde smazat jen u vypnutého modulu.`)
    await this.deps.repo.deleteAll(await this.deps.repo.gameId(game), moduleId)
    await this.deps.storage.deleteModuleFiles(game, moduleId)
    return this.deps.repo.updateModules(game, () => ({ [moduleId]: null }))
  }
}
