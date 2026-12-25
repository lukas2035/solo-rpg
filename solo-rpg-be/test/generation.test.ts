import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify'
import { defaultGameAiConfig, type GameAiConfig, type GenerationRun, type SceneMeta } from '@solo-rpg/shared'
import type { ModuleManifest } from '@solo-rpg/module-sdk'
import { defineServerModule, type ContextRequest, type GenerationMaterial, type GenerationRequest, type ModuleServerContext, type ServerModule } from '@solo-rpg/module-sdk/server'
import { loadConfig, type Config } from '../src/config.js'
import { runProseAi } from '../src/ai/proseAi.js'
import { setAiRequestRecorder, type AiRequestRecord } from '../src/ai/usage.js'
import { ModuleHost, validateRegistry } from '../src/moduleHost/host.js'
import { registerModuleRoutes } from '../src/moduleHost/routes.js'
import { sendError } from '../src/routes/games.js'
import { FsAssetStore } from '../src/storage/AssetStore.js'
import { openDatabase, type Database } from '../src/storage/db.js'
import { GenerationRepository } from '../src/storage/GenerationRepository.js'
import { ModuleRepository } from '../src/storage/ModuleRepository.js'
import { PostgresProvider } from '../src/storage/PostgresProvider.js'
import { ValidationError } from '../src/vault/StorageProvider.js'

/** AI generování (docs/ARCHITECTURE_AI_GENERATION.md, fáze 1) nad skutečným Postgresem; AI nahrazená stubem `fetch` */
const DATABASE_URL = loadConfig().databaseUrl
const PREFIX = 'Test generovani '

const warnings: string[] = []
const log = {
  warn: (message: string) => warnings.push(message),
  info() {},
  error() {},
  debug() {},
  trace() {},
  fatal() {},
  child() {
    return log
  },
} as unknown as FastifyBaseLogger

const config = {
  dataDir: path.join(os.tmpdir(), 'solo-rpg-generation-test'),
  ai: {
    providers: { openrouter: { apiKey: 'or-key' }, mistral: { apiKey: null }, venice: { apiKey: 'venice-key' } },
    maxTokens: 100,
    temperature: 0.5,
    contextTokens: 1000,
    generationRunsKept: 200,
  },
} as unknown as Config

let genCtx: ModuleServerContext
const genManifest: ModuleManifest = {
  id: 'gen',
  name: 'Generátor',
  description: 'Testovací modul s generátory',
  icon: '✨',
  aiUsages: [
    { key: 'text', label: 'Text', hint: '', fallback: 'summary' },
    { key: 'text-adult', label: 'Text 🔞', hint: '', fallback: 'summary-adult' },
    { key: 'plain', label: 'Prostý', hint: '', fallback: 'summary' },
  ],
  generators: [
    { id: 'story', label: 'Příběh', icon: '📜', hint: '', sceneModes: ['play', 'prose'], aiUsage: 'text', aiUsageAdult: 'text-adult' },
    { id: 'plain', label: 'Prostý', icon: '📄', hint: '', sceneModes: ['play', 'prose'], aiUsage: 'plain' },
    { id: 'prose-only', label: 'Jen próza', icon: '🖋', hint: '', sceneModes: ['prose'], aiUsage: 'plain' },
  ],
}
const gen: ServerModule = defineServerModule({
  manifest: genManifest,
  setup(ctx) {
    genCtx = ctx
  },
})

const buildA = vi.fn(async (_request: ContextRequest) => ({
  sections: [{ id: 'prev', title: 'Minulá scéna', markdown: 'Hrdina utekl z hřbitova.' }],
  sources: [{ kind: 'scene-summary', label: 'Scéna 1' }],
}))
const buildB = vi.fn(async (_request: ContextRequest) => ({ sections: [{ id: 'b', title: 'Od B', markdown: 'Kontext B.' }], sources: [] }))
const builderModule = (id: string, build: typeof buildA): ServerModule => ({
  manifest: { id, name: id, description: '', icon: '🧩', contextBuilder: { label: id, hint: '' } },
  contextBuilder: { build },
})

let database: Database
let tmp: string
let storage: PostgresProvider
let generation: GenerationRepository
let host: ModuleHost
let app: FastifyInstance
let records: AiRequestRecord[] = []
let G: string
let sceneA: SceneMeta
let sceneB: SceneMeta
let counter = 0

