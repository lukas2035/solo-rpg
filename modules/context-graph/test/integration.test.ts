import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { FastifyBaseLogger } from 'fastify'
import { defaultGameAiConfig, type GraphOrigin } from '@solo-rpg/shared'
import type { ModuleServerContext, ServerModule } from '@solo-rpg/module-sdk/server'
// Výjimka §3.4 pravidlo 6: testy modulu smějí sáhnout do jádra, aby ho spustily nad skutečným Postgresem
import type { Config } from '../../../solo-rpg-be/src/config.js'
import { loadConfig } from '../../../solo-rpg-be/src/config.js'
import { ModuleHost } from '../../../solo-rpg-be/src/moduleHost/host.js'
import { FsAssetStore } from '../../../solo-rpg-be/src/storage/AssetStore.js'
import { openDatabase, type Database } from '../../../solo-rpg-be/src/storage/db.js'
import { GenerationRepository } from '../../../solo-rpg-be/src/storage/GenerationRepository.js'
import { ModuleRepository } from '../../../solo-rpg-be/src/storage/ModuleRepository.js'
import { PostgresProvider } from '../../../solo-rpg-be/src/storage/PostgresProvider.js'
import { MODULE_ID } from '../shared/index.js'
import contextGraph from '../server/index.js'

const log = { warn() {}, info() {}, error() {}, debug() {}, trace() {}, fatal() {}, child: () => log } as unknown as FastifyBaseLogger
const PREFIX = 'Test kontext z grafu '
const PLAYER: GraphOrigin = { by: 'player' }
const config = {
  dataDir: path.join(os.tmpdir(), 'solo-rpg-context-graph-test'),
  ai: {
    providers: { openrouter: { apiKey: 'or-key' }, mistral: { apiKey: null }, venice: { apiKey: 'venice-key' } },
    maxTokens: 100,
    temperature: 0.5,
    contextTokens: 2000,
    generationRunsKept: 200,
  },
} as unknown as Config

/** Falešný generátor – jen aby šel spustit běh s kontextem */
let fakeCtx: ModuleServerContext | null = null
const fakeGenerator: ServerModule = {
  manifest: {
    id: 'fake-gen',
    name: 'fake-gen',
    description: '',
    icon: '🧪',
    aiUsages: [{ key: 'gen', label: 'gen', hint: '', fallback: 'summary' }],
    generators: [{ id: 'gen', label: 'gen', icon: '🧪', hint: '', sceneModes: ['play', 'prose'], aiUsage: 'gen' }],
  },
  setup(ctx) {
    fakeCtx = ctx
  },
}

let database: Database
let tmp: string
let storage: PostgresProvider
let generation: GenerationRepository
let host: ModuleHost

beforeAll(async () => {
  database = await openDatabase(loadConfig().databaseUrl)
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'solo-rpg-context-graph-'))
  storage = new PostgresProvider(database.db, new FsAssetStore(path.join(tmp, 'assets')))
  generation = new GenerationRepository(database.db, name => storage.getGameRow(name))
  host = new ModuleHost([contextGraph, fakeGenerator], {
    storage,
    repo: new ModuleRepository(database.db, name => storage.getGameRow(name)),
    generation,
    config,
    log,
  })
  await host.setup()
})

afterEach(() => {
  vi.restoreAllMocks()
})

afterAll(async () => {
  for (const g of await storage.listGames()) if (g.name.startsWith(PREFIX)) await storage.deleteGame(g.name)
  await database.close()
  await fs.rm(tmp, { recursive: true, force: true })
})

describe('context-graph jako sestavovač kampaně', () => {
  it('dodá kontext z grafu běhu generátoru; tajemství označí běh jako tajný', async () => {
    const G = `${PREFIX}${Date.now()}`
    await storage.createGame(G)
    await host.update(G, MODULE_ID, { enabled: true })
    await host.update(G, 'fake-gen', { enabled: true })
    await storage.saveGameAi(G, { ...defaultGameAiConfig(), contextBuilder: MODULE_ID })
    const stl = (await storage.createGraphEntity(G, { kind: 'storyline', name: 'Noční sklady', state: 'Marek vyšetřuje sklady.' }, PLAYER)).entityId!
    const hlidac = (await storage.createGraphEntity(G, { kind: 'character', name: 'Hlídač', state: 'Hlídá vrata.', secret: 'Je ghúl.' }, PLAYER)).entityId!
    await storage.setGraphLink(G, stl, hlidac, { note: 'hlídá sklady' }, PLAYER)
    const first = await storage.createScene(G, { title: 'Příjezd', storylineId: stl, summary: 'Marek přijel ke skladům.' })
    const scene = await storage.createScene(G, { title: 'Noc', storylineId: stl })
    expect(first.storylineId).toBe(stl)

    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response(JSON.stringify({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 5 } }), { status: 200 }),
    )
    const { runId } = await fakeCtx!.generation.run({
      game: G,
      sceneId: scene.id,
      generatorId: 'gen',
      input: {},
      buildMessages: material => [{ role: 'user', content: material.contextMarkdown }],
      parse: result => result.content,
    })
    const sent = JSON.parse(fetch.mock.calls[0][1]!.body as string).messages[0].content as string
    expect(sent).toContain('### Dějová linka: Noční sklady\nMarek vyšetřuje sklady.')
    expect(sent).toContain('- **Hlídač** (postava) – hlídá sklady. Stav: Hlídá vrata.')
    expect(sent).toContain('- **Příjezd**: Marek přijel ke skladům.')
    expect(sent).toContain('- **Hlídač**: Je ghúl.')
    const run = await generation.getRun(await generation.gameId(G), runId)
    expect(run).toMatchObject({ secret: true, status: 'ok' })
    expect(run!.trace!.context.builderId).toBe(MODULE_ID)
  })
})
