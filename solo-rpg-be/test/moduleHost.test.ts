import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { defaultGameAiConfig, pruneModuleUsage, usagesOfAi, validateGameAiConfig, type GameAiConfig } from '@solo-rpg/shared'
import { defineManifest, type ModuleManifest } from '@solo-rpg/module-sdk'
import { MODULE_MANIFESTS } from '@solo-rpg/modules/manifests'
import { defineServerModule, type ModuleServerContext, type ServerModule } from '@solo-rpg/module-sdk/server'
import { loadConfig, type Config } from '../src/config.js'
import { resolveModuleAi, requireModuleAi } from '../src/ai/gameAi.js'
import { AiError } from '../src/ai/types.js'
import { ModuleHost, validateRegistry } from '../src/moduleHost/host.js'
import { registerModuleRoutes } from '../src/moduleHost/routes.js'
import { sendError } from '../src/routes/games.js'
import { FsAssetStore } from '../src/storage/AssetStore.js'
import { openDatabase, type Database } from '../src/storage/db.js'
import { ModuleRepository } from '../src/storage/ModuleRepository.js'
import { GenerationRepository } from '../src/storage/GenerationRepository.js'
import { PostgresProvider } from '../src/storage/PostgresProvider.js'
import { games, moduleAppData, moduleData } from '../src/storage/schema.js'
import { ConflictError, NotFoundError, ValidationError } from '../src/vault/StorageProvider.js'

/** Host modulů nad skutečným Postgresem (`npm run db:up`) s testovacími moduly definovanými tady */
const DATABASE_URL = loadConfig().databaseUrl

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
  dataDir: path.join(os.tmpdir(), 'solo-rpg-modules-test'),
  ai: {
    providers: { openrouter: { apiKey: 'or-key' }, mistral: { apiKey: null }, venice: { apiKey: 'venice-key' } },
    maxTokens: 100,
    temperature: 0.5,
  },
} as unknown as Config

const lifecycle: string[] = []
let alphaCtx: ModuleServerContext

const alphaManifest = defineManifest<{ level: number }>({
  id: 'alpha',
  name: 'Alfa',
  description: 'Testovací modul',
  icon: '🅰',
  settings: { schema: z.object({ level: z.number().int().min(1) }), defaults: { level: 1 } },
  data: {
    note: {
      scope: 'campaign',
      schema: z.object({ text: z.string() }),
      version: 2,
      migrations: { 1: old => ({ text: (old as { body: string }).body }) },
      clientWritable: true,
    },
    sheet: { scope: 'entity', entityKinds: ['character'], schema: z.object({ hp: z.number() }), version: 1 },
    rooms: { scope: 'campaign', collection: true, schema: z.object({ name: z.string() }), version: 1, clientWritable: true },
    library: {
      scope: 'app',
      collection: true,
      schema: z.object({ name: z.string() }),
      version: 2,
      migrations: { 1: old => ({ name: (old as { title: string }).title }) },
      clientWritable: true,
    },
  },
  aiUsages: [{ key: 'rooms', label: 'Místnosti', hint: 'Generování místností', fallback: 'narrator' }],
})

const alpha: ServerModule = defineServerModule({
  manifest: alphaManifest as ModuleManifest,
  setup(ctx) {
    alphaCtx = ctx
  },
  routes(app) {
    app.get('/ping', async () => ({ ok: true }))
  },
  lifecycle: {
    async onEnabled(game) {
      lifecycle.push(`alpha+ ${game}`)
    },
    async onDisabled() {
      throw new Error('vypnutí selhalo')
    },
    async onSettingsChanged(game, previous, next) {
      lifecycle.push(`alpha~ ${game} ${JSON.stringify(previous)} ${JSON.stringify(next)}`)
    },
  },
})
const beta = defineServerModule({
  manifest: { id: 'beta', name: 'Beta', description: '', icon: 'β', requires: ['alpha'] },
  lifecycle: {
    async onEnabled(game) {
      lifecycle.push(`beta+ ${game}`)
    },
  },
})
const gamma = defineServerModule({ manifest: { id: 'gamma', name: 'Gama', description: '', icon: 'γ', requires: ['beta'] } })

