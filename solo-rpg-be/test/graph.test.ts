import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import Fastify, { type FastifyInstance } from 'fastify'
import type { GraphChange, GraphOrigin, GraphSnapshot, GraphWriteResult } from '@solo-rpg/shared'
import { openDatabase, type Database } from '../src/storage/db.js'
import { FsAssetStore } from '../src/storage/AssetStore.js'
import { PostgresProvider } from '../src/storage/PostgresProvider.js'
import { parseFields } from '../src/storage/kinds.js'
import { ConflictError, ValidationError } from '../src/vault/StorageProvider.js'
import { registerGraphRoutes } from '../src/routes/graph.js'
import { sendError } from '../src/routes/games.js'

/** Graf entit v jádru (docs/TASK_GRAPH_2_CORE.md, fáze 1) nad skutečným Postgresem */
const DATABASE_URL = process.env.DATABASE_URL ?? 'postgres://solo:solo@localhost:5432/solo_rpg'

let database: Database
let tmp: string
let storage: PostgresProvider
let app: FastifyInstance
const G = `Test graf ${Date.now()}`
const player: GraphOrigin = { by: 'player' }

beforeAll(async () => {
  database = await openDatabase(DATABASE_URL)
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'solo-rpg-graph-'))
  storage = new PostgresProvider(database.db, new FsAssetStore(path.join(tmp, 'assets')))
  await storage.createGame(G)
  app = Fastify({ logger: false })
  app.setErrorHandler((error, _request, reply) => sendError(reply, error))
  registerGraphRoutes(app, () => storage)
  await app.ready()
})

afterAll(async () => {
  await app?.close()
  for (const g of await storage.listGames()) if (g.name.startsWith('Test graf ')) await storage.deleteGame(g.name)
  await database.close()
  await fs.rm(tmp, { recursive: true, force: true })
})

async function create(input: Parameters<PostgresProvider['createGraphEntity']>[1], origin: GraphOrigin = player): Promise<string> {
  const result = await storage.createGraphEntity(G, input, origin)
  return result.entityId as string
}

async function entity(id: string) {
  const graph = await storage.getGraph(G)
  return graph.entities.find(e => e.id === id)
}

describe('entity grafu', () => {
  it('založí, upraví a smaže entitu každého druhu', async () => {
    const storyline = await create({ kind: 'storyline', name: 'Noční sklady', state: 'Marek má zjistit, co se děje.' })
    const location = await create({ kind: 'location', name: 'Sklady u lesa' })
    const other = await create({ kind: 'other', name: 'Vectra Logistics', aliases: ['firma', 'Vectra Logistics', ' firma '] })
    const character = await create({ kind: 'character', name: 'Martin Novák Starší' })

    const graph = await storage.getGraph(G)
    expect(graph.entities.find(e => e.id === storyline)).toMatchObject({ kind: 'storyline', status: 'active', parentId: null, state: 'Marek má zjistit, co se děje.' })
    expect(graph.entities.find(e => e.id === location)).toMatchObject({ kind: 'location', parentId: null })
    expect(graph.entities.find(e => e.id === other)?.aliases).toEqual(['firma'])
    expect(storyline).toMatch(/^stl_/)
    expect(other).toMatch(/^oth_/)

    // Postava přes graf: jméno = první slovo, příjmení = zbytek, přezdívka = jméno
    const chr = (await storage.getGame(G))!.setup.characters.find(c => c.id === character)
    expect(chr).toMatchObject({ firstName: 'Martin', lastName: 'Novák Starší', nickname: 'Martin', name: 'Martin Novák Starší' })
    await expect(storage.updateGraphEntity(G, character, { name: 'Jiný' }, player)).rejects.toBeInstanceOf(ValidationError)

    for (const id of [storyline, location, other]) {
      await storage.updateGraphEntity(G, id, { notes: 'poznámka hráče', state: 'nový stav' }, player)
      expect(await entity(id)).toMatchObject({ notes: 'poznámka hráče', state: 'nový stav' })
    }
    await storage.updateGraphEntity(G, other, { name: 'Vectra' }, player)
    expect((await entity(other))?.name).toBe('Vectra')

    for (const id of [storyline, location, other, character]) await storage.deleteGraphEntity(G, id, player)
    expect((await storage.getGraph(G)).entities.filter(e => [storyline, location, other, character].includes(e.id))).toEqual([])
  })

  it('kolize jména vrací id existující entity', async () => {
    const id = await create({ kind: 'other', name: 'Klan Brujah' })
    const error = await storage.createGraphEntity(G, { kind: 'other', name: 'klan brujah' }, player).catch(e => e)
    expect(error).toBeInstanceOf(ConflictError)
    expect((error as ConflictError).existingId).toBe(id)
    // Jiný druh smí mít stejné jméno
    await expect(create({ kind: 'location', name: 'Klan Brujah' })).resolves.toMatch(/^loc_/)
  })

  it('rodič linky a místa; cyklus je odmítnut', async () => {
    const parent = await create({ kind: 'storyline', name: 'Práce od Vectra Logistics' })
    const child = await create({ kind: 'storyline', name: 'První návštěva skladu', parentId: parent })
    expect((await entity(child))?.parentId).toBe(parent)
    await expect(storage.updateGraphEntity(G, parent, { parentId: child }, player)).rejects.toBeInstanceOf(ValidationError)
    await expect(storage.updateGraphEntity(G, parent, { parentId: parent }, player)).rejects.toBeInstanceOf(ValidationError)

    const warehouses = await create({ kind: 'location', name: 'Sklady Vectra Logistics' })
    const office = await create({ kind: 'location', name: 'Kancelář', parentId: warehouses })
    expect((await entity(office))?.parentId).toBe(warehouses)
    await expect(storage.updateGraphEntity(G, warehouses, { parentId: office }, player)).rejects.toBeInstanceOf(ValidationError)
    // Rodič jiného druhu neexistuje
    await expect(storage.updateGraphEntity(G, office, { parentId: parent }, player)).rejects.toThrow()
  })
})

