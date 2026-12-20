import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify'
import type { ProseDoc, SceneMeta, SceneMemoryItem } from '@solo-rpg/shared'
// Výjimka §3.4 pravidlo 6: testy modulu smějí sáhnout do jádra, aby ho spustily nad skutečným Postgresem
import type { Config } from '../../../solo-rpg-be/src/config.js'
import { loadConfig } from '../../../solo-rpg-be/src/config.js'
import { ModuleHost } from '../../../solo-rpg-be/src/moduleHost/host.js'
import { registerModuleRoutes } from '../../../solo-rpg-be/src/moduleHost/routes.js'
import { sendError } from '../../../solo-rpg-be/src/routes/games.js'
import { FsAssetStore } from '../../../solo-rpg-be/src/storage/AssetStore.js'
import { openDatabase, type Database } from '../../../solo-rpg-be/src/storage/db.js'
import { GenerationRepository } from '../../../solo-rpg-be/src/storage/GenerationRepository.js'
import { ModuleRepository } from '../../../solo-rpg-be/src/storage/ModuleRepository.js'
import { PostgresProvider } from '../../../solo-rpg-be/src/storage/PostgresProvider.js'
import { MODULE_ID, type InterpretResponse, type RollResponse, type TableResponse } from '../shared/index.js'
import randomTable from '../server/index.js'

const log = { warn() {}, info() {}, error() {}, debug() {}, trace() {}, fatal() {}, child: () => log } as unknown as FastifyBaseLogger
const DATABASE_URL = loadConfig().databaseUrl
const PREFIX = 'Test nahodna tabulka '

const ROWS = Array.from({ length: 20 }, (_, i) => `Tajný řádek číslo ${i + 1}.`)
const SIX = ROWS.slice(0, 6)
const STORY = 'Klára opatrně zvedá víko truhly.'
const PROMPT = 'Co je v truhle v kryptě?'

