import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify'
// Výjimka §3.4 pravidlo 6: testy modulu smějí sáhnout do jádra, aby ho spustily nad skutečným Postgresem
import { loadConfig } from '../../../solo-rpg-be/src/config.js'
import { ModuleHost } from '../../../solo-rpg-be/src/moduleHost/host.js'
import { registerModuleRoutes } from '../../../solo-rpg-be/src/moduleHost/routes.js'
import { sendError } from '../../../solo-rpg-be/src/routes/games.js'
import { FsAssetStore } from '../../../solo-rpg-be/src/storage/AssetStore.js'
import { openDatabase, type Database } from '../../../solo-rpg-be/src/storage/db.js'
import { GenerationRepository } from '../../../solo-rpg-be/src/storage/GenerationRepository.js'
import { ModuleRepository } from '../../../solo-rpg-be/src/storage/ModuleRepository.js'
import { PostgresProvider } from '../../../solo-rpg-be/src/storage/PostgresProvider.js'
import { BRIEF_MAX_LENGTH, MODULE_ID } from '../shared/index.js'
import tableLibrary from '../server/index.js'

const log = { warn() {}, info() {}, error() {}, debug() {}, trace() {}, fatal() {}, child: () => log } as unknown as FastifyBaseLogger
const PREFIX = 'Test knihovna tabulek '
const TABLE_ID = `tbl_test_${Date.now()}`

let database: Database
let tmp: string
let storage: PostgresProvider
let app: FastifyInstance
const games = [`${PREFIX}${Date.now()} a`, `${PREFIX}${Date.now()} b`]
const url = (game: string, rest: string) => `/api/games/${encodeURIComponent(game)}/modules/${MODULE_ID}${rest}`

beforeAll(async () => {
  const config = loadConfig()
  database = await openDatabase(config.databaseUrl)
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'solo-rpg-table-library-'))
  storage = new PostgresProvider(database.db, new FsAssetStore(path.join(tmp, 'assets')))
  const findGame = (name: string) => storage.getGameRow(name)
  const host = new ModuleHost([tableLibrary], {
    storage, repo: new ModuleRepository(database.db, findGame), generation: new GenerationRepository(database.db, findGame), config, log,
  })
  app = Fastify({ logger: false })
  app.setErrorHandler((error, _request, reply) => sendError(reply, error))
  await registerModuleRoutes(app, host)
  await app.ready()
  for (const game of games) {
    await storage.createGame(game)
    await host.update(game, MODULE_ID, { enabled: true })
  }
})

afterAll(async () => {
  await app?.inject({ method: 'DELETE', url: url(games[0], `/data/tables/items/${TABLE_ID}`) })
  await app?.close()
  for (const g of await storage.listGames()) if (g.name.startsWith(PREFIX)) await storage.deleteGame(g.name)
  await database.close()
  await fs.rm(tmp, { recursive: true, force: true })
})

describe('knihovna tabulek', () => {
  it('tabulka uložená v jedné kampani je vidět i v druhé; prázdná tabulka neprojde', async () => {
    const payload = { name: 'Místo', tags: ['Fantasy'], rows: [{ text: 'Hrad' }, { text: 'Les', span: 2 }] }
    expect((await app.inject({ method: 'PUT', url: url(games[0], `/data/tables/items/${TABLE_ID}`), payload })).statusCode).toBe(200)
    const items = (await app.inject({ method: 'GET', url: url(games[1], '/data/tables/items') })).json<{ id: string; data: unknown }[]>()
    expect(items.find(item => item.id === TABLE_ID)?.data).toEqual({ name: 'Místo', note: '', tags: ['Fantasy'], rows: [{ text: 'Hrad', span: 1 }, { text: 'Les', span: 2 }] })
    expect((await app.inject({ method: 'PUT', url: url(games[0], `/data/tables/items/${TABLE_ID}`), payload: { name: 'X', rows: [] } })).statusCode).toBe(400)
  })

  it('výsledky připíše na konec zadání scény a ostatní pole scény nechá; příliš dlouhé zadání odmítne', async () => {
    const scene = await storage.createScene(games[0], { title: 'Ráno', mode: 'play', description: 'Popis', aiPrompt: 'Klidný začátek.' })
    const post = (id: string, text: string) => app.inject({ method: 'POST', url: url(games[0], `/scenes/${id}/brief`), payload: { text } })
    const read = async () => (await storage.getGame(games[0]))!.scenes.find(s => s.id === scene.id)!
    expect((await post(scene.id, '- **Místo:** Hrad')).statusCode).toBe(204)
    expect(await read()).toEqual({ ...scene, aiPrompt: 'Klidný začátek.\n\n- **Místo:** Hrad', updatedAt: expect.any(Number) })
    expect((await post(scene.id, 'x'.repeat(BRIEF_MAX_LENGTH))).statusCode).toBe(400)
    expect((await read()).aiPrompt).toContain('Hrad')
    expect((await post('scn_neni', 'x')).statusCode).toBe(404)

    const undo = () => app.inject({ method: 'POST', url: url(games[0], `/scenes/${scene.id}/brief/undo`), payload: { text: '- **Místo:** Hrad' } })
    expect((await undo()).statusCode).toBe(204)
    expect((await read()).aiPrompt).toBe('Klidný začátek.')
    expect((await undo()).statusCode).toBe(400)
  })
})