describe('vazby', () => {
  it('mezi dvojicí je jedna vazba bez ohledu na směr; uloží se věta a autor', async () => {
    const a = await create({ kind: 'character', name: 'Zadavatel Jedna' })
    const b = await create({ kind: 'other', name: 'Firma A' })
    await storage.setGraphLink(G, a, b, { note: 'pracuje pro ni' }, player)
    await storage.setGraphLink(G, b, a, { note: 'zaměstnává ho' }, player)
    const between = (await storage.getGraph(G)).links.filter(l => [l.fromId, l.toId].includes(a) && [l.fromId, l.toId].includes(b))
    expect(between).toHaveLength(1)
    expect(between[0]).toMatchObject({ fromId: b, toId: a, note: 'zaměstnává ho', by: 'player' })

    await storage.removeGraphLink(G, a, b, player)
    expect((await storage.getGraph(G)).links.some(l => l.fromId === a || l.toId === a)).toBe(false)
    await expect(storage.setGraphLink(G, a, a, { note: 'x' }, player)).rejects.toBeInstanceOf(ValidationError)
  })
})

describe('scény a dějové linky', () => {
  it('přiřazení, hromadné přiřazení, linka předchozí scény u nové scény', async () => {
    const line = await create({ kind: 'storyline', name: 'Linka scén' })
    const s1 = await storage.createScene(G, { title: 'Linka 1' })
    expect(s1.storylineId).toBeNull()

    // Nová scéna převezme linku scény, za kterou se vkládá
    await storage.setScenesStoryline(G, [s1.id], line, player)
    const s2 = await storage.createScene(G, { title: 'Linka 2' })
    expect(s2.storylineId).toBe(line)
    // Výslovné null má přednost
    const s3 = await storage.createScene(G, { title: 'Linka 3', storylineId: null })
    expect(s3.storylineId).toBeNull()
    // Předchozí scéna bez linky → žádná
    const s4 = await storage.createScene(G, { title: 'Linka 4' })
    expect(s4.storylineId).toBeNull()

    await storage.setScenesStoryline(G, [s3.id, s4.id], line, player)
    const scenes = await storage.listScenes(G)
    expect(scenes.filter(s => [s1.id, s2.id, s3.id, s4.id].includes(s.id)).map(s => s.storylineId)).toEqual([line, line, line, line])

    // Uzavřená linka předchozí scény se nové scéně nepřiřadí
    await storage.updateGraphEntity(G, line, { status: 'closed' }, player)
    expect((await storage.createScene(G, { title: 'Linka 5' })).storylineId).toBeNull()

    // Smazání linky ji odebere i scénám
    await storage.updateGraphEntity(G, line, { status: 'active' }, player)
    await storage.deleteGraphEntity(G, line, player)
    expect((await storage.createScene(G, { title: 'Linka 6' })).storylineId).toBeNull()
    expect((await storage.listScenes(G)).find(s => s.id === s1.id)?.storylineId).toBeNull()
  })

  it('úprava scény mění linku a zapíše ji do historie', async () => {
    const line = await create({ kind: 'storyline', name: 'Linka úpravy' })
    const scene = await storage.createScene(G, { title: 'Úprava linky', storylineId: null })
    const updated = await storage.updateScene(G, scene.id, { title: scene.title, storylineId: line })
    expect(updated.storylineId).toBe(line)
    const changes = await storage.listGraphChanges(G, { sceneId: scene.id })
    expect(changes[0]).toMatchObject({ op: 'scene.storyline', before: null, after: line, by: 'player' })
  })
})