let database: Database
let tmp: string
let storage: PostgresProvider
let repo: ModuleRepository
let generation: GenerationRepository
let host: ModuleHost
let app: FastifyInstance
const G = `Test moduly ${Date.now()}`

beforeAll(async () => {
  database = await openDatabase(DATABASE_URL)
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'solo-rpg-test-'))
  storage = new PostgresProvider(database.db, new FsAssetStore(path.join(tmp, 'assets')))
  repo = new ModuleRepository(database.db, name => storage.getGameRow(name))
  generation = new GenerationRepository(database.db, name => storage.getGameRow(name))
  host = new ModuleHost([alpha, beta, gamma], { storage, repo, generation, config, log })
  await host.setup()
  await storage.createGame(G)
  app = Fastify({ logger: false })
  app.setErrorHandler((error, _request, reply) => sendError(reply, error))
  await registerModuleRoutes(app, host)
  await app.ready()
})

afterAll(async () => {
  await app?.close()
  await database.db.delete(moduleAppData).where(eq(moduleAppData.moduleId, 'alpha'))
  for (const g of await storage.listGames()) if (g.name.startsWith('Test moduly ')) await storage.deleteGame(g.name)
  await database.close()
  await fs.rm(tmp, { recursive: true, force: true })
})

const rawModules = async (game: string) => (await storage.getGameRow(game))!.modules as Record<string, unknown>

describe('registr modulů', () => {
  const m = (manifest: Partial<ModuleManifest> & { id: string }): ServerModule => ({ manifest: { name: manifest.id, description: '', icon: '', ...manifest } })

  it('odmítne id mimo kebab-case, duplicitu, neexistující nebo vlastní requires, klíč dat s lomítkem a dvojí použití AI', () => {
    expect(() => validateRegistry([m({ id: 'Alfa' })])).toThrow('kebab-case')
    expect(() => validateRegistry([m({ id: 'a' }), m({ id: 'a' })])).toThrow('dvakrát')
    expect(() => validateRegistry([m({ id: 'a', requires: ['b'] })])).toThrow('neexistující')
    expect(() => validateRegistry([m({ id: 'a', requires: ['a'] })])).toThrow('sám sebe')
    expect(() => validateRegistry([m({ id: 'a', data: { 'x/y': { scope: 'campaign', schema: z.string(), version: 1 } } })])).toThrow('nesmí')
    const usage = { key: 'k', label: '', hint: '', fallback: 'narrator' as const }
    expect(() => validateRegistry([m({ id: 'a', aiUsages: [usage, usage] })])).toThrow('dvakrát')
    expect(() => validateRegistry([alpha, beta, gamma])).not.toThrow()
  })

  it('setup dostane kontext modulu (dataDir, newId)', () => {
    expect(alphaCtx.moduleId).toBe('alpha')
    expect(alphaCtx.dataDir).toBe(path.join(config.dataDir, 'modules', 'alpha'))
    expect(alphaCtx.newId('room')).toMatch(/^room_/)
  })
})