const aiResponse = (content: string) => new Response(JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 5 } }), { status: 200 })
const mockAi = (content = 'Vygenerovaný text') => vi.spyOn(globalThis, 'fetch').mockImplementation(async () => aiResponse(content))

/** Zprávy obsahují všechny bloky jádra (správně napsaný generátor) */
const allBlocks = (m: GenerationMaterial) => [
  { role: 'system' as const, content: 'Jsi generátor.' },
  { role: 'user' as const, content: [m.briefMarkdown, m.sceneBriefMarkdown, m.contextMarkdown, m.memoryMarkdown, 'Napiš text.'].filter(Boolean).join('\n\n') },
]

let lastMaterial: GenerationMaterial | null = null
const run = (overrides: Partial<GenerationRequest<string>> = {}) =>
  genCtx.generation.run<string>({
    game: G,
    sceneId: sceneA.id,
    generatorId: 'story',
    input: { prompt: 'zadání hráče' },
    buildMessages: material => {
      lastMaterial = material
      return allBlocks(material)
    },
    parse: result => result.content,
    ...overrides,
  })

const newGame = async () => {
  const name = `${PREFIX}${Date.now()} ${++counter}`
  await storage.createGame(name)
  return name
}
const saveAi = (change: Partial<GameAiConfig>, game = G) => storage.saveGameAi(game, { ...defaultGameAiConfig(), ...change })
const runOf = async (runId: string) => (await generation.getRun(await generation.gameId(G), runId))!

beforeAll(async () => {
  database = await openDatabase(DATABASE_URL)
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'solo-rpg-test-'))
  storage = new PostgresProvider(database.db, new FsAssetStore(path.join(tmp, 'assets')))
  generation = new GenerationRepository(database.db, name => storage.getGameRow(name))
  host = new ModuleHost([gen, builderModule('ctx-a', buildA), builderModule('ctx-b', buildB)], {
    storage,
    repo: new ModuleRepository(database.db, name => storage.getGameRow(name)),
    generation,
    config,
    log,
  })
  await host.setup()
  app = Fastify({ logger: false })
  app.setErrorHandler((error, _request, reply) => sendError(reply, error))
  await registerModuleRoutes(app, host)
  await app.ready()
})

beforeEach(async () => {
  G = await newGame()
  sceneA = await storage.createScene(G, { title: 'Hřbitov', aiPrompt: 'Hororová scéna, pomalé tempo.', mode: 'play' })
  sceneB = await storage.createScene(G, { title: 'Diskotéka', adult: true, mode: 'prose' })
  records = []
  setAiRequestRecorder(r => records.push(r))
  lastMaterial = null
  buildA.mockClear()
  buildB.mockClear()
  warnings.length = 0
})

afterEach(() => {
  vi.restoreAllMocks()
})

afterAll(async () => {
  setAiRequestRecorder(() => {})
  await app?.close()
  for (const g of await storage.listGames()) if (g.name.startsWith(PREFIX)) await storage.deleteGame(g.name)
  await database.close()
  await fs.rm(tmp, { recursive: true, force: true })
})

describe('registr – generátory a builder', () => {
  const m = (manifest: Partial<ModuleManifest>, extra: Partial<ServerModule> = {}): ServerModule => ({
    manifest: { id: 'x', name: 'x', description: '', icon: '', aiUsages: [{ key: 'a', label: 'a', hint: '', fallback: 'summary' }], ...manifest },
    ...extra,
  })
  const g = (id: string, more: object = {}) => ({ id, label: id, icon: '', hint: '', sceneModes: ['play' as const], aiUsage: 'a', ...more })

  it('odmítne duplicitní nebo ne-kebab id generátoru, nedeklarované použití AI a nesoulad contextBuilder', () => {
    expect(() => validateRegistry([m({ generators: [g('a-b'), g('a-b')] })])).toThrow('dvakrát')
    expect(() => validateRegistry([m({ generators: [g('Spatne')] })])).toThrow('kebab-case')
    expect(() => validateRegistry([m({ generators: [g('a', { aiUsage: 'neni' })] })])).toThrow('nedeklarované')
    expect(() => validateRegistry([m({ generators: [g('a', { aiUsageAdult: 'neni' })] })])).toThrow('nedeklarované')
    expect(() => validateRegistry([m({ contextBuilder: { label: '', hint: '' } })])).toThrow('contextBuilder')
    expect(() => validateRegistry([m({}, { contextBuilder: { build: buildA } })])).toThrow('contextBuilder')
    expect(() => validateRegistry([m({ generators: [g('a')], contextBuilder: { label: '', hint: '' } }, { contextBuilder: { build: buildA } })])).not.toThrow()
  })
})

