import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify'
// Výjimka §3.4 pravidlo 6: testy modulu smějí sáhnout do jádra, aby ho spustily nad skutečným Postgresem
import type { Config } from '../../../solo-rpg-be/src/config.js'
import { loadConfig } from '../../../solo-rpg-be/src/config.js'
import { ModuleHost } from '../../../solo-rpg-be/src/moduleHost/host.js'
import { registerModuleRoutes } from '../../../solo-rpg-be/src/moduleHost/routes.js'
import { sendError } from '../../../solo-rpg-be/src/routes/games.js'
import { FsAssetStore } from '../../../solo-rpg-be/src/storage/AssetStore.js'
import { openDatabase, type Database } from '../../../solo-rpg-be/src/storage/db.js'
import { ModuleRepository } from '../../../solo-rpg-be/src/storage/ModuleRepository.js'
import { GenerationRepository } from '../../../solo-rpg-be/src/storage/GenerationRepository.js'
import { PostgresProvider } from '../../../solo-rpg-be/src/storage/PostgresProvider.js'
import { MODULE_ID, isLevelUpPending, levelProgress, type Sheet, type XpChangeResult, type XpLogItem } from '../shared/index.js'
import dndModule from '../server/index.js'

const log = { warn() {}, info() {}, error() {}, debug() {}, trace() {}, fatal() {}, child: () => log } as unknown as FastifyBaseLogger
const DATABASE_URL = loadConfig().databaseUrl
const G = `Test dnd ${Date.now()}`

let database: Database
let tmp: string
let storage: PostgresProvider
let host: ModuleHost
let app: FastifyInstance
const ids: Record<string, string> = {}

const base = () => `/api/games/${encodeURIComponent(G)}/modules/${MODULE_ID}`
const putSheet = async (name: string, sheet: Sheet) => {
  const res = await app.inject({ method: 'PUT', url: `${base()}/data/sheet?entity=${ids[name]}`, payload: sheet })
  expect(res.statusCode).toBe(200)
}
const sheets = async (): Promise<Record<string, Sheet>> => (await app.inject({ method: 'GET', url: `${base()}/data/sheet/by-entity` })).json()
const xpOf = async (name: string) => (await sheets())[ids[name]]?.xp
const grant = (payload: object) => app.inject({ method: 'POST', url: `${base()}/xp/grant`, payload })
const revert = (logId: string) => app.inject({ method: 'POST', url: `${base()}/xp/revert/${logId}` })
const logItems = async (): Promise<XpLogItem[]> => (await app.inject({ method: 'GET', url: `${base()}/data/xp-log/items` })).json()

beforeAll(async () => {
  database = await openDatabase(DATABASE_URL)
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'solo-rpg-dnd-'))
  storage = new PostgresProvider(database.db, new FsAssetStore(path.join(tmp, 'assets')))
  const config = { dataDir: tmp } as unknown as Config
  host = new ModuleHost([dndModule], {
    storage,
    repo: new ModuleRepository(database.db, name => storage.getGameRow(name)),
    generation: new GenerationRepository(database.db, name => storage.getGameRow(name)),
    config,
    log,
  })
  await host.setup()
  app = Fastify({ logger: false })
  app.setErrorHandler((error, _request, reply) => sendError(reply, error))
  await registerModuleRoutes(app, host)
  await app.ready()

  await storage.createGame(G)
  await host.update(G, MODULE_ID, { enabled: true })
  for (const name of ['Klára', 'Bran', 'Cid', 'Dana', 'Eda']) {
    ids[name] = (await storage.createCharacter(G, { firstName: name, lastName: 'Test', nickname: name })).id
  }
})

afterAll(async () => {
  await app?.close()
  for (const g of await storage.listGames()) if (g.name.startsWith('Test dnd ')) await storage.deleteGame(g.name)
  await database.close()
  await fs.rm(tmp, { recursive: true, force: true })
})

beforeEach(async () => {
  await host.update(G, MODULE_ID, { settings: { leveling: 'xp' } })
  for (const name of ['Klára', 'Bran', 'Cid', 'Dana']) await putSheet(name, { active: true, level: 1, xp: 0 })
  await putSheet('Eda', { active: false, level: 2, xp: 400 })
})