describe('stav modulů v kampani', () => {
  it('nová kampaň nemá nic zapnuté; neznámý modul je 404', async () => {
    expect(await repo.state(G)).toEqual({})
    expect((await storage.getGame(G))?.setup.modules).toEqual({})
    expect(await host.isEnabled(G, 'alpha')).toBe(false)
    await expect(host.update(G, 'neni', { enabled: true })).rejects.toBeInstanceOf(NotFoundError)
  })

  it('zapnutí zapne tranzitivně i requires, volá onEnabled; vypnutí nevypne závislosti a chyba hooku se jen zaloguje', async () => {
    lifecycle.length = 0
    const state = await host.update(G, 'gamma', { enabled: true })
    expect(Object.keys(state).sort()).toEqual(['alpha', 'beta', 'gamma'])
    expect(Object.values(state).every(s => s.enabled)).toBe(true)
    expect(lifecycle.sort()).toEqual([`alpha+ ${G}`, `beta+ ${G}`])

    lifecycle.length = 0
    await host.update(G, 'gamma', { enabled: true })
    expect(lifecycle).toEqual([])

    warnings.length = 0
    const off = await host.update(G, 'alpha', { enabled: false })
    expect(off.alpha.enabled).toBe(false)
    expect(off.beta.enabled).toBe(true)
    expect(warnings.some(w => w.includes('alpha.onDisabled'))).toBe(true)
    await host.update(G, 'beta', { enabled: false })
    await host.update(G, 'gamma', { enabled: false })
  })

  it('nastavení: validace schématem, výchozí hodnoty, neplatné uložené = výchozí; modul bez nastavení je 400', async () => {
    expect(await host.settingsOf(G, 'alpha')).toEqual({ level: 1 })
    await expect(host.update(G, 'alpha', { settings: { level: 0 } })).rejects.toBeInstanceOf(ValidationError)
    await expect(host.update(G, 'beta', { settings: {} })).rejects.toBeInstanceOf(ValidationError)
    const state = await host.update(G, 'alpha', { settings: { level: 3 } })
    expect(state.alpha).toEqual({ enabled: false, settings: { level: 3 } })
    expect(await alphaCtx.settings(G)).toEqual({ level: 3 })

    await database.db.update(games).set({ modules: { ...(await rawModules(G)), alpha: { enabled: false, settings: { level: 'x' } } } }).where(eq(games.name, G))
    warnings.length = 0
    expect(await host.settingsOf(G, 'alpha')).toEqual({ level: 1 })
    expect(warnings.length).toBe(1)
  })

  it('onSettingsChanged: jen při skutečné změně nastavení (i u vypnutého modulu), dostane předchozí a nové', async () => {
    lifecycle.length = 0
    await host.update(G, 'alpha', { settings: { level: 2 } })
    await host.update(G, 'alpha', { settings: { level: 2 } })
    await host.update(G, 'alpha', { enabled: true })
    await host.update(G, 'alpha', { settings: { level: 4 } })
    expect(lifecycle).toEqual([
      `alpha~ ${G} {"level":1} {"level":2}`,
      `alpha+ ${G}`,
      `alpha~ ${G} {"level":2} {"level":4}`,
    ])
    await host.update(G, 'alpha', { enabled: false })
  })

  it('neznámé a neplatné záznamy (modul odebraný z kódu) zůstanou při změně beze změny', async () => {
    await database.db.update(games).set({ modules: { ...(await rawModules(G)), ghost: { enabled: true, settings: { a: 1 } }, broken: 'x' } }).where(eq(games.name, G))
    const state = await host.update(G, 'alpha', { settings: { level: 2 } })
    expect(state.ghost).toEqual({ enabled: true, settings: { a: 1 } })
    expect(state.broken).toBeUndefined()
    const raw = await rawModules(G)
    expect(raw.ghost).toEqual({ enabled: true, settings: { a: 1 } })
    expect(raw.broken).toBe('x')
  })

  it('uložení nastavení kampaně (autosave) stav modulů nepřepíše', async () => {
    const before = await repo.state(G)
    const setup = await storage.saveSetup(G, (await storage.getGame(G))!.setup)
    expect(setup.modules).toEqual(before)
    expect(await repo.state(G)).toEqual(before)
  })
})

