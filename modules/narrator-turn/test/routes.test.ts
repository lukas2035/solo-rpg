import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify'
import { defaultGameAiConfig, type SceneMeta } from '@solo-rpg/shared'
import type { ContextRequest, ServerModule } from '@solo-rpg/module-sdk/server'
// Výjimka §3.4 pravidlo 6: testy modulu smějí sáhnout do jádra, aby ho spustily nad skutečným Postgresem
import type { Config } from '../../../solo-rpg-be/src/config.js'
import { loadConfig } from '../../../solo-rpg-be/src/config.js'
import { ModuleHost } from '../../../solo-rpg-be/src/moduleHost/host.js'
import { registerModuleRoutes } from '../../../solo-rpg-be/src/moduleHost/routes.js'
import { sendError } from '../../../solo-rpg-be/src/routes/games.js'
import { FsAssetStore } from '../../../solo-rpg-be/src/storage/AssetStore.js'
import { openDatabase, type Database } from '../../../solo-rpg-be/src/storage/db.js'
import { GenerationRepository } from '../../../solo-rpg-be/src/storage/GenerationRepository.js'
import { newPrefixedId } from '../../../solo-rpg-be/src/storage/ids.js'
import { ModuleRepository } from '../../../solo-rpg-be/src/storage/ModuleRepository.js'
import { PostgresProvider } from '../../../solo-rpg-be/src/storage/PostgresProvider.js'
import { MODULE_ID, NO_NARRATOR_MESSAGE, type TurnState } from '../shared/index.js'
import narratorTurn from '../server/index.js'

const log = { warn() {}, info() {}, error() {}, debug() {}, trace() {}, fatal() {}, child: () => log } as unknown as FastifyBaseLogger
const DATABASE_URL = loadConfig().databaseUrl
const PREFIX = 'Test tah vypravece '

const REPLY = ['Morrigan: Za rohem se něco pohnulo.', 'Hrobník: Kdo tam?', 'Farář: Pomoc!'].join('\n')
const SECRET = 'Hrobník Josef je upír a čeká na půlnoc.'

const build = vi.fn(async (_request: ContextRequest) => ({
  sections: [{ id: 'prev', title: 'Minulá scéna', markdown: 'Hrdinové utekli z vesnice.' }],
  sources: [],
}))
const contextBuilder: ServerModule = {
  manifest: { id: 'ctx-a', name: 'ctx-a', description: '', icon: '🧩', contextBuilder: { label: 'ctx-a', hint: '' } },
  contextBuilder: { build },
}

const config = {
  dataDir: path.join(os.tmpdir(), 'solo-rpg-narrator-turn-test'),
  ai: {
    providers: { openrouter: { apiKey: 'or-key' }, mistral: { apiKey: null }, venice: { apiKey: 'venice-key' } },
    maxTokens: 100,
    temperature: 0.5,
    contextTokens: 1000,
    generationRunsKept: 200,
  },
} as unknown as Config

let database: Database
let tmp: string
let storage: PostgresProvider
let generation: GenerationRepository
let host: ModuleHost
let app: FastifyInstance
let G: string
let play: SceneMeta
let silent: SceneMeta
let prose: SceneMeta
let counter = 0

/** Stub AI: odpovědi postupně podle pořadí volání, poslední se opakuje */
const mockAi = (...contents: string[]) => {
  let call = 0
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
    const content = contents[Math.min(call++, contents.length - 1)]
    return new Response(JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 5 } }), { status: 200 })
  })
}

const url = (scene: SceneMeta, action = '') => `/api/games/${encodeURIComponent(G)}/modules/${MODULE_ID}/scenes/${scene.id}${action ? `/${action}` : ''}`
const post = (scene: SceneMeta, action: string, payload: object = {}) => app.inject({ method: 'POST', url: url(scene, action), payload })
const stateOf = async (scene: SceneMeta) => (await app.inject({ method: 'GET', url: url(scene) })).json<TurnState>()
const turn = async (scene: SceneMeta, prompt = '') => {
  const res = await post(scene, 'turn', { prompt })
  expect(res.statusCode).toBe(200)
  const state = res.json<TurnState>()
  expect(state.draft).not.toBeNull()
  return state.draft!
}
const runOf = async (runId: string) => (await generation.getRun(await generation.gameId(G), runId))!
const userMessage = async (runId: string) => (await runOf(runId)).trace!.messages[1].content
const systemMessage = async (runId: string) => (await runOf(runId)).trace!.messages[0].content