const config = {
  dataDir: path.join(os.tmpdir(), 'solo-rpg-random-table-test'),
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
let other: SceneMeta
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

const url = (scene: SceneMeta, action: string) => `/api/games/${encodeURIComponent(G)}/modules/${MODULE_ID}/scenes/${scene.id}/${action}`
const post = (scene: SceneMeta, action: string, payload: object) => app.inject({ method: 'POST', url: url(scene, action), payload })
const makeTable = async (payload: Partial<{ prompt: string; size: number; hidden: boolean; fullScene: boolean }> = {}, scene = play) => {
  const res = await post(scene, 'table', { prompt: PROMPT, size: 20, hidden: false, ...payload })
  expect(res.statusCode).toBe(200)
  return { body: res.json<TableResponse>(), raw: res.body }
}
const roll = async (tableRunId: string, value: number | null, scene = play) => {
  const res = await post(scene, 'roll', { tableRunId, roll: value })
  expect(res.statusCode).toBe(200)
  return { body: res.json<RollResponse>(), raw: res.body }
}
const interpret = async (tableRunId: string, value: number | null, scene = play) => {
  const res = await post(scene, 'interpret', { tableRunId, roll: value })
  expect(res.statusCode).toBe(200)
  return res.json<InterpretResponse>()
}
const runOf = async (runId: string) => (await generation.getRun(await generation.gameId(G), runId))!
const memoryOf = async (scene: SceneMeta) => generation.listMemory(await generation.gameId(G), scene.id)

beforeAll(async () => {
  database = await openDatabase(DATABASE_URL)
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'solo-rpg-random-table-'))
  storage = new PostgresProvider(database.db, new FsAssetStore(path.join(tmp, 'assets')))
  generation = new GenerationRepository(database.db, name => storage.getGameRow(name))
  host = new ModuleHost([randomTable], {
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
  await storage.createLocation(G, { title: 'Krypta', state: 'Vlhká krypta pod kaplí.' })
  play = await storage.createScene(G, { title: 'V kryptě', mode: 'play', location: 'Krypta', description: 'Klára prohledává kryptu.', characters: [klara.name], aiCharacters: [] })
  other = await storage.createScene(G, { title: 'Jinde', mode: 'play' })
  prose = await storage.createScene(G, { title: 'Ráno', mode: 'prose' })
  await storage.saveSceneEntries(G, play.id, [{ id: 'e1', characterName: null, narratorName: 'Vypravěč', text: STORY, timestamp: 1 }])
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

describe('viditelná tabulka', () => {
  it('vrací řádky; vzniká bez skryté paměti, takže běh není tajný', async () => {
    const gameId = await generation.gameId(G)
    await generation.addMemory({ id: 'mem_cizi', gameId, sceneId: play.id, moduleId: 'jiny', generatorId: 'x', runId: null, title: 'Tajemství', markdown: 'Truhla je prokletá.', data: null })
    mockAi(`\`\`\`json\n${JSON.stringify(ROWS.map((r, i) => `${i + 1}. ${r}`))}\n\`\`\``)
    const { body } = await makeTable()
    expect(body).toMatchObject({ size: 20, hidden: false, rows: ROWS })
    const run = await runOf(body.runId)
    expect(run).toMatchObject({ secret: false, status: 'ok', generatorId: 'table', input: { prompt: PROMPT, size: 20, hidden: false, fullScene: false }, output: { rows: ROWS } })
    expect(run.trace!.memory).toEqual([])
    const user = run.trace!.messages[1].content
    expect(user).not.toContain('Truhla je prokletá.')
    expect(user).toContain(STORY)
    expect(user).toContain(`## Otázka\n${PROMPT}`)
    expect(user).toContain('Tabulku uvidí hráč')
  })

  it('ruční hod vrátí řádek; hod 🎲 padne v rozsahu; nic se neukládá do paměti', async () => {
    mockAi(JSON.stringify(SIX))
    const { body } = await makeTable({ size: 6 })
    expect((await roll(body.runId, 3)).body).toEqual({ roll: 3, row: SIX[2], memoryItemId: null })
    for (let i = 0; i < 10; i++) {
      const { body: rolled } = await roll(body.runId, null)
      expect(rolled.roll).toBeGreaterThanOrEqual(1)
      expect(rolled.roll).toBeLessThanOrEqual(6)
      expect(rolled.row).toBe(SIX[rolled.roll! - 1])
    }
    expect(await memoryOf(play)).toEqual([])
  })

  it('výklad navazuje na tabulku a dostane padlý řádek', async () => {
    mockAi(JSON.stringify(ROWS), 'Ve truhle leží zaprášená kniha.')
    const { body } = await makeTable()
    const result = await interpret(body.runId, 5)
    expect(result.text).toBe('Ve truhle leží zaprášená kniha.')
    const run = await runOf(result.runId)
    expect(run).toMatchObject({ parentRunId: body.runId, generatorId: 'interpret', secret: false, status: 'ok', input: { tableRunId: body.runId, roll: 5 } })
    expect(run.trace!.messages[1].content).toContain(ROWS[4])
    expect(run.trace!.messages[1].content).not.toContain('Výsledek je skrytý')
  })
})

describe('skrytá tabulka', () => {
  it('hráč se k řádkům nedostane: odpovědi tabulky ani hodu je neobsahují, běh je tajný', async () => {
    mockAi(JSON.stringify(ROWS))
    const { body, raw } = await makeTable({ hidden: true })
    expect(body).toMatchObject({ size: 20, hidden: true, rows: null })
    for (const row of ROWS) expect(raw).not.toContain(row)
    expect(await runOf(body.runId)).toMatchObject({ secret: true, output: { rows: ROWS } })

    const rolled = await roll(body.runId, 17)
    expect(rolled.body).toMatchObject({ roll: null, row: null })
    expect(rolled.body.memoryItemId).toEqual(expect.any(String))
    expect(rolled.raw).not.toContain(ROWS[16])

    const runRes = await app.inject({ method: 'GET', url: `/api/games/${encodeURIComponent(G)}/generation/runs/${body.runId}` })
    expect(runRes.statusCode).toBe(200)
    for (const row of ROWS) expect(runRes.body).not.toContain(row)
    const memoryRes = await app.inject({ method: 'GET', url: `/api/games/${encodeURIComponent(G)}/scenes/${play.id}/memory` })
    for (const row of ROWS) expect(memoryRes.body).not.toContain(row)
    expect(memoryRes.json<SceneMemoryItem[]>().map(i => i.title)).toEqual([`Náhodná tabulka: ${PROMPT}`])
  })

  it('hod se zapíše do skryté paměti; druhý hod odmítne', async () => {
    mockAi(JSON.stringify(ROWS))
    const { body } = await makeTable({ hidden: true })
    await roll(body.runId, 17)
    const memory = await memoryOf(play)
    expect(memory).toHaveLength(1)
    expect(memory[0]).toMatchObject({ generatorId: 'table', runId: body.runId, revealed: false, data: { tableRunId: body.runId, prompt: PROMPT, size: 20, roll: 17, row: ROWS[16], rows: ROWS } })
    expect(memory[0].markdown).toContain(`číslo 17:\n${ROWS[16]}`)
    expect((await post(play, 'roll', { tableRunId: body.runId, roll: 3 })).statusCode).toBe(400)
    expect(await memoryOf(play)).toHaveLength(1)
  })

  it('výklad je tajný, má paměť s hodem a vidí řádek 17; odkrytí jádrem ukáže řádek', async () => {
    mockAi(JSON.stringify(ROWS), 'Pod víkem se něco zalesklo.')
    const { body } = await makeTable({ hidden: true })
    const { body: rolled } = await roll(body.runId, 17)
    const result = await interpret(body.runId, null)
    expect(result.text).toBe('Pod víkem se něco zalesklo.')
    const run = await runOf(result.runId)
    expect(run).toMatchObject({ parentRunId: body.runId, generatorId: 'interpret', secret: true, input: { tableRunId: body.runId } })
    expect(run.trace!.memory.map(m => m.id)).toEqual([rolled.memoryItemId])
    const user = run.trace!.messages[1].content
    expect(user).toContain(ROWS[16])
    expect(user).toContain('Výsledek je skrytý')

    const reveal = await app.inject({ method: 'POST', url: `/api/games/${encodeURIComponent(G)}/scenes/${play.id}/memory/${rolled.memoryItemId}/reveal` })
    expect(reveal.statusCode).toBe(200)
    expect(reveal.json<SceneMemoryItem>()).toMatchObject({ revealed: true })
    expect(reveal.json<SceneMemoryItem>().markdown).toContain(ROWS[16])
  })

  it('skrytá tabulka zná skrytou paměť scény', async () => {
    const gameId = await generation.gameId(G)
    await generation.addMemory({ id: 'mem_cizi2', gameId, sceneId: play.id, moduleId: 'jiny', generatorId: 'x', runId: null, title: 'Tajemství', markdown: 'Truhla je prokletá.', data: null })
    mockAi(JSON.stringify(SIX))
    const { body } = await makeTable({ hidden: true, size: 6 })
    const run = await runOf(body.runId)
    expect(run.trace!.memory.map(m => m.id)).toEqual(['mem_cizi2'])
    expect(run.trace!.messages[1].content).toContain('Truhla je prokletá.')
  })
})

describe('chybné vstupy', () => {
  it('špatný počet řádků: chyba a běh rejected', async () => {
    mockAi(JSON.stringify(SIX))
    const res = await post(play, 'table', { prompt: PROMPT, size: 10, hidden: false })
    expect(res.statusCode).toBeGreaterThanOrEqual(400)
    const runs = await generation.listRuns(await generation.gameId(G), { sceneId: play.id, limit: 5 })
    expect(runs.map(r => r.status)).toEqual(['rejected'])
  })

  it('hod mimo rozsah, výklad bez hodu a nepovolená velikost: 400', async () => {
    mockAi(JSON.stringify(SIX))
    const visible = (await makeTable({ size: 6 })).body
    const hidden = (await makeTable({ size: 6, hidden: true })).body
    expect((await post(play, 'roll', { tableRunId: visible.runId, roll: 7 })).statusCode).toBe(400)
    expect((await post(play, 'roll', { tableRunId: visible.runId, roll: 0 })).statusCode).toBe(400)
    expect((await post(play, 'interpret', { tableRunId: visible.runId, roll: null })).statusCode).toBe(400)
    expect((await post(play, 'interpret', { tableRunId: hidden.runId, roll: null })).statusCode).toBe(400)
    expect((await post(play, 'table', { prompt: PROMPT, size: 12, hidden: false })).statusCode).toBe(400)
    expect((await post(play, 'table', { prompt: '  ', size: 6, hidden: false })).statusCode).toBe(400)
    expect(await memoryOf(play)).toEqual([])
  })

  it('cizí běh a jiná scéna: 400', async () => {
    mockAi(JSON.stringify(SIX), 'Výklad.')
    const table = (await makeTable({ size: 6 })).body
    const result = await interpret(table.runId, 2)
    expect((await post(play, 'roll', { tableRunId: result.runId, roll: 1 })).statusCode).toBe(400)
    expect((await post(play, 'roll', { tableRunId: 'gen_neni', roll: 1 })).statusCode).toBe(400)
    expect((await post(other, 'roll', { tableRunId: table.runId, roll: 1 })).statusCode).toBe(400)
    expect((await post(prose, 'roll', { tableRunId: table.runId, roll: 1 })).statusCode).toBe(400)
  })
})

describe('celá scéna', () => {
  const FIRST = 'ÚPLNÝ ZAČÁTEK SCÉNY.'
  const longEntries = () => [
    { id: 'first', characterName: null, narratorName: 'Vypravěč', text: FIRST, timestamp: 1 },
    ...Array.from({ length: 40 }, (_, i) => ({ id: `e${i}`, characterName: null, narratorName: 'Vypravěč', text: `Odstavec ${i} ${'x'.repeat(300)}`, timestamp: i + 2 })),
  ]
  const sentBodies = (fetch: ReturnType<typeof mockAi>) => fetch.mock.calls.map(([, init]) => String((init as RequestInit).body))

  it('bez volby dostane AI jen konec dlouhé scény', async () => {
    await storage.saveSceneEntries(G, play.id, longEntries())
    const fetch = mockAi(JSON.stringify(SIX), 'Výklad.')
    const table = (await makeTable({ size: 6 })).body
    await interpret(table.runId, 1)
    for (const body of sentBodies(fetch)) {
      expect(body).not.toContain(FIRST)
      expect(body).toContain('Odstavec 39')
    }
  })

  it('s volbou dostane celou scénu tabulka i výklad; volba je ve vstupu běhu', async () => {
    await storage.saveSceneEntries(G, play.id, longEntries())
    const fetch = mockAi(JSON.stringify(SIX), 'Výklad.')
    const table = (await makeTable({ size: 6, fullScene: true })).body
    await interpret(table.runId, 1)
    const bodies = sentBodies(fetch)
    expect(bodies).toHaveLength(2)
    for (const body of bodies) {
      expect(body).toContain(FIRST)
      expect(body).toContain('Dosavadní text scény (celý)')
    }
    expect((await runOf(table.runId)).input).toMatchObject({ fullScene: true })
  })

  it('celá próza', async () => {
    const paragraph = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] })
    const doc = { type: 'doc', content: [paragraph(FIRST), ...Array.from({ length: 60 }, (_, i) => paragraph(`Odstavec ${i} ${'x'.repeat(100)}`))] } as unknown as ProseDoc
    await storage.saveSceneDocument(G, prose.id, doc)
    const fetch = mockAi(JSON.stringify(SIX))
    await makeTable({ size: 6 }, prose)
    await makeTable({ size: 6, fullScene: true }, prose)
    const [cut, whole] = sentBodies(fetch)
    expect(cut).not.toContain(FIRST)
    expect(whole).toContain(FIRST)
  })
})