describe('data modulu', () => {
  let characterId: string

  beforeAll(async () => {
    characterId = (await storage.createCharacter(G, { firstName: 'Bran', lastName: 'Stone', nickname: 'Bran' })).id
  })

  it('get/set/delete hodnoty kampaně; nedeklarovaný klíč 404, špatný tvar 400', async () => {
    const { data } = host.require('alpha')
    expect(await data.get(G, 'note')).toBeNull()
    await data.set(G, 'note', { text: 'ahoj' })
    expect(await data.get(G, 'note')).toEqual({ text: 'ahoj' })
    await data.set(G, 'note', { text: 'podruhé' })
    expect(await data.get(G, 'note')).toEqual({ text: 'podruhé' })
    await expect(data.set(G, 'note', { text: 5 })).rejects.toBeInstanceOf(ValidationError)
    await expect(data.get(G, 'neni')).rejects.toBeInstanceOf(NotFoundError)
    await expect(data.get(G, 'note', characterId)).rejects.toBeInstanceOf(ValidationError)
    await data.delete(G, 'note')
    expect(await data.get(G, 'note')).toBeNull()
  })

  it('čtení projde migracemi; data, která neprojdou schématem, jsou null a zalogují se', async () => {
    const { data } = host.require('alpha')
    const gameId = await repo.gameId(G)
    await repo.setData(gameId, 'alpha', 'note', null, { body: 'stará' }, 1)
    expect(await data.get(G, 'note')).toEqual({ text: 'stará' })
    warnings.length = 0
    await repo.setData(gameId, 'alpha', 'note', null, { text: 5 }, 2)
    expect(await data.get(G, 'note')).toBeNull()
    expect(warnings.length).toBe(1)
    await data.delete(G, 'note')
  })

  it('kolekce: list v pořadí klíčů, klíč bez id položky 400', async () => {
    const { data } = host.require('alpha')
    await data.set(G, 'rooms/b', { name: 'Sklep' })
    await data.set(G, 'rooms/a', { name: 'Síň' })
    expect(await data.list(G, 'rooms')).toEqual([
      { id: 'a', data: { name: 'Síň' } },
      { id: 'b', data: { name: 'Sklep' } },
    ])
    expect(await data.get(G, 'rooms/a')).toEqual({ name: 'Síň' })
    await expect(data.get(G, 'rooms')).rejects.toBeInstanceOf(ValidationError)
    await expect(data.get(G, 'note/x')).rejects.toBeInstanceOf(ValidationError)
  })

  it('data entity: hlídá scope, druh entity a existenci; byEntity; smazání entity data smaže kaskádou', async () => {
    const { data } = host.require('alpha')
    await expect(data.set(G, 'sheet', { hp: 10 })).rejects.toBeInstanceOf(ValidationError)
    await expect(data.set(G, 'sheet', { hp: 10 }, 'chr_neexistuje')).rejects.toBeInstanceOf(NotFoundError)
    const scene = await storage.createScene(G, { title: 'Scéna pro moduly', characters: [] })
    await expect(data.set(G, 'sheet', { hp: 10 }, scene.id)).rejects.toThrow('druhu „scene“')

    await data.set(G, 'sheet', { hp: 12 }, characterId)
    expect(await data.get(G, 'sheet', characterId)).toEqual({ hp: 12 })
    expect(await data.byEntity(G, 'sheet')).toEqual({ [characterId]: { hp: 12 } })

    await storage.deleteCharacter(G, characterId)
    expect(await data.byEntity(G, 'sheet')).toEqual({})
  })

  it('smazání kampaně smaže data modulu kaskádou', async () => {
    const other = `Test moduly ${Date.now()} b`
    await storage.createGame(other)
    const gameId = await repo.gameId(other)
    await host.require('alpha').data.set(other, 'note', { text: 'x' })
    await storage.deleteGame(other)
    const rows = await database.db.select().from(moduleData).where(eq(moduleData.gameId, gameId))
    expect(rows).toEqual([])
  })

  it('data aplikace (scope app): společná všem kampaním, projdou validací i migrací, k entitě nepatří', async () => {
    const other = `Test moduly ${Date.now()} c`
    await storage.createGame(other)
    const { data } = host.require('alpha')
    await data.set(other, 'library/b', { name: 'Místa' })
    await data.set(G, 'library/a', { name: 'Nálady' })
    await data.set(G, 'library/a', { name: 'Atmosféra' })
    await repo.setAppData('alpha', 'library/c', { title: 'Stará' }, 1)
    const all = [
      { id: 'a', data: { name: 'Atmosféra' } },
      { id: 'b', data: { name: 'Místa' } },
      { id: 'c', data: { name: 'Stará' } },
    ]
    expect(await data.list(G, 'library')).toEqual(all)
    expect(await data.list(other, 'library')).toEqual(all)
    await expect(data.set(G, 'library/a', { name: 5 })).rejects.toBeInstanceOf(ValidationError)
    await expect(data.get(G, 'library/a', characterId)).rejects.toBeInstanceOf(ValidationError)

    // Nepočítají se k datům kampaně a přežijí „Smazat data modulu“ i smazání kampaně
    expect(await host.hasData(other, 'alpha')).toBe(false)
    await host.deleteData(other, 'alpha')
    await storage.deleteGame(other)
    expect(await data.get(G, 'library/b')).toEqual({ name: 'Místa' })

    await data.delete(G, 'library/b')
    expect((await data.list(G, 'library')).map(item => item.id)).toEqual(['a', 'c'])
  })

  it('události modulu mají prefix module.<id>.; list ho zase odstraní', async () => {
    await alphaCtx.events.append(G, { kind: 'rolled', payload: { n: 4 } })
    const raw = await storage.listEvents(G, { kinds: ['module.alpha.rolled'] })
    expect(raw.map(e => e.payload)).toEqual([{ n: 4 }])
    const own = await alphaCtx.events.list(G, { kinds: ['rolled'] })
    expect(own.map(e => e.kind)).toEqual(['rolled'])
  })

  it('„Smazat data modulu“ jde jen u vypnutého modulu a smaže data, události i nastavení', async () => {
    const { data } = host.require('alpha')
    await data.set(G, 'note', { text: 'smazat' })
    await host.update(G, 'alpha', { enabled: true })
    await expect(host.deleteData(G, 'alpha')).rejects.toBeInstanceOf(ConflictError)
    await host.update(G, 'alpha', { enabled: false })
    const state = await host.deleteData(G, 'alpha')
    expect(state.alpha).toBeUndefined()
    const gameId = await repo.gameId(G)
    const rows = await database.db.select().from(moduleData).where(and(eq(moduleData.gameId, gameId), eq(moduleData.moduleId, 'alpha')))
    expect(rows).toEqual([])
    expect(await storage.listEvents(G, { kinds: ['module.alpha.rolled'] })).toEqual([])
  })

  it('hasData: data, události i samotné nastavení se počítají; po smazání nic', async () => {
    await host.update(G, 'alpha', { enabled: false })
    await host.deleteData(G, 'alpha')
    expect(await host.hasData(G, 'alpha')).toBe(false)

    await host.require('alpha').data.set(G, 'note', { text: 'x' })
    expect(await host.hasData(G, 'alpha')).toBe(true)
    await host.deleteData(G, 'alpha')

    await alphaCtx.events.append(G, { kind: 'rolled', payload: { n: 1 } })
    expect(await host.hasData(G, 'alpha')).toBe(true)
    await host.deleteData(G, 'alpha')

    await host.update(G, 'alpha', { settings: { level: 2 } })
    expect(await host.hasData(G, 'alpha')).toBe(true)
    await host.deleteData(G, 'alpha')
    expect(await host.hasData(G, 'alpha')).toBe(false)
  })
})