describe('běh generování', () => {
  it('bez builderu je kontext prázdný; uloží se úspěšný běh se stopou a id běhu jde do historie AI', async () => {
    mockAi('Výsledek')
    const result = await run()
    expect(result.output).toBe('Výsledek')
    expect(lastMaterial!.context).toEqual({ sections: [], sources: [], warnings: [], builderId: null })
    expect(lastMaterial!.contextMarkdown).toBe('')
    expect(buildA).not.toHaveBeenCalled()
    const stored = await runOf(result.runId)
    expect(stored).toMatchObject({ status: 'ok', secret: false, moduleId: 'gen', generatorId: 'story', input: { prompt: 'zadání hráče' }, output: 'Výsledek', parentRunId: null })
    expect(stored.trace).toMatchObject({ ai: { provider: 'openrouter', usage: 'text' }, responseText: 'Výsledek', tokens: { prompt: 10, completion: 5 }, memory: [] })
    expect(stored.trace!.messages).toHaveLength(2)
    expect(records.at(-1)!.meta).toMatchObject({ purpose: 'module:gen:text', generationRunId: result.runId, scene: 'Hřbitov' })
  })

  it('zadání kampaně: prázdné = žádný blok, neprázdné jde do zpráv; vynechání je chyba modulu', async () => {
    mockAi()
    await run()
    expect(lastMaterial!.briefMarkdown).toBe('')
    await saveAi({ generationBrief: 'Hraje se Vampire: the Masquerade 5e.' })
    await run()
    expect(lastMaterial!.briefMarkdown).toBe('## Zadání kampaně\nHraje se Vampire: the Masquerade 5e.')
    const withoutBrief = (m: GenerationMaterial) => [{ role: 'user' as const, content: [m.sceneBriefMarkdown, m.contextMarkdown, m.memoryMarkdown].join('\n') }]
    await expect(run({ buildMessages: withoutBrief })).rejects.toThrow('zadání kampaně')
  })

  it('zadání scény: jen z aktuální scény; vynechání je chyba modulu', async () => {
    mockAi()
    await run()
    expect(lastMaterial!.sceneBriefMarkdown).toBe('## Zadání scény\nHororová scéna, pomalé tempo.')
    await run({ sceneId: sceneB.id })
    expect(lastMaterial!.sceneBriefMarkdown).toBe('')
    await expect(run({ buildMessages: () => [{ role: 'user', content: 'nic' }] })).rejects.toThrow('zadání scény')
  })

  it('scéna 🔞 použije aiUsageAdult, běžná aiUsage; generátor bez aiUsageAdult vždy aiUsage; options.aiUsage má přednost', async () => {
    mockAi()
    const plain = await run()
    const adult = await run({ sceneId: sceneB.id })
    const adultPlain = await run({ sceneId: sceneB.id, generatorId: 'plain' })
    const overridden = await run({ sceneId: sceneB.id, options: { aiUsage: 'plain' } })
    expect((await runOf(plain.runId)).trace!.ai).toMatchObject({ usage: 'text', provider: 'openrouter' })
    expect((await runOf(adult.runId)).trace!.ai).toMatchObject({ usage: 'text-adult', provider: 'venice' })
    expect((await runOf(adultPlain.runId)).trace!.ai!.usage).toBe('plain')
    expect((await runOf(overridden.runId)).trace!.ai!.usage).toBe('plain')
  })

  it('vybraný, ale vypnutý builder se nevolá; zapnutý dostane consumer a budgetTokens; přepnutí platí hned', async () => {
    mockAi()
    await saveAi({ contextBuilder: 'ctx-a' })
    await run()
    expect(buildA).not.toHaveBeenCalled()

    await host.update(G, 'ctx-a', { enabled: true })
    const first = await run()
    expect(buildA).toHaveBeenCalledTimes(1)
    expect(buildA.mock.calls[0]![0]).toMatchObject({ game: G, consumer: { moduleId: 'gen', generatorId: 'story' }, budgetTokens: 1000, scene: { id: sceneA.id } })
    expect(lastMaterial!.context.builderId).toBe('ctx-a')
    expect(lastMaterial!.contextMarkdown).toBe('## Souvislosti z kampaně\n### Minulá scéna\nHrdina utekl z hřbitova.')
    expect((await runOf(first.runId)).trace!.context).toMatchObject({ builderId: 'ctx-a', sources: [{ kind: 'scene-summary', label: 'Scéna 1' }] })

    await run({ options: { contextBudgetTokens: 3 } })
    expect(buildA.mock.calls[1]![0].budgetTokens).toBe(3)
    expect(warnings.some(w => w.includes('rozpočet'))).toBe(true)

    await host.update(G, 'ctx-b', { enabled: true })
    await saveAi({ contextBuilder: 'ctx-b' })
    await run()
    expect(buildB).toHaveBeenCalledTimes(1)
    expect(lastMaterial!.contextMarkdown).toContain('Kontext B.')

    await run({ options: { context: false } })
    expect(buildB).toHaveBeenCalledTimes(1)
    expect(lastMaterial!.contextMarkdown).toBe('')
  })

  it('zapnutí modulu s builderem ho vybere za kontext kampaně; vypnutí vybraného přepne na jiný zapnutý, nebo na žádný', async () => {
    const builder = async () => (await storage.getGameAi(G)).contextBuilder
    await saveAi({ generationBrief: 'Zadání.' })
    expect(await builder()).toBeNull()

    // Modul bez builderu výběr nemění
    await host.update(G, 'gen', { enabled: true })
    expect(await builder()).toBeNull()

    await host.update(G, 'ctx-a', { enabled: true })
    expect(await builder()).toBe('ctx-a')
    // Zbytek nastavení AI zůstane
    expect((await storage.getGameAi(G)).generationBrief).toBe('Zadání.')

    // Naposledy zapnutý builder se stane vybraným
    await host.update(G, 'ctx-b', { enabled: true })
    expect(await builder()).toBe('ctx-b')

    // Vypnutí nevybraného nic nemění, vypnutí vybraného přepne na zbývající zapnutý
    await host.update(G, 'ctx-a', { enabled: false })
    expect(await builder()).toBe('ctx-b')
    await host.update(G, 'ctx-a', { enabled: true })
    await host.update(G, 'ctx-a', { enabled: false })
    expect(await builder()).toBe('ctx-b')
    await host.update(G, 'ctx-b', { enabled: false })
    expect(await builder()).toBeNull()

    // Ruční výběr „žádný“ při zapnutém builderu platí, dokud se builder znovu nezapne (vypnout a zapnout)
    await host.update(G, 'ctx-a', { enabled: true })
    await saveAi({ contextBuilder: null })
    await host.update(G, 'ctx-a', { enabled: true })
    expect(await builder()).toBeNull()
  })

  it('výjimka builderu: běh se uloží jako error a chyba jde ven', async () => {
    const spy = mockAi()
    await saveAi({ contextBuilder: 'ctx-a' })
    await host.update(G, 'ctx-a', { enabled: true })
    buildA.mockRejectedValueOnce(new Error('builder spadl'))
    await expect(run()).rejects.toThrow('builder spadl')
    expect(spy).not.toHaveBeenCalled()
    const [summary] = await generation.listRuns(await generation.gameId(G), { limit: 10 })
    expect(summary).toMatchObject({ status: 'error', error: 'builder spadl' })
  })

  it('builder se secret: true označí běh jako tajný', async () => {
    mockAi()
    await saveAi({ contextBuilder: 'ctx-a' })
    await host.update(G, 'ctx-a', { enabled: true })
    const open = await run()
    expect((await runOf(open.runId)).secret).toBe(false)
    buildA.mockResolvedValueOnce({ sections: [{ id: 'secrets', title: 'Co ví jen vypravěč', markdown: 'Hlídač je ghúl.' }], sources: [], secret: true } as never)
    const hidden = await run()
    expect((await runOf(hidden.runId)).secret).toBe(true)
  })

  it('skrytá paměť: přiloží se jen ve své scéně, memory:false ji vynechá, běh s ní je secret', async () => {
    mockAi()
    const item = await genCtx.memory.add(G, sceneA.id, { generatorId: 'story', title: 'Co je ve skladu', markdown: 'Sklad je prázdný.', data: { roll: 17 } })
    const withMemory = await run()
    expect(lastMaterial!.memory.map(m => m.id)).toEqual([item.id])
    expect(lastMaterial!.memoryMarkdown).toBe(
      '## Co ví jen vypravěč\nNásledující je pravda této scény. Drž se jí. Hráč ji nezná – neprozrazuj ji přímo; smí ji zjistit jen jednáním postav.\n### Co je ve skladu\nSklad je prázdný.',
    )
    const stored = await runOf(withMemory.runId)
    expect(stored.secret).toBe(true)
    expect(stored.trace!.memory).toEqual([{ id: item.id, title: 'Co je ve skladu' }])

    const otherScene = await run({ sceneId: sceneB.id })
    expect(lastMaterial!.memoryMarkdown).toBe('')
    expect((await runOf(otherScene.runId)).secret).toBe(false)

    const without = await run({ options: { memory: false } })
    expect(lastMaterial!.memory).toEqual([])
    expect((await runOf(without.runId)).secret).toBe(false)

    const secretByRequest = await run({ sceneId: sceneB.id, secret: true })
    expect((await runOf(secretByRequest.runId)).secret).toBe(true)
  })

  it('odkrytá položka paměti má u nadpisu poznámku', async () => {
    mockAi()
    const item = await genCtx.memory.add(G, sceneA.id, { generatorId: 'story', title: 'Tajemství', markdown: 'Pravda.' })
    await generation.revealMemory(await generation.gameId(G), sceneA.id, item.id)
    await run()
    expect(lastMaterial!.memoryMarkdown).toContain('### Tajemství (hráč už zná)\nPravda.')
  })

  it('pojistka: buildMessages bez neprázdné paměti skončí chybou a běh je error', async () => {
    const spy = mockAi()
    await genCtx.memory.add(G, sceneA.id, { generatorId: 'story', title: 'T', markdown: 'Tajné.' })
    const noMemory = (m: GenerationMaterial) => [{ role: 'user' as const, content: [m.briefMarkdown, m.sceneBriefMarkdown, m.contextMarkdown].join('\n') }]
    await expect(run({ buildMessages: noMemory })).rejects.toThrow('skrytou paměť')
    expect(spy).not.toHaveBeenCalled()
    const [summary] = await generation.listRuns(await generation.gameId(G), { limit: 1 })
    expect(summary).toMatchObject({ status: 'error', secret: true })
  })

  it('parse vyhodí → běh rejected s odpovědí ve stopě', async () => {
    mockAi('nečitelný výstup')
    await expect(
      run({
        parse: () => {
          throw new Error('neplatný JSON')
        },
      }),
    ).rejects.toThrow('neplatný JSON')
    const [summary] = await generation.listRuns(await generation.gameId(G), { limit: 1 })
    expect(summary).toMatchObject({ status: 'rejected', error: 'neplatný JSON' })
    const stored = await runOf(summary!.id)
    expect(stored.output).toBeNull()
    expect(stored.trace!.responseText).toBe('nečitelný výstup')
    expect(records.at(-1)).toMatchObject({ status: 'rejected', meta: { generationRunId: summary!.id } })
  })

  it('neznámý generátor, nepovolený režim scény a cizí nebo neexistující parentRunId → ValidationError', async () => {
    mockAi()
    await expect(run({ generatorId: 'neni' })).rejects.toThrow(ValidationError)
    await expect(run({ generatorId: 'prose-only' })).rejects.toThrow(ValidationError)
    await expect(run({ sceneId: 'scn_neexistuje' })).rejects.toThrow(ValidationError)
    await expect(run({ parentRunId: 'gen_neexistuje' })).rejects.toThrow(ValidationError)

    const other = await newGame()
    const otherScene = await storage.createScene(other, { title: 'Jinde' })
    const foreign = await run({ game: other, sceneId: otherScene.id })
    await expect(run({ parentRunId: foreign.runId })).rejects.toThrow(ValidationError)

    const parent = await run()
    const child = await run({ parentRunId: parent.runId })
    expect((await runOf(child.runId)).parentRunId).toBe(parent.runId)
    expect(await genCtx.generation.getRun(G, parent.runId)).toMatchObject({ id: parent.runId, output: 'Vygenerovaný text' })
  })

  it('ořez: po 201. běhu jich je v kampani 200 a nejnovější zůstane', async () => {
    mockAi()
    const gameId = await generation.gameId(G)
    const trace = { ai: null, messages: [], responseText: null, context: { builderId: null, sections: [], sources: [], warnings: [], tokens: 0 }, memory: [], tokens: { prompt: null, completion: null, costUsd: null } }
    for (let i = 0; i < 200; i++) {
      await generation.insertRun({ id: `gen_old${i}`, gameId, sceneId: sceneA.id, moduleId: 'gen', generatorId: 'story', parentRunId: null, status: 'ok', error: null, secret: false, input: {}, output: null, trace, durationMs: 1 })
    }
    const latest = await run()
    expect(await generation.countRuns(gameId)).toBe(200)
    expect(await generation.getRun(gameId, latest.runId)).not.toBeNull()
  })

  it('smazání scény smaže její běhy i paměť', async () => {
    mockAi()
    const gameId = await generation.gameId(G)
    const result = await run()
    await genCtx.memory.add(G, sceneA.id, { generatorId: 'story', title: 'T', markdown: 'M' })
    await storage.deleteScene(G, sceneA.id)
    expect(await generation.getRun(gameId, result.runId)).toBeNull()
    expect(await generation.listMemory(gameId, sceneA.id)).toEqual([])
  })
})