describe('sloučení', () => {
  it('přenese vazby, další jména a scény; kolizní vazby spojí', async () => {
    const keep = await create({ kind: 'character', name: 'Hlídač Velký', aliases: ['hlídač'] })
    const remove = await create({ kind: 'character', name: 'Noční Hlídač', aliases: ['strážný'], state: 'hlídá sklady', notes: 'nemá rád psy' })
    const firm = await create({ kind: 'other', name: 'Firma Sloučení' })
    const line = await create({ kind: 'storyline', name: 'Linka sloučení' })
    await storage.setGraphLink(G, keep, firm, { note: 'noční ostraha' }, player)
    await storage.setGraphLink(G, remove, firm, { note: 'dostává od ní výplatu' }, player)
    await storage.setGraphLink(G, line, remove, { note: 'hlídá sklady' }, player)
    const scene = await storage.createScene(G, { title: 'Sloučení scéna', characters: ['Noční Hlídač'] })

    await storage.mergeGraphEntities(G, keep, remove, player)
    const graph = await storage.getGraph(G)
    expect(graph.entities.some(e => e.id === remove)).toBe(false)
    const kept = graph.entities.find(e => e.id === keep)!
    expect(kept.aliases).toEqual(['hlídač', 'Noční Hlídač', 'strážný'])
    expect(kept.state).toBe('hlídá sklady')
    expect(kept.notes).toBe('nemá rád psy')
    const firmLinks = graph.links.filter(l => [l.fromId, l.toId].includes(firm))
    expect(firmLinks).toHaveLength(1)
    expect(firmLinks[0].note).toBe('noční ostraha dostává od ní výplatu')
    expect(graph.links.find(l => l.fromId === line)?.toId).toBe(keep)
    expect((await storage.listScenes(G)).find(s => s.id === scene.id)?.characters).toEqual(['Hlídač Velký'])
  })
})