describe('routy modulů', () => {
  const base = () => `/api/games/${encodeURIComponent(G)}/modules`

  it('vypnutý modul: datové API i vlastní routy jsou 409', async () => {
    await host.update(G, 'alpha', { enabled: false })
    for (const url of [`${base()}/alpha/data/note`, `${base()}/alpha/ping`]) {
      const response = await app.inject({ method: 'GET', url })
      expect(response.statusCode).toBe(409)
      expect(response.json().error).toContain('není v této kampani zapnutý')
    }
  })

  it('zapnutí přes PUT; GET bez hodnoty vrátí JSON null; zápis klientem jen u clientWritable (jinak 403)', async () => {
    const put = await app.inject({ method: 'PUT', url: `${base()}/alpha`, payload: { enabled: true } })
    expect(put.statusCode).toBe(200)
    expect(put.json().alpha.enabled).toBe(true)

    expect((await app.inject({ method: 'GET', url: `${base()}/alpha/ping` })).json()).toEqual({ ok: true })

    const empty = await app.inject({ method: 'GET', url: `${base()}/alpha/data/note` })
    expect(empty.statusCode).toBe(200)
    expect(empty.body).toBe('null')

    const saved = await app.inject({ method: 'PUT', url: `${base()}/alpha/data/note`, payload: { text: 'z klienta', extra: 1 } })
    expect(saved.statusCode).toBe(200)
    expect(saved.json()).toEqual({ text: 'z klienta' })
    expect((await app.inject({ method: 'GET', url: `${base()}/alpha/data/note` })).json()).toEqual({ text: 'z klienta' })

    const item = await app.inject({ method: 'PUT', url: `${base()}/alpha/data/rooms/items/c`, payload: { name: 'Věž' } })
    expect(item.statusCode).toBe(200)
    const items = await app.inject({ method: 'GET', url: `${base()}/alpha/data/rooms/items` })
    expect(items.json().map((i: { id: string }) => i.id)).toContain('c')

    const forbidden = await app.inject({ method: 'PUT', url: `${base()}/alpha/data/sheet?entity=chr_x`, payload: { hp: 1 } })
    expect(forbidden.statusCode).toBe(403)
    expect((await app.inject({ method: 'PUT', url: `${base()}/alpha/data/note`, payload: { text: 1 } })).statusCode).toBe(400)
    expect((await app.inject({ method: 'GET', url: `${base()}/alpha/data/neni` })).statusCode).toBe(404)
    expect((await app.inject({ method: 'DELETE', url: `${base()}/alpha/data/note` })).statusCode).toBe(204)
  })

  it('data aplikace jdou stejným API, ale jen přes kampaň se zapnutým modulem', async () => {
    const other = `Test moduly ${Date.now()} d`
    await storage.createGame(other)
    const item = (game: string) => `/api/games/${encodeURIComponent(game)}/modules/alpha/data/library/items/x`
    await host.update(G, 'alpha', { enabled: true })
    expect((await app.inject({ method: 'PUT', url: item(G), payload: { name: 'Společná' } })).statusCode).toBe(200)
    expect((await app.inject({ method: 'GET', url: item(other) })).statusCode).toBe(409)
    await host.update(other, 'alpha', { enabled: true })
    expect((await app.inject({ method: 'GET', url: item(other) })).json()).toEqual({ name: 'Společná' })
    expect((await app.inject({ method: 'DELETE', url: item(other) })).statusCode).toBe(204)
    expect((await app.inject({ method: 'GET', url: item(G) })).json()).toBeNull()
  })

  it('smazání dat zapnutého modulu je 409; neznámý modul 404', async () => {
    expect((await app.inject({ method: 'DELETE', url: `${base()}/alpha/data` })).statusCode).toBe(409)
    expect((await app.inject({ method: 'PUT', url: `${base()}/neni`, payload: { enabled: true } })).statusCode).toBe(404)
  })

  it('GET …/data říká, zda má modul data (i vypnutý); neznámý modul 404', async () => {
    await host.update(G, 'alpha', { enabled: false })
    await host.deleteData(G, 'alpha')
    expect((await app.inject({ method: 'GET', url: `${base()}/alpha/data` })).json()).toEqual({ hasData: false })
    await host.require('alpha').data.set(G, 'note', { text: 'x' })
    expect((await app.inject({ method: 'GET', url: `${base()}/alpha/data` })).json()).toEqual({ hasData: true })
    expect((await app.inject({ method: 'GET', url: `${base()}/neni/data` })).statusCode).toBe(404)
  })

  it('modul si nesmí registrovat kořen ani /data', async () => {
    const bad = defineServerModule({
      manifest: { id: 'bad', name: 'Zlý', description: '', icon: '' },
      routes(instance) {
        instance.get('/data/x', async () => 'x')
      },
    })
    const other = Fastify({ logger: false })
    await expect(registerModuleRoutes(other, new ModuleHost([bad], { storage, repo, generation, config, log }))).rejects.toThrow('patří hostu')
    await other.close()
  })
})

