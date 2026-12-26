import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify'
import type { GraphOrigin, GraphSnapshot, SceneMeta } from '@solo-rpg/shared'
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
import { DEFAULT_SETTINGS, MODULE_ID, type GraphUpdateSettings, type ScenePendingProposals, type UpdateResult, type UpdateStatus } from '../shared/index.js'
import graphUpdate, { graphUpdateService } from '../server/index.js'
import { legacySceneSourceHash, sceneContentFromEntries, v2SceneSourceHash } from '../server/messages.js'

const log = { warn() {}, info() {}, error() {}, debug() {}, trace() {}, fatal() {}, child: () => log } as unknown as FastifyBaseLogger
const DATABASE_URL = loadConfig().databaseUrl
const PREFIX = 'Test aktualizace grafu '
const PLAYER: GraphOrigin = { by: 'player' }

const config = {
  dataDir: path.join(os.tmpdir(), 'solo-rpg-graph-update-test'),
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
let repo: ModuleRepository
let app: FastifyInstance
let G: string
let counter = 0
/** Linka, scéna v ní a id postav */
let stl: string
let scene: SceneMeta
let marek: string
let adela: string

/** Stub AI: odpovědi postupně podle pořadí volání, poslední se opakuje */
const mockAi = (...contents: string[]) => {
  let call = 0
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
    const content = contents[Math.min(call++, contents.length - 1)]
    return new Response(JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 5 } }), { status: 200 })
  })
}
const respond = (...responses: object[][]) => mockAi(...responses.map(changes => JSON.stringify({ changes })))

const base = () => `/api/games/${encodeURIComponent(G)}/modules/${MODULE_ID}`
const idle = () => graphUpdateService()!.idle(G)
const status = async () => (await app.inject({ method: 'GET', url: `${base()}/status` })).json<UpdateStatus>()
const result = async (s: SceneMeta) => (await app.inject({ method: 'GET', url: `${base()}/scenes/${s.id}/result` })).json<UpdateResult>()
const update = async (s: SceneMeta) => {
  const res = await app.inject({ method: 'POST', url: `${base()}/scenes/${s.id}/update` })
  expect(res.statusCode).toBe(200)
  await idle()
  return result(s)
}
const graph = () => storage.getGraph(G)
const byName = (g: GraphSnapshot, name: string) => g.entities.find(e => e.name === name)
const linkBetween = (g: GraphSnapshot, a: string, b: string) => g.links.find(l => (l.fromId === a && l.toId === b) || (l.fromId === b && l.toId === a))
const setSettings = (settings: Partial<GraphUpdateSettings>) => host.update(G, MODULE_ID, { settings: { ...DEFAULT_SETTINGS, ...settings } })
const sceneNow = async (s: SceneMeta) => (await storage.getGame(G))!.scenes.find(x => x.id === s.id)!

/** Scéna s pár replikami */
async function playScene(title: string, storylineId: string | null): Promise<SceneMeta> {
  const created = await storage.createScene(G, {
    title,
    characters: ['Marek Sýkora', 'Adéla Novotná'],
    aiCharacters: ['Adéla Novotná'],
    storylineId,
  })
  await storage.saveSceneEntries(G, created.id, [
    { id: `${created.id}-1`, characterName: null, text: 'Ve skladu je tma, u vrat stojí hlídač.', timestamp: 1 },
    { id: `${created.id}-2`, characterName: 'Marek Sýkora', text: 'Dobrý večer, hledám Adélu.', timestamp: 2 },
  ])
  return created
}