beforeAll(async () => {
  database = await openDatabase(DATABASE_URL)
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'solo-rpg-narrator-turn-'))
  storage = new PostgresProvider(database.db, new FsAssetStore(path.join(tmp, 'assets')))
  generation = new GenerationRepository(database.db, name => storage.getGameRow(name))
  host = new ModuleHost([narratorTurn, contextBuilder], {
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
  G = `${PREFIX}${Date.now()} ${++counter}`
  await storage.createGame(G)
  await host.update(G, MODULE_ID, { enabled: true })
  const klara = await storage.createCharacter(G, { firstName: 'Klára', lastName: 'Nová', nickname: 'Klára', notes: 'Mladá kněžka.' })
  const josef = await storage.createCharacter(G, { firstName: 'Josef', lastName: 'Hrobník', nickname: 'Hrobník' })
  await storage.createNarrator(G, { name: 'Morrigan', aiPrompt: 'Mluv temně a úsporně.' })
  await storage.createLocation(G, { title: 'Hřbitov', type: 'landmark', description: 'Starý hřbitov za vsí.', secrets: 'Pod kaplí je krypta.' })
  play = await storage.createScene(G, {
    title: 'Noc na hřbitově',
    mode: 'play',
    location: 'Hřbitov',
    narrator: 'Morrigan',
    aiPrompt: 'Hororová scéna, pomalé tempo.',
    description: 'Postavy hledají ztracený hrob.',
    characters: [klara.name, josef.name],
    aiCharacters: [josef.name],
  })
  silent = await storage.createScene(G, { title: 'Bez vypravěče', mode: 'play', narrator: null, characters: [klara.name] })
  prose = await storage.createScene(G, { title: 'Ráno', mode: 'prose', narrator: 'Morrigan' })
  build.mockClear()
})

afterEach(() => {
  vi.restoreAllMocks()
})

afterAll(async () => {
  await app?.close()
  for (const g of await storage.listGames()) if (g.name.startsWith(PREFIX)) await storage.deleteGame(g.name)
  await database.close()
  await fs.rm(tmp, { recursive: true, force: true })
})