describe('historie změn', () => {
  it('každá změna má záznam s před/po a původem; filtr podle entity', async () => {
    const id = await create({ kind: 'location', name: 'Historie místo', state: 'první' }, { by: 'ai', runId: 'run-h1', moduleId: 'test' })
    await storage.updateGraphEntity(G, id, { state: 'druhý' }, player)
    const changes = await storage.listGraphChanges(G, { entityId: id })
    expect(changes.map(c => c.op)).toEqual(['entity.update', 'entity.create'])
    expect(changes[0]).toMatchObject({ field: 'state', before: 'první', after: 'druhý', by: 'player' })
    expect(changes[1]).toMatchObject({ by: 'ai', runId: 'run-h1', moduleId: 'test', before: null })
    expect((await storage.listGraphChanges(G, { runId: 'run-h1' })).map(c => c.id)).toEqual([changes[1].id])
  })

  it('vrácení jedné změny i celého běhu', async () => {
    const scene = await storage.createScene(G, { title: 'Historie scéna', storylineId: null })
    const id = await create({ kind: 'other', name: 'Historie entita', state: 'původní' })
    const run: GraphOrigin = { by: 'ai', runId: 'run-h2', sceneId: scene.id }
    await storage.updateGraphEntity(G, id, { state: 'od AI' }, run)
    const created = await storage.createGraphEntity(G, { kind: 'character', name: 'Nový Pomocník' }, run)
    await storage.setGraphLink(G, id, created.entityId!, { note: 'najala ho' }, run)

    // Jedna změna
    const stateChange = (await storage.listGraphChanges(G, { entityId: id })).find(c => c.field === 'state')!
    await storage.revertGraphChange(G, stateChange.id, player)
    expect((await entity(id))?.state).toBe('původní')
    await expect(storage.revertGraphChange(G, stateChange.id, player)).rejects.toBeInstanceOf(ValidationError)

    // Zbytek běhu (vazba, pak založení postavy) – vrácená změna se nevrací znovu
    const result = await storage.revertGraphRun(G, 'run-h2', player)
    expect(result.applied.map(c => c.op)).toEqual(['link.remove', 'entity.delete'])
    const graph = await storage.getGraph(G)
    expect(graph.entities.some(e => e.id === created.entityId)).toBe(false)
    expect(graph.links.some(l => l.fromId === id || l.toId === id)).toBe(false)
  })

  it('založení nejde vrátit, když na entitu něco navázalo; smazání jde vrátit i s vazbami', async () => {
    const a = await create({ kind: 'other', name: 'Vracení A' })
    const b = await create({ kind: 'other', name: 'Vracení B' })
    await storage.setGraphLink(G, a, b, { note: 'souvisí' }, player)
    const createA = (await storage.listGraphChanges(G, { entityId: a })).find(c => c.op === 'entity.create')!
    await expect(storage.revertGraphChange(G, createA.id, player)).rejects.toBeInstanceOf(ValidationError)

    await storage.deleteGraphEntity(G, a, player)
    const deletion = (await storage.listGraphChanges(G, { entityId: a }))[0]
    expect(deletion.op).toBe('entity.delete')
    await storage.revertGraphChange(G, deletion.id, player)
    const graph = await storage.getGraph(G)
    expect(graph.entities.some(e => e.id === a)).toBe(true)
    expect(graph.links.some(l => l.fromId === a && l.toId === b)).toBe(true)
  })

  it('obnovit verzi nastaví pole na hodnotu ze starší změny', async () => {
    const id = await create({ kind: 'other', name: 'Verze', state: 'v1' })
    await storage.updateGraphEntity(G, id, { state: 'v2' }, player)
    await storage.updateGraphEntity(G, id, { state: 'v3' }, player)
    const first = (await storage.listGraphChanges(G, { entityId: id })).find(c => c.after === 'v2')!
    await storage.restoreGraphChange(G, first.id, 'after', player)
    expect((await entity(id))?.state).toBe('v2')
  })
})

describe('ochrana před návratem děje', () => {
  it('změna od AI ze starší scény se nepřepíše novější stav; nová vazba projde', async () => {
    const s12 = await storage.createScene(G, { title: 'Ochrana 12', storylineId: null })
    const s40 = await storage.createScene(G, { title: 'Ochrana 40', storylineId: null })
    const s41 = await storage.createScene(G, { title: 'Ochrana 41', storylineId: null })
    const adela = await create({ kind: 'character', name: 'Adéla Ochrana' })
    const firm = await create({ kind: 'other', name: 'Firma Ochrana' })
    await storage.updateGraphEntity(G, adela, { state: 'zemřela ve skladu' }, { by: 'ai', sceneId: s40.id })
    expect((await entity(adela))?.stateSceneId).toBe(s40.id)

    // Scéna 12: stav se neprovede, zapíše se jako přeskočený; nová vazba z téže scény projde
    const old = await storage.updateGraphEntity(G, adela, { state: 'žije a pracuje v noci' }, { by: 'ai', sceneId: s12.id })
    expect(old.applied).toEqual([])
    expect(old.skipped[0]).toMatchObject({ field: 'state', skipped: 'newer', after: 'žije a pracuje v noci' })
    expect((await entity(adela))?.state).toBe('zemřela ve skladu')
    const link = await storage.setGraphLink(G, adela, firm, { note: 'pracovala pro ni' }, { by: 'ai', sceneId: s12.id })
    expect(link.applied).toHaveLength(1)
    // Přepsání věty vazby ze scény 40 starší scénou se také přeskočí
    await storage.setGraphLink(G, adela, firm, { note: 'dala výpověď' }, { by: 'ai', sceneId: s40.id })
    const older = await storage.setGraphLink(G, adela, firm, { note: 'nastoupila' }, { by: 'ai', sceneId: s12.id })
    expect(older.skipped[0]?.skipped).toBe('newer')

    // Scéna 41 projde
    await storage.updateGraphEntity(G, adela, { state: 'je upír' }, { by: 'ai', sceneId: s41.id })
    expect(await entity(adela)).toMatchObject({ state: 'je upír', stateSceneId: s41.id })

    // Ruční úprava hráčem nastaví původ na poslední scénu kampaně
    await storage.updateGraphEntity(G, firm, { state: 'zkrachovala' }, player)
    const last = (await storage.listScenes(G)).at(-1)!
    expect((await entity(firm))?.stateSceneId).toBe(last.id)

    // Bez scény původu AI stav nemění; věta vazby od hráče se od AI nepřepíše
    await expect(storage.updateGraphEntity(G, firm, { state: 'x' }, { by: 'ai' })).rejects.toBeInstanceOf(ValidationError)
    await storage.setGraphLink(G, firm, adela, { note: 'věta hráče' }, player)
    const byPlayer = await storage.setGraphLink(G, firm, adela, { note: 'věta AI' }, { by: 'ai', sceneId: s41.id })
    expect(byPlayer.skipped[0]?.skipped).toBe('player')
  })

  it('uzavření linky od AI bez scény použije poslední scénu linky', async () => {
    const line = await create({ kind: 'storyline', name: 'Linka uzavření' })
    const scene = await storage.createScene(G, { title: 'Uzavření scéna', storylineId: line })
    const result = await storage.updateGraphEntity(G, line, { status: 'closed', state: 'Celkové shrnutí linky.' }, { by: 'ai' })
    expect(result.applied.map(c => c.field)).toEqual(['state', 'status'])
    expect(await entity(line)).toMatchObject({ status: 'closed', stateSceneId: scene.id })
  })
})