beforeAll(async () => {
  database = await openDatabase(DATABASE_URL)
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'solo-rpg-graph-update-'))
  storage = new PostgresProvider(database.db, new FsAssetStore(path.join(tmp, 'assets')))
  generation = new GenerationRepository(database.db, name => storage.getGameRow(name))
  repo = new ModuleRepository(database.db, name => storage.getGameRow(name))
  host = new ModuleHost([graphUpdate], {
    storage,
    repo,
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
  await storage.createCharacter(G, { firstName: 'Marek', lastName: 'Sýkora', nickname: 'Marek' })
  await storage.createCharacter(G, { firstName: 'Adéla', lastName: 'Novotná', nickname: 'Adéla' })
  stl = (await storage.createGraphEntity(G, { kind: 'storyline', name: 'Noční sklady' }, PLAYER)).entityId!
  scene = await playScene('Ve skladu', stl)
  const g = await graph()
  marek = byName(g, 'Marek Sýkora')!.id
  adela = byName(g, 'Adéla Novotná')!.id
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

describe('běh aktualizace', () => {
  it('založí entity, připojí je k lince, nastaví stavy a místo scény; historie nese runId; běh je tajný', async () => {
    await setSettings({ create: { character: 'auto', location: 'auto', other: 'auto' } })
    respond([
      { op: 'createEntity', ref: 'new1', kind: 'character', name: 'Hlídač', aliases: ['noční hlídač'], state: 'Hlídá vrata.', secret: 'Je ghúl.' },
      { op: 'createEntity', ref: 'new2', kind: 'location', name: 'Sklady u lesa', state: 'Tmavé haly.' },
      { op: 'link', a: stl, b: 'new1', note: 'hlídá sklady v noci' },
      { op: 'link', a: stl, b: adela, note: 'pracuje ve skladu' },
      { op: 'updateState', id: adela, state: 'Bojí se.' },
      { op: 'updateStoryline', state: 'Marek je poprvé ve skladu.' },
      { op: 'setLocation', ref: 'new2' },
    ])
    const res = await update(scene)
    const g = await graph()
    const hlidac = byName(g, 'Hlídač')!
    expect(hlidac).toMatchObject({ kind: 'character', aliases: ['noční hlídač'], state: 'Hlídá vrata.', hasSecret: true, stateSceneId: scene.id })
    expect(byName(g, 'Sklady u lesa')).toMatchObject({ kind: 'location', state: 'Tmavé haly.' })
    expect(linkBetween(g, stl, hlidac.id)).toMatchObject({ note: 'hlídá sklady v noci', by: 'ai' })
    expect(linkBetween(g, stl, adela)?.note).toBe('pracuje ve skladu')
    expect(byName(g, 'Adéla Novotná')?.state).toBe('Bojí se.')
    expect(byName(g, 'Noční sklady')?.state).toBe('Marek je poprvé ve skladu.')
    expect((await sceneNow(scene)).location).toBe('Sklady u lesa')

    expect(res.state).toBe('processed')
    expect(res.dropped).toEqual([])
    // 2× založení, 2× vazba, stav Adély, stav linky, místo scény
    expect(res.applied.map(c => c.op).sort()).toEqual(['entity.create', 'entity.create', 'entity.update', 'entity.update', 'link.set', 'link.set', 'scene.location'])
    expect(res.applied.every(c => c.runId === res.runId && c.by === 'ai' && c.moduleId === MODULE_ID && c.sceneId === scene.id)).toBe(true)
    const run = await generation.getRun(await generation.gameId(G), res.runId!)
    expect(run).toMatchObject({ secret: true, status: 'ok', generatorId: 'update' })
  })

  it('opakovatelnost: druhý běh se stejnou odpovědí nic nezdvojí', async () => {
    const changes = [
      { op: 'createEntity', ref: 'new1', kind: 'character', name: 'Hlídač', state: 'Hlídá vrata.' },
      { op: 'link', a: stl, b: 'new1', note: 'hlídá sklady v noci' },
      { op: 'addAlias', id: adela, alias: 'skladnice' },
      { op: 'updateState', id: adela, state: 'Bojí se.' },
    ]
    respond(changes)
    await update(scene)
    const first = await graph()
    respond(changes)
    const second = await update(scene)
    const g = await graph()
    expect(g.entities).toHaveLength(first.entities.length)
    expect(g.links).toHaveLength(first.links.length)
    expect(byName(g, 'Adéla Novotná')?.aliases).toEqual(['skladnice'])
    expect(second.applied).toEqual([])
  })

  it('výsledek označí změny, které hráč vrátil přes historii jádra', async () => {
    respond([
      { op: 'updateState', id: adela, state: 'Bojí se.' },
      { op: 'addAlias', id: adela, alias: 'skladnice' },
    ])
    const res = await update(scene)
    const state = res.applied.find(c => c.field === 'state')!
    await storage.revertGraphChange(G, state.id, PLAYER)
    const after = await result(scene)
    expect(after.reverted).toEqual([state.id])
    expect(byName(await graph(), 'Adéla Novotná')?.state).toBe('')
  })

  it('hráčská postava se k lince nepřipojí, její stav se změní', async () => {
    respond([
      { op: 'link', a: stl, b: marek, note: 'vyšetřuje sklady' },
      { op: 'updateState', id: marek, state: 'Unavený.' },
    ])
    const res = await update(scene)
    const g = await graph()
    expect(linkBetween(g, stl, marek)).toBeUndefined()
    expect(byName(g, 'Marek Sýkora')?.state).toBe('Unavený.')
    expect(res.dropped).toEqual([expect.objectContaining({ op: 'link', reason: 'postava hráče se k lince nepřipojuje' })])
  })

  it('postava hráče podle příznaku postavy: ostatní postavy scény (i bez 🤖) se připojí k lince, i když vazbu AI nenapíše', async () => {
    await storage.updateCharacter(G, marek, { firstName: 'Marek', lastName: 'Sýkora', nickname: 'Marek', player: true })
    const own = await storage.createScene(G, { title: 'Bez robota', characters: ['Marek Sýkora', 'Adéla Novotná'], aiCharacters: [], storylineId: stl })
    await storage.saveSceneEntries(G, own.id, [{ id: `${own.id}-1`, characterName: 'Adéla Novotná', text: 'Pojď dál.', timestamp: 1 }])
    respond([{ op: 'link', a: stl, b: marek, note: 'vyšetřuje sklady' }])
    const res = await update(own)
    const g = await graph()
    expect(linkBetween(g, stl, adela)).toMatchObject({ note: 'Vystupuje ve scéně „Bez robota“.', by: 'ai' })
    expect(linkBetween(g, stl, marek)).toBeUndefined()
    expect(res.dropped).toEqual([expect.objectContaining({ op: 'link', reason: 'postava hráče se k lince nepřipojuje' })])
    expect(res.applied.filter(c => c.op === 'link.set')).toHaveLength(1)
    expect(byName(g, 'Marek Sýkora')?.player).toBe(true)
  })

  it('postava, která ve scéně mluvila a pak byla odebrána, se k lince připojí také', async () => {
    await storage.updateCharacter(G, marek, { firstName: 'Marek', lastName: 'Sýkora', nickname: 'Marek', player: true })
    const own = await storage.createScene(G, { title: 'Odchod', characters: ['Marek Sýkora', 'Adéla Novotná'], storylineId: stl })
    await storage.saveSceneEntries(G, own.id, [{ id: `${own.id}-1`, characterName: 'Adéla Novotná', text: 'Už musím jít.', timestamp: 1 }])
    await storage.updateScene(G, own.id, { title: 'Odchod', characters: ['Marek Sýkora'] })
    respond([])
    await update(own)
    expect(linkBetween(await graph(), stl, adela)).toMatchObject({ note: 'Vystupuje ve scéně „Odchod“.', by: 'ai' })
  })

  it('scéna bez linky: entity a vazby mezi nimi vzniknou, k lince nic; po přiřazení linky ji druhý běh připojí', async () => {
    const free = await playScene('Mimo linku', null)
    respond([
      { op: 'createEntity', ref: 'new1', kind: 'character', name: 'Hlídač', state: 'Hlídá vrata.' },
      { op: 'link', a: 'new1', b: adela, note: 'kolega z noční směny' },
      { op: 'link', a: stl, b: 'new1', note: 'hlídá sklady' },
      { op: 'updateStoryline', state: 'Něco.' },
    ])
    const res = await update(free)
    let g = await graph()
    const hlidac = byName(g, 'Hlídač')!.id
    expect(linkBetween(g, hlidac, adela)?.note).toBe('kolega z noční směny')
    expect(linkBetween(g, stl, hlidac)).toBeUndefined()
    expect(byName(g, 'Noční sklady')?.state).toBe('')
    expect(res.dropped.map(d => d.reason)).toEqual(['scéna nepatří do žádné dějové linky', 'scéna nepatří do žádné dějové linky'])
    expect((await status()).unprocessed).not.toContain(free.id)

    await storage.setScenesStoryline(G, [free.id], stl, PLAYER)
    expect((await status()).unprocessed).toContain(free.id)
    respond([
      { op: 'createEntity', ref: 'new1', kind: 'character', name: 'Hlídač', state: 'Hlídá vrata.' },
      { op: 'link', a: stl, b: 'new1', note: 'hlídá sklady' },
    ])
    await update(await sceneNow(free))
    g = await graph()
    expect(g.entities.filter(e => e.name === 'Hlídač')).toHaveLength(1)
    expect(linkBetween(g, stl, hlidac)?.note).toBe('hlídá sklady')
    expect((await status()).unprocessed).not.toContain(free.id)
  })

  it('starší scéna nezmění novější stav (hlášeno jako přeskočené), nová vazba vznikne', async () => {
    const later = await playScene('Později', stl)
    await storage.updateGraphEntity(G, adela, { state: 'Zemřela.' }, { by: 'ai', sceneId: later.id })
    respond([
      { op: 'updateState', id: adela, state: 'Žije a bojí se.' },
      { op: 'createEntity', ref: 'new1', kind: 'other', name: 'Vectra Logistics', state: 'Firma.' },
      { op: 'link', a: adela, b: 'new1', note: 'pracuje pro ni' },
    ])
    const res = await update(scene)
    const g = await graph()
    expect(byName(g, 'Adéla Novotná')?.state).toBe('Zemřela.')
    expect(res.skipped).toEqual([expect.objectContaining({ op: 'entity.update', field: 'state', skipped: 'newer', entityId: adela })])
    expect(linkBetween(g, adela, byName(g, 'Vectra Logistics')!.id)?.note).toBe('pracuje pro ni')
  })

  it('místa jsou výchozí „rovnou“', () => {
    expect(DEFAULT_SETTINGS.create.location).toBe('auto')
  })

  it('místa „zeptat se“: návrh místo založení; přijetí založí i s vazbami a místem scény, odmítnutí ne', async () => {
    await setSettings({ create: { character: 'auto', location: 'ask', other: 'auto' } })
    respond([
      { op: 'createEntity', ref: 'new1', kind: 'location', name: 'Vrátnice', state: 'Malá budka.' },
      { op: 'createEntity', ref: 'new2', kind: 'location', name: 'Hala', state: 'Velká hala.', parentRef: 'new1' },
      { op: 'link', a: stl, b: 'new1', note: 'vchod do skladu' },
      { op: 'setLocation', ref: 'new1' },
    ])
    const res = await update(scene)
    expect(byName(await graph(), 'Vrátnice')).toBeUndefined()
    expect(res.proposals.map(p => [p.name, p.status])).toEqual([
      ['Vrátnice', 'pending'],
      ['Hala', 'pending'],
    ])
    const [vratnice, hala] = res.proposals
    expect(vratnice).toMatchObject({ sceneLocation: true, links: [{ otherId: stl, note: 'vchod do skladu' }] })
    expect(hala.parentProposalId).toBe(vratnice.id)
    expect((await status()).pendingProposals).toBe(2)
    const list = await app.inject({ method: 'GET', url: `${base()}/proposals` })
    expect(list.json<ScenePendingProposals[]>().map(g => [g.sceneId, g.proposals.map(p => p.name)])).toEqual([[scene.id, ['Vrátnice', 'Hala']]])

    const accepted = await app.inject({ method: 'POST', url: `${base()}/scenes/${scene.id}/proposals/${vratnice.id}/accept`, payload: { name: 'Vrátnice u brány' } })
    expect(accepted.statusCode).toBe(200)
    const g = await graph()
    const created = byName(g, 'Vrátnice u brány')!
    expect(created).toMatchObject({ kind: 'location', state: 'Malá budka.' })
    expect(linkBetween(g, stl, created.id)?.note).toBe('vchod do skladu')
    expect((await sceneNow(scene)).location).toBe('Vrátnice u brány')

    const rejected = await app.inject({ method: 'POST', url: `${base()}/scenes/${scene.id}/proposals/${hala.id}/reject` })
    expect(rejected.json<UpdateResult>().proposals.map(p => p.status)).toEqual(['accepted', 'rejected'])
    expect(byName(await graph(), 'Hala')).toBeUndefined()
    const again = await app.inject({ method: 'POST', url: `${base()}/scenes/${scene.id}/proposals/${hala.id}/accept` })
    expect(again.statusCode).toBe(400)
    expect((await status()).pendingProposals).toBe(0)
    expect((await app.inject({ method: 'GET', url: `${base()}/proposals` })).json()).toEqual([])
  })

  it('stejný návrh ze dvou scén: druhé přijetí použije entitu z prvního a doplní jen místo scény', async () => {
    await setSettings({ create: { character: 'auto', location: 'ask', other: 'auto' } })
    const second = await playScene('Zase ve skladu', stl)
    const proposeBar = () => respond([
      { op: 'createEntity', ref: 'new1', kind: 'location', name: 'Markův byt', state: 'Malý byt.' },
      { op: 'setLocation', ref: 'new1' },
    ])
    proposeBar()
    const [first] = (await update(scene)).proposals
    proposeBar()
    const [again] = (await update(second)).proposals
    expect((await status()).pendingProposals).toBe(2)

    for (const [s, p] of [[scene, first], [second, again]] as const) {
      const res = await app.inject({ method: 'POST', url: `${base()}/scenes/${s.id}/proposals/${p.id}/accept`, payload: { state: s === scene ? 'Malý byt.' : 'Jiný popis.' } })
      expect(res.statusCode).toBe(200)
    }
    const g = await graph()
    const bars = g.entities.filter(e => e.name === 'Markův byt')
    expect(bars).toHaveLength(1)
    expect(bars[0].state).toBe('Malý byt.')
    expect((await sceneNow(scene)).location).toBe('Markův byt')
    expect((await sceneNow(second)).location).toBe('Markův byt')
    expect((await status()).pendingProposals).toBe(0)
  })

  it('kolize jména použije existující entitu a nezmění její stav', async () => {
    await storage.createGraphEntity(G, { kind: 'character', name: 'Hlídač', state: 'Starý stav.' }, PLAYER)
    respond([
      { op: 'createEntity', ref: 'new1', kind: 'character', name: 'hlídač', state: 'Nový stav.' },
      { op: 'link', a: stl, b: 'new1', note: 'hlídá sklady' },
    ])
    await update(scene)
    const g = await graph()
    const all = g.entities.filter(e => e.name.toLowerCase() === 'hlídač')
    expect(all).toHaveLength(1)
    expect(all[0].state).toBe('Starý stav.')
    expect(linkBetween(g, stl, all[0].id)?.note).toBe('hlídá sklady')
  })

  it('věta vazby od hráče zůstane', async () => {
    await storage.setGraphLink(G, stl, adela, { note: 'hráčova věta' }, PLAYER)
    respond([{ op: 'link', a: adela, b: stl, note: 'jiná věta' }])
    const res = await update(scene)
    expect(linkBetween(await graph(), stl, adela)).toMatchObject({ note: 'hráčova věta', by: 'player' })
    expect(res.dropped).toEqual([expect.objectContaining({ reason: 'větu vazby napsal hráč' })])
  })

  it('AI nezaloží dějovou linku a nezná neexistující id', async () => {
    respond([
      { op: 'createEntity', ref: 'new1', kind: 'storyline', name: 'Nová linka', state: '' },
      { op: 'updateState', id: 'chr_neexistuje', state: 'x' },
    ])
    const res = await update(scene)
    expect(byName(await graph(), 'Nová linka')).toBeUndefined()
    expect(res.dropped.map(d => d.reason)).toEqual(['dějové linky zakládá hráč', 'entita neexistuje'])
  })

  it('prázdnou scénu tlačítko odmítne', async () => {
    const empty = await storage.createScene(G, { title: 'Prázdná', storylineId: stl })
    const res = await app.inject({ method: 'POST', url: `${base()}/scenes/${empty.id}/update` })
    expect(res.statusCode).toBe(400)
    expect((await status()).unprocessed).not.toContain(empty.id)
  })
})

describe('kdy běží', () => {
  it('hook po shrnutí zařadí scénu; dvě shrnutí se zpracují v pořadí; bez automatiky se nezařadí', async () => {
    const second = await playScene('Druhá', stl)
    respond(
      [{ op: 'createEntity', ref: 'new1', kind: 'other', name: 'První', state: '' }],
      [{ op: 'createEntity', ref: 'new1', kind: 'other', name: 'Druhá věc', state: '' }],
    )
    await Promise.all([host.sceneSaved(G, scene.id, '', 'Shrnutí 1'), host.sceneSaved(G, second.id, '', 'Shrnutí 2')])
    await idle()
    const created = (await storage.listGraphChanges(G, { limit: 50 })).filter(c => c.op === 'entity.create' && c.by === 'ai').reverse()
    expect(created.map(c => c.sceneId)).toEqual([scene.id, second.id])

    await setSettings({ autoOnSummary: false })
    const fetch = respond([])
    fetch.mockClear()
    await host.sceneSaved(G, scene.id, 'Shrnutí 1', 'Nové shrnutí')
    await idle()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('scéna mimo příběh se nezpracuje, nepočítá a tlačítko ji odmítne', async () => {
    const side = await playScene('Zkouška', stl)
    expect((await status()).unprocessed).toEqual([scene.id, side.id])
    await storage.updateScene(G, side.id, { title: 'Zkouška', offStory: true })
    expect((await status()).unprocessed).toEqual([scene.id])
    const res = await app.inject({ method: 'POST', url: `${base()}/scenes/${side.id}/update` })
    expect(res.statusCode).toBe(400)
    expect((await result(side)).state).toBe('offStory')
  })

  it('dohnání zpracuje nezpracované scény v pořadí děje', async () => {
    const free = await playScene('Bez linky', null)
    const before = await status()
    expect(before.unprocessed).toEqual([scene.id, free.id])
    expect(before.unprocessedWithoutStoryline).toBe(1)
    expect(before.unprocessedChanged).toEqual([])
    respond([{ op: 'createEntity', ref: 'a', kind: 'other', name: 'Věc A', state: '' }], [{ op: 'createEntity', ref: 'b', kind: 'other', name: 'Věc B', state: '' }])
    const res = await app.inject({ method: 'POST', url: `${base()}/catch-up` })
    expect(res.json<UpdateStatus>().queued.length + (res.json<UpdateStatus>().running ? 1 : 0)).toBe(2)
    await idle()
    const created = (await storage.listGraphChanges(G, { limit: 50 })).filter(c => c.op === 'entity.create' && c.by === 'ai').reverse()
    expect(created.map(c => c.sceneId)).toEqual([scene.id, free.id])
    expect((await status()).unprocessed).toEqual([])
  })

  it('přejmenování vypravěče, postavy ani její přezdívka scénu nezmění, změna textu ano', async () => {
    respond([])
    await update(scene)
    expect((await status()).unprocessed).toEqual([])
    const setup = (await storage.getGame(G))!.setup
    await storage.saveSetup(G, { backgroundImage: setup.backgroundImage, narratorName: 'Storyteller', rules: setup.rules, proseFonts: setup.proseFonts, preferences: setup.preferences })
    const marekCharacter = setup.characters.find(c => c.name === 'Marek Sýkora')!
    await storage.updateCharacter(G, marekCharacter.id, { firstName: 'Marek', lastName: 'Sýkora', nickname: 'Márty' })
    expect((await status()).unprocessed).toEqual([])
    await storage.updateCharacter(G, marekCharacter.id, { firstName: 'Marek', lastName: 'Dvořák', nickname: 'Márty' })
    expect((await storage.getSceneEntries(G, scene.id))![1]!.characterName).toBe('Marek Dvořák')
    expect((await status()).unprocessed).toEqual([])
    await storage.saveSceneEntries(G, scene.id, [
      { id: `${scene.id}-1`, characterName: null, text: 'Ve skladu je tma, u vrat nikdo nestojí.', timestamp: 1 },
    ])
    expect((await status()).unprocessed).toEqual([scene.id])
    expect((await status()).unprocessedChanged).toEqual([scene.id])
  })

  it('starý otisk z přepisu, který sedí, se převede na nový; nesedící scénu ohlásí', async () => {
    respond([])
    await update(scene)
    const gameId = await repo.gameId(G)
    const row = (await repo.getData(gameId, MODULE_ID, 'scene', scene.id))!
    const transcript = '**Vypravěč**: Ve skladu je tma, u vrat stojí hlídač.\n\n**Marek**: Dobrý večer, hledám Adélu.'
    const legacy = { ...(row.data as object), sourceHash: legacySceneSourceHash(transcript, '') }
    await repo.setData(gameId, MODULE_ID, 'scene', scene.id, legacy, row.schemaVersion)
    expect((await status()).unprocessed).toEqual([])
    const upgraded = (await repo.getData(gameId, MODULE_ID, 'scene', scene.id))!.data as { sourceHash: string }
    expect(upgraded.sourceHash).toMatch(/^v3:/)

    // Otisk v2 (postavy jménem) se převede taky
    const v2 = v2SceneSourceHash(sceneContentFromEntries((await storage.getSceneEntries(G, scene.id))!), '')
    await repo.setData(gameId, MODULE_ID, 'scene', scene.id, { ...legacy, sourceHash: v2 }, row.schemaVersion)
    expect((await status()).unprocessed).toEqual([])
    expect(((await repo.getData(gameId, MODULE_ID, 'scene', scene.id))!.data as { sourceHash: string }).sourceHash).toMatch(/^v3:/)

    await repo.setData(gameId, MODULE_ID, 'scene', scene.id, { ...legacy, sourceHash: legacySceneSourceHash(transcript.replace('Vypravěč', 'Storyteller'), '') }, row.schemaVersion)
    expect((await status()).unprocessed).toEqual([scene.id])
  })

  it('chyba AI se zapíše do stavu a fronta pokračuje', async () => {
    mockAi('tohle není JSON')
    await update(scene)
    const s = await status()
    expect(s.lastError).toMatchObject({ sceneId: scene.id, sceneTitle: 'Ve skladu' })
    expect(s.unprocessed).toContain(scene.id)
  })
})

it('scénu 🔞 zpracuje stejná AI jako běžnou – ve výchozím stavu ta s restrikcemi', async () => {
  await storage.updateScene(G, scene.id, { title: scene.title, summary: 'Noc ve skladu.', adult: true })
  respond([])
  await update(scene)
  const [run] = await generation.listRuns(await generation.gameId(G), { limit: 1 })
  expect((await generation.getRun(await generation.gameId(G), run.id))!.trace).toMatchObject({ ai: { usage: 'update', name: 'AI s restrikcemi' } })
})

describe('uzavření linky', () => {
  const close = (id: string) => app.inject({ method: 'POST', url: `${base()}/storylines/${id}/close` })

  it('AI napíše shrnutí linky a stav nadřazené, linka se uzavře; vše jedním během, který jde vrátit', async () => {
    const parent = (await storage.createGraphEntity(G, { kind: 'storyline', name: 'Práce pro Vectru', state: 'Marek pracuje pro firmu.' }, PLAYER)).entityId!
    await storage.updateGraphEntity(G, stl, { parentId: parent }, PLAYER)
    await storage.updateScene(G, scene.id, { title: scene.title, summary: 'Marek ve skladu potkal hlídače.' })
    const fetch = mockAi('```json\n{ "summary": "Marek prošel sklady a našel stopu.", "parentState": "Marek našel ve skladu stopu." }\n```')
    const res = await close(stl)
    expect(res.statusCode).toBe(200)
    const body = res.json<{ runId: string; applied: { op: string; field?: string }[] }>()
    const prompt = JSON.parse(fetch.mock.calls[0][1]!.body as string).messages[1].content as string
    expect(prompt).toContain('## Uzavíraná linka: Noční sklady')
    expect(prompt).toContain('## Nadřazená linka: Práce pro Vectru')
    expect(prompt).toContain('Marek ve skladu potkal hlídače.')

    let g = await graph()
    expect(byName(g, 'Noční sklady')).toMatchObject({ state: 'Marek prošel sklady a našel stopu.', status: 'closed' })
    expect(byName(g, 'Práce pro Vectru')?.state).toBe('Marek našel ve skladu stopu.')
    expect(body.applied.map(c => c.field).sort()).toEqual(['state', 'state', 'status'])
    const run = await generation.getRun(await generation.gameId(G), body.runId)
    expect(run).toMatchObject({ generatorId: 'close', status: 'ok', secret: true, sceneId: scene.id })

    expect((await close(stl)).statusCode).toBe(400)
    await storage.revertGraphRun(G, body.runId, PLAYER)
    g = await graph()
    expect(byName(g, 'Noční sklady')).toMatchObject({ state: '', status: 'active' })
    expect(byName(g, 'Práce pro Vectru')?.state).toBe('Marek pracuje pro firmu.')
  })

  it('linku uzavírá stejná AI jako u běžných scén, i když končí scénou 🔞', async () => {
    await storage.updateScene(G, scene.id, { title: scene.title, summary: 'Marek vešel do skladu.' })
    const last = await storage.createScene(G, { title: 'Ráno', storylineId: stl })
    await storage.updateScene(G, last.id, { title: last.title, summary: 'Noc ve skladu.', adult: true })
    mockAi('{ "summary": "Celkové shrnutí linky." }')
    const { runId } = (await close(stl)).json<{ runId: string }>()
    const run = await generation.getRun(await generation.gameId(G), runId)
    expect(run).toMatchObject({ sceneId: last.id, trace: { ai: { usage: 'update', name: 'AI s restrikcemi' } } })
  })

  it('linka bez scén se jen uzavře, bez AI', async () => {
    const empty = (await storage.createGraphEntity(G, { kind: 'storyline', name: 'Prázdná linka' }, PLAYER)).entityId!
    const fetch = mockAi('{}')
    const res = await close(empty)
    expect(res.json()).toMatchObject({ runId: null })
    expect(fetch).not.toHaveBeenCalled()
    expect(byName(await graph(), 'Prázdná linka')?.status).toBe('closed')
  })

  it('aktualizace grafu stav uzavřené linky nemění, ostatní změny provede', async () => {
    await storage.updateScene(G, scene.id, { title: scene.title, summary: 'Marek ve skladu potkal hlídače.' })
    mockAi('{ "summary": "Celkové shrnutí linky." }')
    expect((await close(stl)).statusCode).toBe(200)
    respond([
      { op: 'updateStoryline', state: 'Stav po scéně.' },
      { op: 'updateState', id: stl, state: 'Jiný stav.' },
      { op: 'updateState', id: adela, state: 'Bojí se.' },
    ])
    const res = await update(scene)
    const g = await graph()
    expect(byName(g, 'Noční sklady')).toMatchObject({ state: 'Celkové shrnutí linky.', status: 'closed' })
    expect(byName(g, 'Adéla Novotná')?.state).toBe('Bojí se.')
    expect(res.dropped.map(d => d.reason)).toEqual(['linka je uzavřená – její stav je celkové shrnutí', 'linka je uzavřená – její stav je celkové shrnutí'])
  })

  it('odpověď bez shrnutí linku neuzavře', async () => {
    mockAi('{ "parentState": "x" }')
    const res = await close(stl)
    expect(res.statusCode).toBeGreaterThanOrEqual(400)
    expect(byName(await graph(), 'Noční sklady')?.status).toBe('active')
  })
})