describe('skrytá paměť – modul', () => {
  it('add ověří scénu i generátor; remove smaže jen položky tohoto modulu', async () => {
    await expect(genCtx.memory.add(G, 'scn_neni', { generatorId: 'story', title: 'T', markdown: 'M' })).rejects.toThrow(ValidationError)
    await expect(genCtx.memory.add(G, sceneA.id, { generatorId: 'neni', title: 'T', markdown: 'M' })).rejects.toThrow('generátor')
    const first = await genCtx.memory.add(G, sceneA.id, { generatorId: 'story', title: 'První', markdown: 'A', runId: 'gen_x' })
    const gameId = await generation.gameId(G)
    const foreign = await generation.addMemory({ id: 'mem_cizi' + Date.now(), gameId, sceneId: sceneA.id, moduleId: 'jiny', generatorId: 'g', runId: null, title: 'Cizí', markdown: 'B', data: null })
    expect((await genCtx.memory.list(G, sceneA.id)).map(i => i.title)).toEqual(['První', 'Cizí'])
    expect(first).toMatchObject({ runId: 'gen_x', revealed: false, markdown: 'A' })
    await genCtx.memory.remove(G, foreign.id)
    await genCtx.memory.remove(G, first.id)
    expect((await genCtx.memory.list(G, sceneA.id)).map(i => i.title)).toEqual(['Cizí'])
  })
})