describe('tajemství', () => {
  it('není v getGraph ani v historii, je v getGraphSecrets', async () => {
    const id = await create({ kind: 'character', name: 'Tajný Kindred', secret: 'je napojený na Kindred' })
    const graphEntity = await entity(id)
    expect(graphEntity?.hasSecret).toBe(true)
    expect(JSON.stringify(await storage.getGraph(G))).not.toContain('napojený na Kindred')
    expect(await storage.getGraphSecrets(G, [id])).toEqual({ [id]: 'je napojený na Kindred' })

    await storage.updateGraphEntity(G, id, { secret: 'je ghúl' }, player)
    const changes = await storage.listGraphChanges(G, { entityId: id })
    expect(JSON.stringify(changes)).not.toContain('napojený')
    expect(JSON.stringify(changes)).not.toContain('ghúl')
    expect(changes[0]).toMatchObject({ field: 'secret', hidden: true, before: null, after: null })
    const revealed = await storage.listGraphChanges(G, { entityId: id }, { revealSecrets: true })
    expect(revealed[0]).toMatchObject({ before: 'je napojený na Kindred', after: 'je ghúl' })
  })
})

describe('migrace fields', () => {
  it('postava v4 dostane příznak postavy hráče (vypnutý)', () => {
    const v4 = { firstName: 'A', lastName: 'B', nickname: 'A', link: null, sceneAddedAt: null, secret: '', stateSceneId: null, secretSceneId: null }
    expect(parseFields('character', v4, 4)).toEqual({ ...v4, player: false })
  })

  it('postava v3 a místo v2 dostanou pole grafu', () => {
    expect(parseFields('character', { firstName: 'A', lastName: 'B', nickname: 'A', link: null, sceneAddedAt: null }, 3)).toEqual({
      firstName: 'A',
      lastName: 'B',
      nickname: 'A',
      link: null,
      sceneAddedAt: null,
      player: false,
      secret: '',
      stateSceneId: null,
      secretSceneId: null,
    })
    expect(parseFields('location', { _legacy: { type: 'building' } }, 2)).toEqual({ _legacy: { type: 'building' }, secret: '', stateSceneId: null, secretSceneId: null })
  })
})