describe('onEntriesDeleted', () => {
  it('dostane jen id smazaných replik, i vypnutý modul; výjimka hooku se jen zaloguje', async () => {
    const calls: string[] = []
    const hooked = (id: string, fail = false): ServerModule => ({
      manifest: { id, name: id, description: '', icon: '' },
      lifecycle: {
        async onEntriesDeleted(_game, sceneId, entryIds) {
          calls.push(`${id} ${sceneId} ${entryIds.join(',')}`)
          if (fail) throw new Error('hook spadl')
        },
      },
    })
    const deleteHost = new ModuleHost([hooked('d-fail', true), hooked('d-off')], { storage, repo, generation, config, log })
    await deleteHost.setup()
    await deleteHost.entriesSaved(G, 'scn_1', ['a', 'b'], ['b', 'a', 'c'])
    expect(calls).toEqual([])
    warnings.length = 0
    await deleteHost.entriesSaved(G, 'scn_1', ['a', 'b', 'c'], ['b', 'd'])
    expect(calls).toEqual(['d-fail scn_1 a,c', 'd-off scn_1 a,c'])
    expect(warnings.some(w => w.includes('d-fail.onEntriesDeleted'))).toBe(true)
  })
})

describe('onSceneSummarized', () => {
  it('jen při změně neprázdného shrnutí, jen zapnutému modulu; výjimka hooku se jen zaloguje', async () => {
    const calls: string[] = []
    const hooked = (id: string, fail = false): ServerModule => ({
      manifest: { id, name: id, description: '', icon: '' },
      lifecycle: {
        async onSceneSummarized(_game, sceneId) {
          // První scéna je pomalá – další uložení musí počkat (pořadí děje)
          if (sceneId === 'scn_slow') await new Promise(resolve => setTimeout(resolve, 50))
          calls.push(`${id} ${sceneId}`)
          if (fail) throw new Error('hook spadl')
        },
      },
    })
    const summaryHost = new ModuleHost([hooked('s-fail', true), hooked('s-on'), hooked('s-off')], { storage, repo, generation, config, log })
    await summaryHost.setup()
    await summaryHost.update(G, 's-fail', { enabled: true })
    await summaryHost.update(G, 's-on', { enabled: true })

    await summaryHost.sceneSaved(G, 'scn_1', 'staré', 'staré')
    await summaryHost.sceneSaved(G, 'scn_1', 'staré', '  ')
    expect(calls).toEqual([])

    warnings.length = 0
    await expect(summaryHost.sceneSaved(G, 'scn_1', 'staré', 'nové')).resolves.toBeUndefined()
    expect(calls).toEqual(['s-fail scn_1', 's-on scn_1'])
    expect(warnings.some(w => w.includes('s-fail.onSceneSummarized'))).toBe(true)
    await summaryHost.sceneSaved(G, 'scn_2', undefined, 'první shrnutí')
    expect(calls.slice(2)).toEqual(['s-fail scn_2', 's-on scn_2'])

    calls.length = 0
    const slow = summaryHost.sceneSaved(G, 'scn_slow', undefined, 'a')
    const fast = summaryHost.sceneSaved(G, 'scn_fast', undefined, 'b')
    await Promise.all([slow, fast])
    expect(calls).toEqual(['s-fail scn_slow', 's-on scn_slow', 's-fail scn_fast', 's-on scn_fast'])
  })
})