describe('próza', () => {
  const PROSE = 'Ráno bylo mlhavé a Klára sešla do krypty.'
  const proseDoc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: PROSE }] }] } as unknown as ProseDoc

  it('tabulka, hod i výklad fungují; AI dostane konec prózy a úkol pro prózu', async () => {
    await storage.saveSceneDocument(G, prose.id, proseDoc)
    const fetch = mockAi(JSON.stringify(SIX), 'Mlha se rozestoupila.')
    const table = (await makeTable({ size: 6 }, prose)).body
    expect(table.rows).toEqual(SIX)
    const rolled = (await roll(table.runId, 4, prose)).body
    expect(rolled.row).toBe(SIX[3])
    const result = await interpret(table.runId, 4, prose)
    expect(result.text).toBe('Mlha se rozestoupila.')

    const bodies = fetch.mock.calls.map(([, init]) => String((init as RequestInit).body))
    expect(bodies).toHaveLength(2)
    for (const body of bodies) expect(body).toContain(PROSE)
    expect(bodies[1]).toContain('souvislá próza')
    expect((await runOf(result.runId)).parentRunId).toBe(table.runId)
  })

  it('skrytá tabulka v próze zapíše hod do skryté paměti scény', async () => {
    mockAi(JSON.stringify(SIX), 'Něco se pohnulo.')
    const table = (await makeTable({ size: 6, hidden: true }, prose)).body
    expect(table.rows).toBeNull()
    const rolled = (await roll(table.runId, 2, prose)).body
    expect(rolled).toMatchObject({ roll: null, row: null })
    expect((await memoryOf(prose)).map(item => item.runId)).toEqual([table.runId])
    expect((await interpret(table.runId, null, prose)).text).toBe('Něco se pohnulo.')
  })
})