describe('routy grafu', () => {
  const url = (rest: string) => `/api/games/${encodeURIComponent(G)}/graph${rest}`

  it('CRUD entit a vazeb, sloučení, hromadná linka, historie a vrácení přes HTTP', async () => {
    const created = await app.inject({ method: 'POST', url: url('/entities'), payload: { kind: 'other', name: 'Routa firma', state: 'funguje' } })
    expect(created.statusCode).toBe(201)
    const firm = (created.json() as GraphWriteResult).entityId!
    const conflict = await app.inject({ method: 'POST', url: url('/entities'), payload: { kind: 'other', name: 'routa firma' } })
    expect(conflict.statusCode).toBe(409)
    expect(conflict.json()).toMatchObject({ existingId: firm })
    expect((await app.inject({ method: 'POST', url: url('/entities'), payload: { kind: 'scene', name: 'x' } })).statusCode).toBe(400)

    const person = ((await app.inject({ method: 'POST', url: url('/entities'), payload: { kind: 'character', name: 'Routa Osoba' } })).json() as GraphWriteResult).entityId!
    expect((await app.inject({ method: 'PATCH', url: url(`/entities/${firm}`), payload: { state: 'zkrachovala' } })).json()).toMatchObject({ applied: [{ field: 'state', by: 'player' }] })
    expect((await app.inject({ method: 'PUT', url: url(`/links/${person}/${firm}`), payload: { note: 'pracuje tam' } })).statusCode).toBe(200)
    const graph = (await app.inject({ url: url('') })).json() as GraphSnapshot
    expect(graph.links.some(l => l.fromId === person && l.toId === firm && l.note === 'pracuje tam')).toBe(true)
    expect((await app.inject({ method: 'DELETE', url: url(`/links/${firm}/${person}`) })).statusCode).toBe(200)

    const line = ((await app.inject({ method: 'POST', url: url('/entities'), payload: { kind: 'storyline', name: 'Routa linka' } })).json() as GraphWriteResult).entityId!
    const scene = await storage.createScene(G, { title: 'Routa scéna', storylineId: null })
    await app.inject({ method: 'PUT', url: url('/scenes/storyline'), payload: { sceneIds: [scene.id], storylineId: line } })
    expect((await storage.listScenes(G)).find(s => s.id === scene.id)?.storylineId).toBe(line)

    const changes = (await app.inject({ url: url(`/changes?entityId=${firm}&limit=10`) })).json() as GraphChange[]
    // Historie entity obsahuje i změny jejích vazeb
    expect(changes.map(c => c.op)).toEqual(['link.remove', 'link.set', 'entity.update', 'entity.create'])
    const stateChange = changes[2]
    expect(stateChange).toMatchObject({ field: 'state', before: 'funguje', after: 'zkrachovala' })
    await app.inject({ method: 'POST', url: url(`/changes/${stateChange.id}/revert`) })
    expect((await storage.getGraph(G)).entities.find(e => e.id === firm)?.state).toBe('funguje')
    await app.inject({ method: 'POST', url: url(`/changes/${stateChange.id}/restore`), payload: { side: 'after' } })
    expect((await storage.getGraph(G)).entities.find(e => e.id === firm)?.state).toBe('zkrachovala')
    expect((await app.inject({ url: url('/changes?beforeId=abc') })).statusCode).toBe(400)

    const dup = ((await app.inject({ method: 'POST', url: url('/entities'), payload: { kind: 'other', name: 'Routa firma 2' } })).json() as GraphWriteResult).entityId!
    expect((await app.inject({ method: 'POST', url: url(`/entities/${firm}/merge`), payload: { removeId: dup } })).statusCode).toBe(200)
    expect((await app.inject({ method: 'DELETE', url: url(`/entities/${firm}`) })).statusCode).toBe(200)
    expect((await storage.getGraph(G)).entities.some(e => e.id === firm || e.id === dup)).toBe(false)
    expect((await app.inject({ method: 'DELETE', url: url('/entities/oth_neni') })).statusCode).toBe(404)
  })

  it('vrácení běhu AI přes HTTP', async () => {
    const scene = await storage.createScene(G, { title: 'Routa běh', storylineId: null })
    await storage.createGraphEntity(G, { kind: 'other', name: 'Routa z AI' }, { by: 'ai', runId: 'run-route', sceneId: scene.id })
    const result = (await app.inject({ method: 'POST', url: url('/runs/run-route/revert') })).json() as GraphWriteResult
    expect(result.applied.map(c => c.op)).toEqual(['entity.delete'])
  })

  it('tajemství jde ke klientovi jen přes odkrytí', async () => {
    const id = (await storage.createGraphEntity(G, { kind: 'location', name: 'Routa tajné místo', secret: 'pod podlahou je krypta' }, player)).entityId!
    await storage.updateGraphEntity(G, id, { secret: 'krypta je prázdná' }, player)
    const graphBody = (await app.inject({ url: url('') })).body
    expect(graphBody).not.toContain('krypta')
    const history = (await app.inject({ url: url(`/changes?entityId=${id}`) })).body
    expect(history).not.toContain('krypta')
    expect((await app.inject({ url: url(`/changes?entityId=${id}&reveal=1`) })).body).toContain('krypta je prázdná')
    expect((await app.inject({ url: url(`/entities/${id}/secret`) })).json()).toEqual({ secret: 'krypta je prázdná' })
  })
})