describe('Smazat data modulu', () => {
  it('smaže běhy modulu, skrytou paměť scény nechá', async () => {
    mockAi()
    const gameId = await generation.gameId(G)
    await run()
    await genCtx.memory.add(G, sceneA.id, { generatorId: 'story', title: 'T', markdown: 'M' })
    expect(await host.hasData(G, 'gen')).toBe(true)
    await host.deleteData(G, 'gen')
    expect(await generation.countRuns(gameId)).toBe(0)
    expect(await generation.listMemory(gameId, sceneA.id)).toHaveLength(1)
    expect(await host.hasData(G, 'gen')).toBe(false)
  })
})

describe('API jádra', () => {
  const url = (rest: string) => `/api/games/${encodeURIComponent(G)}${rest}`

  it('běhy: seznam bez obsahu; tajný běh bez reveal nevrátí input, output ani trace', async () => {
    mockAi()
    await genCtx.memory.add(G, sceneA.id, { generatorId: 'story', title: 'T', markdown: 'Tajné.' })
    const secretRun = await run()
    const openRun = await run({ sceneId: sceneB.id })

    const list = (await app.inject({ url: url('/generation/runs') })).json() as GenerationRun[]
    expect(list.map(r => r.id)).toEqual([openRun.runId, secretRun.runId])
    expect(list[0]).not.toHaveProperty('trace')
    const byScene = (await app.inject({ url: url(`/generation/runs?scene=${sceneB.id}`) })).json() as GenerationRun[]
    expect(byScene.map(r => r.id)).toEqual([openRun.runId])

    const hidden = (await app.inject({ url: url(`/generation/runs/${secretRun.runId}`) })).json() as GenerationRun
    expect(hidden.secret).toBe(true)
    expect(hidden).not.toHaveProperty('trace')
    expect(hidden).not.toHaveProperty('input')
    expect(hidden).not.toHaveProperty('output')
    const revealed = (await app.inject({ url: url(`/generation/runs/${secretRun.runId}?reveal=1`) })).json() as GenerationRun
    expect(revealed.trace!.memory).toHaveLength(1)
    const open = (await app.inject({ url: url(`/generation/runs/${openRun.runId}`) })).json() as GenerationRun
    expect(open.trace).toBeDefined()

    expect((await app.inject({ url: url('/generation/runs/gen_neni') })).statusCode).toBe(404)
  })

  it('náhled kontextu: výstup účinného builderu bez volání AI; tajný jen s reveal', async () => {
    const preview = (body: object) => app.inject({ method: 'POST', url: url('/generation/context-preview'), payload: body })
    const fetch = mockAi()
    const none = (await preview({ sceneId: sceneA.id })).json()
    expect(none).toMatchObject({ builderId: null, sections: [], secret: false, hidden: false, budgetTokens: 1000 })

    await saveAi({ contextBuilder: 'ctx-a' })
    await host.update(G, 'ctx-a', { enabled: true })
    const open = (await preview({ sceneId: sceneA.id })).json()
    expect(open).toMatchObject({ builderId: 'ctx-a', sections: [{ id: 'prev', markdown: 'Hrdina utekl z hřbitova.' }], sources: [{ label: 'Scéna 1' }], hidden: false })
    expect(open.tokens).toBeGreaterThan(0)
    expect(buildA.mock.calls[0]![0]).toMatchObject({ consumer: { moduleId: 'core', generatorId: 'context-preview' }, scene: { id: sceneA.id } })

    const secretContext = { sections: [{ id: 'secrets', title: 'Co ví jen vypravěč', markdown: 'Hlídač je ghúl.' }], sources: [], secret: true }
    buildA.mockResolvedValueOnce(secretContext as never).mockResolvedValueOnce(secretContext as never)
    const hidden = await preview({ sceneId: sceneA.id })
    expect(hidden.json()).toMatchObject({ secret: true, hidden: true, sections: [] })
    expect(hidden.body).not.toContain('ghúl')
    expect((await preview({ sceneId: sceneA.id, reveal: true })).json()).toMatchObject({ hidden: false, sections: [{ markdown: 'Hlídač je ghúl.' }] })

    expect((await preview({ sceneId: 'scn_neni' })).statusCode).toBe(404)
    expect(fetch).not.toHaveBeenCalled()
    expect(await generation.listRuns(await generation.gameId(G), { limit: 10 })).toEqual([])
  })

  it('paměť: obsah jen u odkrytých; reveal vrátí celou položku; delete smaže kteroukoli', async () => {
    const item = await genCtx.memory.add(G, sceneA.id, { generatorId: 'story', title: 'Sklad', markdown: 'Prázdný.', data: { roll: 17 } })
    const list = (await app.inject({ url: url(`/scenes/${sceneA.id}/memory`) })).json()
    expect(list).toEqual([expect.objectContaining({ id: item.id, title: 'Sklad', revealed: false })])
    expect(list[0]).not.toHaveProperty('markdown')
    expect(list[0]).not.toHaveProperty('data')

    const revealed = await app.inject({ method: 'POST', url: url(`/scenes/${sceneA.id}/memory/${item.id}/reveal`) })
    expect(revealed.json()).toMatchObject({ id: item.id, revealed: true, markdown: 'Prázdný.', data: { roll: 17 } })
    expect((await app.inject({ url: url(`/scenes/${sceneA.id}/memory`) })).json()[0]).toMatchObject({ markdown: 'Prázdný.' })

    expect((await app.inject({ method: 'POST', url: url(`/scenes/${sceneB.id}/memory/${item.id}/reveal`) })).statusCode).toBe(404)
    expect((await app.inject({ method: 'DELETE', url: url(`/scenes/${sceneA.id}/memory/${item.id}`) })).statusCode).toBe(204)
    expect((await app.inject({ method: 'DELETE', url: url(`/scenes/${sceneA.id}/memory/${item.id}`) })).statusCode).toBe(404)
  })
})