describe('modul dnd-5-5: přidání a vrácení XP', () => {
  it('postava úrovně 3 → 900 XP a 0 %; +1 800 XP → 2 700 a LEVEL UP; zvýšení úrovně štítek shodí', async () => {
    await putSheet('Klára', { active: true, level: 3, xp: 900 })
    let klara = (await sheets())[ids['Klára']]
    expect(levelProgress(klara)).toBe(0)

    const res = await grant({ target: { characterId: ids['Klára'] }, total: 1800, kind: 'character', note: ' Drak ' })
    expect(res.statusCode).toBe(200)
    const body = res.json() as XpChangeResult
    klara = body.sheets[ids['Klára']]
    expect(klara.xp).toBe(2700)
    expect(isLevelUpPending(klara)).toBe(true)
    expect(body.entry.data).toMatchObject({ kind: 'character', total: 1800, note: 'Drak', revertedAt: null, grants: [{ characterId: ids['Klára'], characterName: 'Klára', amount: 1800 }] })

    await putSheet('Klára', { ...klara, level: 4 })
    expect(isLevelUpPending((await sheets())[ids['Klára']])).toBe(false)
  })

  it('+610 družině při 4 aktivních → každá +152, pasivní nic; „Vrátit“ odečte a podruhé nejde', async () => {
    const before = (await logItems()).length
    const res = await grant({ target: 'party', total: 610, kind: 'party', note: '' })
    expect(res.statusCode).toBe(200)
    const { entry, sheets: changed } = res.json() as XpChangeResult
    expect(Object.keys(changed).sort()).toEqual(['Klára', 'Bran', 'Cid', 'Dana'].map(n => ids[n]).sort())
    for (const name of ['Klára', 'Bran', 'Cid', 'Dana']) expect(await xpOf(name)).toBe(152)
    expect(await xpOf('Eda')).toBe(400)
    expect(entry.data.total).toBe(610)
    expect(entry.data.grants.map(g => g.amount)).toEqual([152, 152, 152, 152])
    expect((await logItems()).length).toBe(before + 1)

    const reverted = await revert(entry.id)
    expect(reverted.statusCode).toBe(200)
    for (const name of ['Klára', 'Bran', 'Cid', 'Dana']) expect(await xpOf(name)).toBe(0)
    const stored = (await logItems()).find(i => i.id === entry.id)!
    expect(stored.data.revertedAt).toEqual(expect.any(Number))

    const again = await revert(entry.id)
    expect(again.statusCode).toBe(409)
    expect(await xpOf('Klára')).toBe(0)
  })

  it('vrácení nesníží XP pod 0', async () => {
    const { entry } = (await grant({ target: { characterId: ids['Bran'] }, total: 500, kind: 'character' })).json() as XpChangeResult
    await putSheet('Bran', { active: true, level: 1, xp: 100 })
    expect((await revert(entry.id)).statusCode).toBe(200)
    expect(await xpOf('Bran')).toBe(0)
  })

  it('smazaná postava se při rozdání i vrácení tiše přeskočí; historie si drží jméno', async () => {
    const extra = await storage.createCharacter(G, { firstName: 'Fin', lastName: 'Test', nickname: 'Fin' })
    await app.inject({ method: 'PUT', url: `${base()}/data/sheet?entity=${extra.id}`, payload: { active: true, level: 1, xp: 0 } })
    const { entry } = (await grant({ target: 'party', total: 500, kind: 'encounter', note: '2× Goblin' })).json() as XpChangeResult
    expect(entry.data.grants.map(g => g.amount)).toEqual([100, 100, 100, 100, 100])

    await storage.deleteCharacter(G, extra.id)
    const after = (await grant({ target: 'party', total: 400, kind: 'party' })).json() as XpChangeResult
    expect(after.entry.data.grants.map(g => g.characterName)).toEqual(['Klára', 'Bran', 'Cid', 'Dana'])

    expect((await revert(entry.id)).statusCode).toBe(200)
    expect(await xpOf('Klára')).toBe(100)
    expect((await logItems()).find(i => i.id === entry.id)!.data.grants.some(g => g.characterName === 'Fin')).toBe(true)
  })

  it('neplatné požadavky: druh neodpovídá cíli, součet 0, dělení na 0, neznámá postava, postava mimo družinu', async () => {
    expect((await grant({ target: 'party', total: 100, kind: 'character' })).statusCode).toBe(400)
    expect((await grant({ target: { characterId: ids['Klára'] }, total: 100, kind: 'party' })).statusCode).toBe(400)
    expect((await grant({ target: 'party', total: 0, kind: 'party' })).statusCode).toBe(400)
    const tooSmall = await grant({ target: 'party', total: 3, kind: 'party' })
    expect(tooSmall.statusCode).toBe(400)
    expect(tooSmall.json().error).toContain('každá by dostala 0')
    expect((await grant({ target: { characterId: 'chr_neni' }, total: 100, kind: 'character' })).statusCode).toBe(404)
    await app.inject({ method: 'DELETE', url: `${base()}/data/sheet?entity=${ids['Dana']}` })
    expect((await grant({ target: { characterId: ids['Dana'] }, total: 100, kind: 'character' })).statusCode).toBe(404)
    expect((await revert('xp_neni')).statusCode).toBe(404)
  })

  it('bez aktivní postavy nejde rozdat XP družině', async () => {
    for (const name of ['Klára', 'Bran', 'Cid', 'Dana']) await putSheet(name, { active: false, level: 1, xp: 0 })
    const res = await grant({ target: 'party', total: 100, kind: 'party' })
    expect(res.statusCode).toBe(400)
    expect(res.json().error).toContain('žádná aktivní postava')
  })

  it('režim milestone: /xp/grant i /xp/revert vrací chybu validace', async () => {
    const { entry } = (await grant({ target: 'party', total: 100, kind: 'party' })).json() as XpChangeResult
    await host.update(G, MODULE_ID, { settings: { leveling: 'milestone' } })
    expect((await grant({ target: 'party', total: 100, kind: 'party' })).statusCode).toBe(400)
    expect((await revert(entry.id)).statusCode).toBe(400)
    expect(await xpOf('Klára')).toBe(25)
  })

  it('přepnutí milestone → XP zvedne XP pod minimem úrovně na minimum; ostatní nechá', async () => {
    await host.update(G, MODULE_ID, { settings: { leveling: 'milestone' } })
    await putSheet('Klára', { active: true, level: 4, xp: 0 })
    await putSheet('Bran', { active: true, level: 2, xp: 500 })
    await putSheet('Eda', { active: false, level: 3, xp: 100 })
    await host.update(G, MODULE_ID, { settings: { leveling: 'xp' } })
    const after = await sheets()
    expect(after[ids['Klára']]).toEqual({ active: true, level: 4, xp: 2700 })
    expect(after[ids['Bran']].xp).toBe(500)
    expect(after[ids['Eda']]).toEqual({ active: false, level: 3, xp: 900 })
  })

  it('XP → milestone ani uložení stejného režimu XP nemění', async () => {
    await putSheet('Klára', { active: true, level: 4, xp: 0 })
    await host.update(G, MODULE_ID, { settings: { leveling: 'xp' } })
    await host.update(G, MODULE_ID, { settings: { leveling: 'milestone' } })
    expect(await xpOf('Klára')).toBe(0)
  })
})

describe('modul dnd-5-5: zásoby', () => {
  it('zásoby se uloží přes datové API a přečtou zpět; záporný počet je 400', async () => {
    const url = `${base()}/data/supplies`
    expect((await app.inject({ method: 'PUT', url, payload: { rations: 6, water: 4, torches: 2 } })).statusCode).toBe(200)
    expect((await app.inject({ method: 'GET', url })).json()).toEqual({ rations: 6, water: 4, torches: 2 })
    expect((await app.inject({ method: 'PUT', url, payload: { rations: -1, water: 4, torches: 2 } })).statusCode).toBe(400)
  })
})

describe('modul dnd-5-5: routy nestvůr', () => {
  it('GET /monsters i POST /monsters/reload vrací katalog ze složky modulu', async () => {
    const res = await app.inject({ method: 'GET', url: `${base()}/monsters` })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ folder: path.join(tmp, 'modules', MODULE_ID, 'monsters'), files: [], monsters: [], problems: [] })
    expect((await app.inject({ method: 'POST', url: `${base()}/monsters/reload` })).statusCode).toBe(200)
  })
})