describe('AI pro moduly', () => {
  const withAis = (): GameAiConfig => ({
    ...defaultGameAiConfig(),
    ais: [...defaultGameAiConfig().ais, { id: 'mistral', name: 'Mistral', uncensored: false, provider: 'mistral', model: 'm' }],
  })

  it('nepřiřazené použití = AI fallback použití jádra; přiřazené = vybraná AI; bez klíče 503', () => {
    const ai = withAis()
    expect(resolveModuleAi(config, ai, 'alpha:rooms', 'narrator').name).toBe('AI s restrikcemi')
    expect(resolveModuleAi(config, ai, 'alpha:rooms', 'narrator-adult').name).toBe('Necenzurovaná AI')
    const assigned = { ...ai, moduleUsage: { 'alpha:rooms': 'restricted' } }
    expect(resolveModuleAi(config, assigned, 'alpha:rooms', 'narrator-adult')).toMatchObject({ provider: 'openrouter', apiKey: 'or-key' })
    expect(() => requireModuleAi(config, { ...ai, moduleUsage: { 'alpha:rooms': 'mistral' } }, 'alpha:rooms', 'narrator')).toThrow(AiError)
  })

  it('použití pro 🔞 scény mají ve všech modulech fallback pro 🔞 scény, ostatní ne', () => {
    for (const manifest of MODULE_MANIFESTS) {
      const usages = manifest.aiUsages ?? []
      const adult = new Set((manifest.generators ?? []).flatMap(g => g.aiUsageAdult ?? []))
      for (const generator of manifest.generators ?? []) {
        // Jen aktualizace grafu má záměrně jednu AI pro všechny scény (zpracovává hotový text)
        expect(!!generator.aiUsageAdult, `${manifest.id}/${generator.id}`).toBe(manifest.id !== 'graph-update')
        const plain = usages.find(u => u.key === generator.aiUsage)!
        expect(plain.kind !== 'speech' && plain.fallback, `${manifest.id}:${plain.key}`).not.toMatch(/-adult$/)
      }
      for (const usage of usages.filter(u => adult.has(u.key))) {
        expect(usage.kind !== 'speech' && usage.fallback, `${manifest.id}:${usage.key}`).toMatch(/-adult$/)
      }
    }
  })

  it('použití modulu drží AI před smazáním; přiřazení na neexistující AI se zahodí', () => {
    const ai = { ...withAis(), moduleUsage: { 'alpha:rooms': 'mistral' } }
    expect(usagesOfAi(ai, 'mistral')).toEqual(['alpha:rooms'])
    expect(validateGameAiConfig({ ...ai, ais: ai.ais.filter(a => a.id !== 'mistral') })).toContain('modulu')
    const pruned = pruneModuleUsage({ ...ai, moduleUsage: { ...ai.moduleUsage, 'alpha:x': 'neni' } })
    expect(pruned.moduleUsage).toEqual({ 'alpha:rooms': 'mistral' })
  })

  it('úložiště při uložení zahodí přiřazení na neexistující AI', async () => {
    const saved = await storage.saveGameAi(G, { ...withAis(), moduleUsage: { 'alpha:rooms': 'mistral', 'alpha:x': 'neni' } })
    expect(saved.moduleUsage).toEqual({ 'alpha:rooms': 'mistral' })
    expect((await storage.getGameAi(G)).moduleUsage).toEqual({ 'alpha:rooms': 'mistral' })
  })

  it('volání nedeklarovaného použití je chyba modulu', async () => {
    await expect(alphaCtx.ai.chat(G, 'neni', [])).rejects.toThrow('nemá v manifestu')
  })
})