describe('AI prózy – stopa běhu', () => {
  const proseConfig = async () => {
    const promptPath = path.join(tmp, 'prose-prompt.md')
    await fs.writeFile(promptPath, 'Jsi spisovatel.')
    return { ...config, ai: { ...config.ai, prosePromptPath: promptPath, proseRewritePromptPath: promptPath, transcriptTokens: 1000 } } as unknown as Config
  }

  it('uloží běh jádra se zprávami, odpovědí a tokeny; vrátí jeho id', async () => {
    mockAi('Dveře se otevřely.')
    const result = await runProseAi(storage, generation, await proseConfig(), G, sceneB.id, { mode: 'continue', prompt: 'Někdo vejde.' }, log)
    expect(result.text).toBe('Dveře se otevřely.')
    const stored = await runOf(result.runId)
    expect(stored).toMatchObject({ status: 'ok', moduleId: 'core', generatorId: 'prose-continue', sceneId: sceneB.id, output: { text: 'Dveře se otevřely.' } })
    expect(stored.trace).toMatchObject({ ai: { usage: 'prose-adult', provider: 'venice' }, responseText: 'Dveře se otevřely.', tokens: { prompt: 10, completion: 5 } })
    expect(stored.trace!.messages[0]).toEqual({ role: 'system', content: 'Jsi spisovatel.' })
    expect(stored.trace!.messages[1]!.content).toContain('## Pokyn autora\nNěkdo vejde.')
  })

  it('AI se řídí příznakem scény: po odznačení 🔞 píše prózu AI pro běžné scény', async () => {
    mockAi('Dveře se otevřely.')
    await storage.updateScene(G, sceneB.id, { title: sceneB.title, adult: false })
    const result = await runProseAi(storage, generation, await proseConfig(), G, sceneB.id, { mode: 'continue', prompt: 'Dál.' }, log)
    expect((await runOf(result.runId)).trace!.ai).toMatchObject({ usage: 'prose', provider: 'openrouter', name: 'AI s restrikcemi' })
  })

  it('postavy scény pošle jen se zaškrtnutím a jen když ve scéně nějaké jsou', async () => {
    await storage.createCharacter(G, { firstName: 'Klára', lastName: 'Nová', nickname: 'Klára', notes: 'Mladá zlodějka.', player: true })
    await storage.createCharacter(G, { firstName: 'Cizinec', lastName: '', nickname: 'Cizinec' })
    const cfg = await proseConfig()
    const userMessage = async (characters?: boolean) => {
      mockAi('Text.')
      const result = await runProseAi(storage, generation, cfg, G, sceneB.id, { mode: 'continue', prompt: 'Dál.', characters }, log)
      vi.restoreAllMocks()
      return (await runOf(result.runId)).trace!.messages[1]!.content
    }

    // Scéna bez postav: nic, ani se zaškrtnutím
    expect(await userMessage(true)).not.toContain('## Postavy ve scéně')

    await storage.updateScene(G, sceneB.id, { title: sceneB.title, characters: ['Klára Nová', 'Cizinec'] })
    const withCharacters = await userMessage(true)
    expect(withCharacters).toContain('## Postavy ve scéně\n### Klára (Klára Nová) – postava hráče\nMladá zlodějka.\n### Cizinec')
    expect(await userMessage(false)).not.toContain('## Postavy ve scéně')
    expect(await userMessage(undefined)).not.toContain('## Postavy ve scéně')
  })

  it('neúspěšné volání AI uloží běh s chybou a chybu pošle dál', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('Chyba providera', { status: 500 }))
    await expect(runProseAi(storage, generation, await proseConfig(), G, sceneB.id, { mode: 'continue', prompt: 'Něco.' }, log)).rejects.toThrow()
    const [last] = await generation.listRuns(await generation.gameId(G), { sceneId: sceneB.id, limit: 1 })
    expect(last).toMatchObject({ status: 'error', moduleId: 'core', generatorId: 'prose-continue' })
  })
})
