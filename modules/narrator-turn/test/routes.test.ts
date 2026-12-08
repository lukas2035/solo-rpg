import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify'
import { defaultGameAiConfig, type SceneMeta, type StoryEntry } from '@solo-rpg/shared'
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
import { MODULE_ID, NO_NARRATOR_MESSAGE, type RegenerateResponse, type TurnResponse, type TurnState } from '../shared/index.js'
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
let modules: ModuleRepository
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
  return res.json<TurnResponse>()
}
const entry = (id: string, characterName: string | null, text: string): StoryEntry =>
  ({ id, characterName, narratorName: characterName ? null : 'Morrigan', text, timestamp: 1 }) as StoryEntry
const runOf = async (runId: string) => (await generation.getRun(await generation.gameId(G), runId))!
const userMessage = async (runId: string) => (await runOf(runId)).trace!.messages[1].content
const systemMessage = async (runId: string) => (await runOf(runId)).trace!.messages[0].content

beforeAll(async () => {
  database = await openDatabase(DATABASE_URL)
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'solo-rpg-narrator-turn-'))
  storage = new PostgresProvider(database.db, new FsAssetStore(path.join(tmp, 'assets')))
  generation = new GenerationRepository(database.db, name => storage.getGameRow(name))
  modules = new ModuleRepository(database.db, name => storage.getGameRow(name))
  host = new ModuleHost([narratorTurn, contextBuilder], {
    storage,
    repo: modules,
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

  it('vrátí repliky tahu; scénu ani stav nemění (vkládá klient)', async () => {
    mockAi(REPLY)
    const result = await turn(play, 'Podívám se za roh.')
    expect(result.entries).toEqual([
      { character: null, text: 'Za rohem se něco pohnulo.' },
      { character: 'Josef Hrobník', text: 'Kdo tam?' },
      { character: null, text: 'Farář: Pomoc!' },
    ])
    expect(await stateOf(play)).toEqual({ written: [] })
    expect(await storage.getSceneEntries(G, play.id)).toEqual([])
    const run = await runOf(result.runId)
    expect(run).toMatchObject({ status: 'ok', generatorId: 'turn', secret: false, input: { prompt: 'Podívám se za roh.' } })
    expect(run.trace!.ai!.usage).toBe('turn')
  })

  it('zprávy obsahují zadání kampaně a scény, kontext, skrytou paměť a průběh; běh s pamětí je tajný', async () => {
    mockAi(REPLY)
    await host.update(G, 'ctx-a', { enabled: true })
    await storage.saveGameAi(G, { ...defaultGameAiConfig(), generationBrief: 'Temná fantasy ve vsi.', contextBuilder: 'ctx-a' })
    const gameId = await generation.gameId(G)
    await generation.addMemory({ id: newPrefixedId('mem'), gameId, sceneId: play.id, moduleId: 'scene-opening', generatorId: 'opening', runId: null, title: 'Tajné pozadí scény', markdown: SECRET, data: null })
    await storage.saveSceneEntries(G, play.id, [{ id: 'e1', characterName: 'Klára Nová', narratorName: null, text: 'Podívám se za roh.', timestamp: 1 }])

    const { runId } = await turn(play)
    expect(build).toHaveBeenCalledOnce()
    const run = await runOf(runId)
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

  it('nečitelná odpověď: chyba, běh je zamítnutý a stav beze změny', async () => {
    mockAi('```\n```')
    const res = await post(play, 'turn')
    expect(res.statusCode).toBeGreaterThanOrEqual(400)
    expect(await stateOf(play)).toEqual({ written: [] })
    const runs = await generation.listRuns(await generation.gameId(G), { sceneId: play.id, limit: 5 })
    expect(runs.map(r => r.status)).toEqual(['rejected'])
  })
})

describe('repliky napsané tahem a přegenerování', () => {
  /** Tah vložený do scény tak, jak to dělá klient: před ním replika hráče, za ním další */
  const writtenTurn = async (prompt = '') => {
    const { runId, entries } = await turn(play, prompt)
    await storage.saveSceneEntries(G, play.id, [
      entry('p1', 'Klára Nová', 'Podívám se za roh.'),
      ...entries.map((e, i) => entry(`t${i}`, e.character, e.text)),
      entry('p2', 'Klára Nová', 'Utíkám pryč.'),
    ])
    const res = await post(play, 'written', { runId, entryIds: ['t0', 't1', 't2'] })
    expect(res.statusCode).toBe(200)
    return runId
  }

  it('written si zapamatuje repliky tahu; repliky smazané ze scény zapomene', async () => {
    mockAi(REPLY)
    const first = await writtenTurn()
    expect(await stateOf(play)).toEqual({ written: ['t0', 't1', 't2'].map(entryId => ({ entryId, runId: first })) })

    const second = (await turn(play)).runId
    await storage.saveSceneEntries(G, play.id, [entry('t0', null, 'Za rohem se něco pohnulo.'), entry('n1', null, 'Nový tah.')])
    const res = await post(play, 'written', { runId: second, entryIds: ['n1'] })
    expect(res.json<TurnState>()).toEqual({ written: [{ entryId: 't0', runId: first }, { entryId: 'n1', runId: second }] })
  })

  it('written: neznámý běh, běh jiné scény nebo prázdný seznam → 400', async () => {
    mockAi(REPLY)
    expect((await post(play, 'written', { runId: 'run_neni', entryIds: ['x'] })).statusCode).toBe(400)
    const other = await storage.createScene(G, { title: 'Jinde', mode: 'play', narrator: 'Morrigan', characters: ['Klára Nová'] })
    const { runId } = await turn(other)
    expect((await post(play, 'written', { runId, entryIds: ['x'] })).statusCode).toBe(400)
    expect((await post(other, 'written', { runId, entryIds: [] })).statusCode).toBe(400)
    expect(await stateOf(play)).toEqual({ written: [] })
  })

  it('přegeneruje repliku: AI dostane scénu jen po ni, původní znění a pokyn; vrátí text mluvčího', async () => {
    mockAi(REPLY, 'Morrigan: Tma houstne.\nHrobník: Ukaž se, nebo střelím!')
    const first = await writtenTurn('Podívám se za roh.')

    const res = await post(play, 'regenerate', { entryId: 't1', instruction: '  Ať je nepřátelský.  ' })
    expect(res.statusCode).toBe(200)
    const { runId, text } = res.json<RegenerateResponse>()
    expect(text).toBe('Ukaž se, nebo střelím!')

    const run = await runOf(runId)
    expect(run).toMatchObject({
      status: 'ok',
      generatorId: 'turn',
      parentRunId: first,
      input: { prompt: 'Podívám se za roh.', regenerate: { entryId: 't1', instruction: 'Ať je nepřátelský.', original: 'Kdo tam?' } },
    })
    const user = run.trace!.messages[1].content
    const [transcript, task] = user.split('## Úkol')
    expect(transcript).toContain('Za rohem se něco pohnulo.')
    expect(transcript).not.toContain('Utíkám pryč.')
    expect(transcript).not.toContain('Farář: Pomoc!')
    expect(transcript).toContain('## Pokyn hráče pro tento krok')
    expect(task).toContain('mluvčího `Hrobník`')
    expect(task).toContain('\n\nKdo tam?\n\n')
    expect(task).toContain('Ať je nepřátelský.')

    // Scénu mění klient; modul si u repliky pamatuje nový běh
    expect(await storage.getSceneEntries(G, play.id)).toContainEqual(expect.objectContaining({ id: 't1', text: 'Kdo tam?' }))
    expect((await stateOf(play)).written).toEqual([
      { entryId: 't0', runId: first },
      { entryId: 't1', runId },
      { entryId: 't2', runId: first },
    ])
  })

  it('přegenerování repliky vypravěče: mluvčí je vypravěč kampaně', async () => {
    mockAi(REPLY, 'Vypravěč: Ze tmy vystoupí stín.')
    await writtenTurn()
    const res = await post(play, 'regenerate', { entryId: 't0' })
    expect(res.json<RegenerateResponse>().text).toBe('Ze tmy vystoupí stín.')
    const task = (await userMessage(res.json<RegenerateResponse>().runId)).split('## Úkol')[1]
    expect(task).toContain('mluvčího `Vypravěč`')
    expect(task).toContain('Napiš ji jinak.')
  })

  it('replika nenapsaná tahem nebo smazaná ze scény: 400, AI se nevolá', async () => {
    const fetch = mockAi(REPLY)
    await writtenTurn()
    await storage.saveSceneEntries(G, play.id, [entry('p1', 'Klára Nová', 'Podívám se za roh.'), entry('t0', null, 'Za rohem se něco pohnulo.')])
    fetch.mockClear()
    expect((await post(play, 'regenerate', { entryId: 'p1' })).statusCode).toBe(400)
    expect((await post(play, 'regenerate', { entryId: 't1' })).statusCode).toBe(400)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('stav ve staré podobě (v1: návrh a důvody) se převede na prázdný seznam', async () => {
    const gameId = await modules.gameId(G)
    await modules.setData(gameId, MODULE_ID, 'turn', play.id, { draft: null, rejectedReasons: ['Staré.'] }, 1)
    expect(await stateOf(play)).toEqual({ written: [] })
  })
})

describe('postavy hrané AI', () => {
  it('označí postavy scény jako hrané AI; dosavadní zůstanou', async () => {
    const scene = await storage.createScene(G, { title: 'Bez AI postav', mode: 'play', narrator: 'Morrigan', characters: ['Klára Nová', 'Josef Hrobník'], aiCharacters: [] })
    const res = await post(scene, 'ai-characters', { characters: ['Klára Nová'] })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ aiCharacters: ['Klára Nová'] })

    const again = await post(scene, 'ai-characters', { characters: ['Josef Hrobník', 'Klára Nová'] })
    expect(new Set(again.json<{ aiCharacters: string[] }>().aiCharacters)).toEqual(new Set(['Klára Nová', 'Josef Hrobník']))
    const saved = (await storage.listScenes(G)).find(s => s.id === scene.id)!
    expect(new Set(saved.aiCharacters)).toEqual(new Set(['Klára Nová', 'Josef Hrobník']))
    expect(saved).toMatchObject({ title: 'Bez AI postav', narrator: 'Morrigan', characters: ['Klára Nová', 'Josef Hrobník'] })
  })

  it('postava mimo scénu nebo prázdný výběr: 400, scéna beze změny', async () => {
    expect((await post(silent, 'ai-characters', { characters: ['Josef Hrobník'] })).statusCode).toBe(400)
    expect((await post(silent, 'ai-characters', { characters: [] })).statusCode).toBe(400)
    expect((await storage.listScenes(G)).find(s => s.id === silent.id)!.aiCharacters).toEqual([])
  })
})