describe('tah vypravěče', () => {
  it('scéna bez vypravěče: srozumitelná chyba, AI se nevolá', async () => {
    const fetch = mockAi(REPLY)
    const res = await post(silent, 'turn')
    expect(res.statusCode).toBe(400)
    expect(res.json<{ error: string }>().error).toBe(NO_NARRATOR_MESSAGE)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('jen v hrané scéně', async () => {
    mockAi(REPLY)
    expect((await post(prose, 'turn')).statusCode).toBe(400)
  })

  it('uloží návrh s replikami; GET ho vrátí; scénu nemění', async () => {
    mockAi(REPLY)
    const draft = await turn(play, 'Podívám se za roh.')
    expect(draft).toMatchObject({
      prompt: 'Podívám se za roh.',
      entries: [
        { character: null, text: 'Za rohem se něco pohnulo.' },
        { character: 'Josef Hrobník', text: 'Kdo tam?' },
        { character: null, text: 'Farář: Pomoc!' },
      ],
    })
    expect(await stateOf(play)).toEqual({ draft, rejectedReasons: [] })
    expect(await storage.getSceneEntries(G, play.id)).toEqual([])
    const run = await runOf(draft.runId)
    expect(run).toMatchObject({ status: 'ok', generatorId: 'turn', secret: false, input: { prompt: 'Podívám se za roh.', rejectedReasons: [] } })
    expect(run.trace!.ai!.usage).toBe('turn')
  })

  it('zprávy obsahují zadání kampaně a scény, kontext, skrytou paměť a průběh; běh s pamětí je tajný', async () => {
    mockAi(REPLY)
    await host.update(G, 'ctx-a', { enabled: true })
    await storage.saveGameAi(G, { ...defaultGameAiConfig(), generationBrief: 'Temná fantasy ve vsi.', contextBuilder: 'ctx-a' })
    const gameId = await generation.gameId(G)
    await generation.addMemory({ id: newPrefixedId('mem'), gameId, sceneId: play.id, moduleId: 'scene-opening', generatorId: 'opening', runId: null, title: 'Tajné pozadí scény', markdown: SECRET, data: null })
    await storage.saveSceneEntries(G, play.id, [{ id: 'e1', characterName: 'Klára Nová', narratorName: null, text: 'Podívám se za roh.', timestamp: 1 }])

    const draft = await turn(play)
    expect(build).toHaveBeenCalledOnce()
    const run = await runOf(draft.runId)
    expect(run.secret).toBe(true)
    const user = run.trace!.messages[1].content
    expect(user).toContain('Temná fantasy ve vsi.')
    expect(user).toContain('## Zadání scény\nHororová scéna, pomalé tempo.')
    expect(user).toContain('Hrdinové utekli z vesnice.')
    expect(user).toContain('## Co ví jen vypravěč')
    expect(user).toContain(SECRET)
    expect(user).toContain('Podívám se za roh.')
    expect(user).not.toContain('## Pokyny vypravěče')
    expect(user).not.toContain('Mluv temně a úsporně.')
    expect(user).toContain('## Postavy hrané AI (za ty mluvíš a jednáš ty)\n- **Hrobník (Josef Hrobník)**')
    expect(user).not.toContain('Pod kaplí je krypta.')
  })

  it('odmítnutí s důvodem: důvod jde do dalšího běhu; přijetí návrh i důvody smaže', async () => {
    mockAi(REPLY)
    const first = await turn(play)
    const rejected = await post(play, 'reject', { runId: first.runId, reason: '  Hrobník nesmí mluvit.  ' })
    expect(rejected.statusCode).toBe(200)
    expect(rejected.json<TurnState>()).toEqual({ draft: null, rejectedReasons: ['Hrobník nesmí mluvit.'] })

    const second = await turn(play)
    expect(await userMessage(second.runId)).toContain('- Hrobník nesmí mluvit.')
    expect((await runOf(second.runId)).input).toMatchObject({ rejectedReasons: ['Hrobník nesmí mluvit.'] })

    expect((await post(play, 'accept', { runId: first.runId })).json<TurnState>().draft?.runId).toBe(second.runId)
    expect((await post(play, 'accept', { runId: second.runId })).json<TurnState>()).toEqual({ draft: null, rejectedReasons: [] })
    expect((await post(play, 'accept', { runId: second.runId })).statusCode).toBe(200)
  })

  it('odmítnutí bez důvodu nic neuloží; neplatný návrh odmítnout nejde', async () => {
    mockAi(REPLY)
    const first = await turn(play)
    const second = await turn(play)
    expect((await post(play, 'reject', { runId: first.runId, reason: 'staré' })).statusCode).toBe(400)
    expect((await post(play, 'reject', { runId: second.runId })).json<TurnState>()).toEqual({ draft: null, rejectedReasons: [] })
    expect((await post(play, 'reject', { runId: second.runId })).statusCode).toBe(400)
  })

  it('drží jen posledních 5 důvodů; vymazání důvodů', async () => {
    mockAi(REPLY)
    for (let i = 1; i <= 6; i++) {
      const draft = await turn(play)
      await post(play, 'reject', { runId: draft.runId, reason: `Důvod ${i}` })
    }
    expect((await stateOf(play)).rejectedReasons).toEqual(['Důvod 2', 'Důvod 3', 'Důvod 4', 'Důvod 5', 'Důvod 6'])
    const cleared = await app.inject({ method: 'DELETE', url: url(play, 'reasons') })
    expect(cleared.json<TurnState>()).toEqual({ draft: null, rejectedReasons: [] })
  })

  it('nastavení modulu: pravidla, délka a doplněk promptu', async () => {
    mockAi(REPLY)
    const plain = await turn(play)
    expect(await systemMessage(plain.runId)).not.toContain('## Doplněk promptu')
    expect(await userMessage(plain.runId)).toContain('3–8 řádků')

    await host.update(G, MODULE_ID, { settings: { rules: true, length: 'short', extraPrompt: 'Piš v přítomném čase.' } })
    const tuned = await turn(play)
    const system = await systemMessage(tuned.runId)
    expect(system).toContain('## Herní pravidla pod příběhem')
    expect(system).toContain('## Doplněk promptu\nPiš v přítomném čase.')
    expect(await userMessage(tuned.runId)).toContain('1–3 řádky')
  })

  it('nečitelná odpověď: chyba, běh je zamítnutý a návrh nevznikne', async () => {
    mockAi('```\n```')
    const res = await post(play, 'turn')
    expect(res.statusCode).toBeGreaterThanOrEqual(400)
    expect(await stateOf(play)).toEqual({ draft: null, rejectedReasons: [] })
    const runs = await generation.listRuns(await generation.gameId(G), { sceneId: play.id, limit: 5 })
    expect(runs.map(r => r.status)).toEqual(['rejected'])
  })
})
