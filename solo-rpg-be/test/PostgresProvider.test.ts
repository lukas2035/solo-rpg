import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { sql } from 'drizzle-orm'
import { DEFAULT_CAMPAIGN_PREFERENCES, defaultGameAiConfig } from '@solo-rpg/shared'
import { openDatabase, type Database } from '../src/storage/db.js'
import { FsAssetStore } from '../src/storage/AssetStore.js'
import { PostgresProvider } from '../src/storage/PostgresProvider.js'
import { parseFields } from '../src/storage/kinds.js'
import { ConflictError, NotFoundError, ValidationError } from '../src/vault/StorageProvider.js'
import { ObsidianExporter } from '../src/storage/ObsidianExporter.js'
import { VaultImporter } from '../src/storage/VaultImporter.js'
import { ObsidianVaultProvider } from '../src/vault/ObsidianVaultProvider.js'

/**
 * Integrační testy nad skutečným Postgresem (`npm run db:up`). Každý běh používá hru s unikátním názvem
 * a po sobě uklidí.
 */
const DATABASE_URL = process.env.DATABASE_URL ?? 'postgres://solo:solo@localhost:5432/solo_rpg'

let database: Database
let tmp: string
let assetStore: FsAssetStore
let storage: PostgresProvider
const G = `Test ${Date.now()}`

beforeAll(async () => {
  database = await openDatabase(DATABASE_URL)
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'solo-rpg-test-'))
  assetStore = new FsAssetStore(path.join(tmp, 'assets'))
  storage = new PostgresProvider(database.db, assetStore)
  await storage.createGame(G)
})

afterAll(async () => {
  for (const g of await storage.listGames()) if (g.name.startsWith('Test ')) await storage.deleteGame(g.name)
  await database.close()
  await fs.rm(tmp, { recursive: true, force: true })
})

describe('hry', () => {
  it('vytvoří, najde a přejmenuje hru; duplicitní název je 409', async () => {
    const detail = await storage.getGame(G)
    expect(detail?.meta.name).toBe(G)
    await expect(storage.createGame(G.toUpperCase())).rejects.toBeInstanceOf(ConflictError)
    const meta = await storage.renameGame(G, `${G} b`)
    expect(meta.name).toBe(`${G} b`)
    await storage.renameGame(`${G} b`, G)
  })
})

describe('postavy a scény', () => {
  it('postava: duplicitní jméno 409, update s image undefined zachová obrázek, null odebere', async () => {
    const a = await storage.createCharacter(G, { firstName: 'Aria', lastName: 'Nox', nickname: 'Aria', image: 'https://x/a.png' })
    expect(a.id).toMatch(/^chr_/)
    expect(a.name).toBe('Aria Nox')
    await expect(storage.createCharacter(G, { firstName: 'aria', lastName: 'NOX', nickname: 'x' })).rejects.toBeInstanceOf(ConflictError)
    const kept = await storage.updateCharacter(G, a.id, { firstName: 'Aria', lastName: 'Nox', nickname: 'Ari' })
    expect(kept.image).toBe('https://x/a.png')
    expect(kept.nickname).toBe('Ari')
    const removed = await storage.updateCharacter(G, a.id, { firstName: 'Aria', lastName: 'Nox', nickname: 'Ari', image: null })
    expect(removed.image).toBeNull()
  })

  it('postava: odkaz – update s link undefined ho zachová, null odebere', async () => {
    const c = await storage.createCharacter(G, { firstName: 'Linka', lastName: 'Odkazová', nickname: 'Linka', link: 'https://www.dndbeyond.com/characters/1' })
    expect(c.link).toBe('https://www.dndbeyond.com/characters/1')
    const kept = await storage.updateCharacter(G, c.id, { firstName: 'Linka', lastName: 'Odkazová', nickname: 'Linka' })
    expect(kept.link).toBe('https://www.dndbeyond.com/characters/1')
    const removed = await storage.updateCharacter(G, c.id, { firstName: 'Linka', lastName: 'Odkazová', nickname: 'Linka', link: null })
    expect(removed.link).toBeNull()
    await storage.deleteCharacter(G, c.id)
  })

  it('postava: čas přidání do scény – nová scéna a přidání ho nastaví, úprava postavy ani odebrání ne', async () => {
    const stamp = async (id: string) => (await storage.getGame(G))!.setup.characters.find(c => c.id === id)!.sceneAddedAt
    const a = await storage.createCharacter(G, { firstName: 'Historie', lastName: 'První', nickname: 'H1' })
    const b = await storage.createCharacter(G, { firstName: 'Historie', lastName: 'Druhá', nickname: 'H2' })
    expect(a.sceneAddedAt).toBeNull()
    const scene = await storage.createScene(G, { title: 'Scéna historie postav', characters: [a.name] })
    const first = await stamp(a.id)
    expect(first).toBeTypeOf('number')
    expect(await stamp(b.id)).toBeNull()
    // Úprava postavy ani uložení scény beze změny postav čas nemění
    await storage.updateCharacter(G, a.id, { firstName: 'Historie', lastName: 'První', nickname: 'H1x' })
    await storage.updateScene(G, scene.id, { title: scene.title, characters: [a.name] })
    expect(await stamp(a.id)).toBe(first)
    // Přidání další postavy nastaví čas jen jí; odebrání čas nemění
    await storage.updateScene(G, scene.id, { title: scene.title, characters: [a.name, b.name] })
    const second = await stamp(b.id)
    expect(second).toBeTypeOf('number')
    expect(await stamp(a.id)).toBe(first)
    await storage.updateScene(G, scene.id, { title: scene.title, characters: [] })
    expect(await stamp(b.id)).toBe(second)
    await storage.deleteScene(G, scene.id)
    await storage.deleteCharacter(G, a.id)
    await storage.deleteCharacter(G, b.id)
  })

  it('asset: saveAsset vrací assets/<id><ext>, getAsset ho najde a obrázek lze přiřadit', async () => {
    const p = await storage.saveAsset(G, { kind: 'portrait', ownerName: 'Aria Nox', filename: 'aria.PNG', mimeType: 'image/png', data: Buffer.from('png-data') })
    expect(p).toMatch(/^assets\/ast_[a-z0-9]+\.png$/)
    const asset = await storage.getAsset(G, p.slice('assets/'.length))
    expect(asset?.mime).toBe('image/png')
    expect(await assetStore.head(asset!.storageKey)).toEqual({ size: 8 })
    const [aria] = (await storage.getGame(G))!.setup.characters
    const updated = await storage.updateCharacter(G, aria.id, { firstName: 'Aria', lastName: 'Nox', nickname: 'Ari', image: p })
    expect(updated.image).toBe(p)
  })

  it('scény: pořadí 1..n, dědění postav od souseda, aiCharacters ⊆ characters, přesun a mazání přečísluje', async () => {
    const bob = await storage.createCharacter(G, { firstName: 'Bob', lastName: '', nickname: 'Bob' })
    const s1 = await storage.createScene(G, { title: 'Jedna', characters: ['Aria Nox', 'Bob', 'Neznámý'], aiCharacters: ['Bob', 'Aria Nox'] })
    expect(s1.order).toBe(1)
    expect(s1.characters).toEqual(['Aria Nox', 'Bob'])
    expect(s1.aiCharacters).toEqual(['Bob', 'Aria Nox'])
    const s2 = await storage.createScene(G, { title: 'Dvě' })
    expect(s2.order).toBe(2)
    expect(s2.characters).toEqual(['Aria Nox', 'Bob'])
    expect(s2.aiCharacters).toEqual(['Bob', 'Aria Nox'])
    expect(s2.aiPrompt).toBe('')
    // vložení na pozici 1 → původní se posunou
    const s0 = await storage.createScene(G, { title: 'Nula', order: 1, characters: [] })
    expect(s0.order).toBe(1)
    let scenes = await storage.listScenes(G)
    expect(scenes.map(s => s.title)).toEqual(['Nula', 'Jedna', 'Dvě'])
    // přesun „Dvě“ na začátek
    await storage.updateScene(G, s2.id, { title: 'Dvě', order: 1 })
    scenes = await storage.listScenes(G)
    expect(scenes.map(s => `${s.order}:${s.title}`)).toEqual(['1:Dvě', '2:Nula', '3:Jedna'])
    // aiCharacters se ořízne na postavy scény
    const trimmed = await storage.updateScene(G, s1.id, { title: 'Jedna', characters: ['Bob'] })
    expect(trimmed.aiCharacters).toEqual(['Bob'])
    // smazání postavy ji odebere ze scén
    await storage.deleteCharacter(G, bob.id)
    expect((await storage.listScenes(G)).find(s => s.id === s1.id)?.characters).toEqual([])
    await storage.deleteScene(G, s0.id)
    expect((await storage.listScenes(G)).map(s => s.order)).toEqual([1, 2])
    await expect(storage.updateScene(G, 'scn_nope', { title: 'x' })).rejects.toBeInstanceOf(NotFoundError)
  })

  it('nově přidanou postavu, která není postavou hráče, hraje AI; výslovný seznam 🤖 má přednost', async () => {
    await storage.createCharacter(G, { firstName: 'Hráčka', lastName: 'Jedna', nickname: 'Hráčka', player: true })
    await storage.createCharacter(G, { firstName: 'Strážný', lastName: 'Karel', nickname: 'Karel' })
    await storage.createCharacter(G, { firstName: 'Kněz', lastName: 'Ondřej', nickname: 'Ondřej' })

    // Nová scéna s postavami bez seznamu 🤖: AI hraje všechny kromě postavy hráče
    const a = await storage.createScene(G, { title: 'Auto', characters: ['Hráčka Jedna', 'Strážný Karel'] })
    expect(a.aiCharacters).toEqual(['Strážný Karel'])

    // Ruční vypnutí 🤖 zůstane; přidaná postava 🤖 dostane, postava hráče ne
    await storage.updateScene(G, a.id, { title: 'Auto', aiCharacters: [] })
    const added = await storage.updateScene(G, a.id, { title: 'Auto', characters: ['Hráčka Jedna', 'Strážný Karel', 'Kněz Ondřej'] })
    expect(added.aiCharacters).toEqual(['Kněz Ondřej'])

    // Navazující scéna převezme volby 🤖 souseda; postava, která v sousední scéně nebyla, dostane 🤖
    const next = await storage.createScene(G, { title: 'Další', characters: ['Hráčka Jedna', 'Strážný Karel', 'Kněz Ondřej', 'Aria Nox'] })
    expect([...next.aiCharacters].sort()).toEqual(['Aria Nox', 'Kněz Ondřej'])

    // Výslovný seznam (dialog scény) platí, jak je
    const explicit = await storage.updateScene(G, next.id, { title: 'Další', characters: ['Strážný Karel', 'Kněz Ondřej'], aiCharacters: ['Strážný Karel'] })
    expect(explicit.aiCharacters).toEqual(['Strážný Karel'])
  })

  it('postava označená za postavu hráče až po scéně, kde ji hrála AI, 🤖 do nové scény nepřebírá', async () => {
    const pavel = await storage.createCharacter(G, { firstName: 'Pavel', lastName: 'Druhý', nickname: 'Pavel' })
    await storage.createCharacter(G, { firstName: 'Strážná', lastName: 'Eva', nickname: 'Eva' })
    const first = await storage.createScene(G, { title: 'Před', characters: ['Pavel Druhý', 'Strážná Eva'] })
    expect([...first.aiCharacters].sort()).toEqual(['Pavel Druhý', 'Strážná Eva'])

    await storage.updateCharacter(G, pavel.id, { firstName: 'Pavel', lastName: 'Druhý', nickname: 'Pavel', player: true })
    const next = await storage.createScene(G, { title: 'Po' })
    expect(next.characters).toEqual(expect.arrayContaining(['Pavel Druhý', 'Strážná Eva']))
    expect(next.aiCharacters).toEqual(['Strážná Eva'])
  })

  it('mluvčí scény a příznak na dálku: přežijí odebrání postavy ze scény, přejmenování i smazání', async () => {
    const julie = await storage.createCharacter(G, { firstName: 'Julie', lastName: 'Dálková', nickname: 'Julie' })
    const petr = await storage.createCharacter(G, { firstName: 'Petr', lastName: 'Místní', nickname: 'Petr' })
    const scene = await storage.createScene(G, { title: 'Telefonát', characters: ['Petr Místní', 'Julie Dálková'] })
    expect(scene).toMatchObject({ speakers: [], remoteCharacters: [] })
    await storage.saveSceneEntries(G, scene.id, [
      { id: 't1', characterName: null, narratorName: null, text: 'Zvoní telefon.', timestamp: 1 },
      { id: 't2', characterName: 'Julie Dálková', text: 'Haló?', timestamp: 2 },
      { id: 't3', characterName: 'Petr Místní', text: 'To jsem já.', timestamp: 3 },
      { id: 't4', characterName: 'Julie Dálková', text: 'Ahoj.', timestamp: 4 },
      { id: 't5', characterName: 'Někdo Neznámý', text: 'Hm.', timestamp: 5 },
    ])
    const remote = await storage.updateScene(G, scene.id, { title: 'Telefonát', remoteCharacters: ['Julie Dálková', 'Neznámý'] })
    expect(remote).toMatchObject({ speakers: ['Julie Dálková', 'Petr Místní'], remoteCharacters: ['Julie Dálková'] })

    const removed = await storage.updateScene(G, scene.id, { title: 'Telefonát', characters: ['Petr Místní'] })
    expect(removed).toMatchObject({ characters: ['Petr Místní'], speakers: ['Julie Dálková', 'Petr Místní'], remoteCharacters: ['Julie Dálková'] })
    // Do další scény se „na dálku“ nedědí
    const next = await storage.createScene(G, { title: 'Po telefonátu', order: removed.order + 1, characters: ['Petr Místní', 'Julie Dálková'] })
    expect(next).toMatchObject({ speakers: [], remoteCharacters: [] })

    const find = async () => (await storage.listScenes(G)).find(s => s.id === scene.id)!
    await storage.updateCharacter(G, julie.id, { firstName: 'Julie', lastName: 'Nová', nickname: 'Julie' })
    expect(await find()).toMatchObject({ speakers: ['Julie Nová', 'Petr Místní'], remoteCharacters: ['Julie Nová'] })
    await storage.deleteCharacter(G, julie.id)
    expect(await find()).toMatchObject({ speakers: ['Petr Místní'], remoteCharacters: [] })
    await storage.deleteScene(G, next.id)
    await storage.deleteScene(G, scene.id)
    await storage.deleteCharacter(G, petr.id)
  })

  it('repliky: uloží a vrátí v pořadí; jméno smazané postavy zůstane ze snímku', async () => {
    const tmpChar = await storage.createCharacter(G, { firstName: 'Tmp', lastName: '', nickname: 'Tmp' })
    const [scene] = await storage.listScenes(G)
    const entries = [
      { id: 'e1', characterName: null, narratorName: null, text: 'Úvod', timestamp: 1000 },
      { id: 'e2', characterName: 'Aria Nox', text: 'Ahoj', timestamp: 2000, markdown: true },
      { id: 'e3', characterName: 'Tmp', text: 'Čau', timestamp: 3000 },
      { id: 'e4', characterName: 'Kolemjdoucí', text: '…', timestamp: 4000 },
    ]
    await storage.saveSceneEntries(G, scene.id, entries)
    let read = await storage.getSceneEntries(G, scene.id)
    expect(read?.map(e => e.id)).toEqual(['e1', 'e2', 'e3', 'e4'])
    expect(read?.[1]).toMatchObject({ characterName: 'Aria Nox', markdown: true })
    expect(read?.[3].characterName).toBe('Kolemjdoucí')
    // přejmenování postavy se promítne, smazání ponechá snímek
    const aria = (await storage.getGame(G))!.setup.characters.find(c => c.name === 'Aria Nox')!
    await storage.updateCharacter(G, aria.id, { firstName: 'Arya', lastName: 'Nox', nickname: 'Ari' })
    await storage.deleteCharacter(G, tmpChar.id)
    read = await storage.getSceneEntries(G, scene.id)
    expect(read?.[1].characterName).toBe('Arya Nox')
    expect(read?.[2].characterName).toBe('Tmp')
    await storage.updateCharacter(G, aria.id, { firstName: 'Aria', lastName: 'Nox', nickname: 'Ari' })
    expect(await storage.getSceneEntries(G, 'scn_nope')).toBeNull()
  })

  it('příznak summaryStale: změna replik/popisu ho nastaví, nové shrnutí vynuluje, no‑op uložení nemění; entryCount', async () => {
    const scene = await storage.createScene(G, { title: 'Scéna pro shrnutí' })
    expect(scene).toMatchObject({ summaryStale: false, entryCount: 0 })
    const find = async () => (await storage.listScenes(G)).find(s => s.id === scene.id)!

    const entries = [{ id: 's1', characterName: null, narratorName: null, text: 'Začátek', timestamp: 1 }]
    await storage.saveSceneEntries(G, scene.id, entries)
    expect(await find()).toMatchObject({ summaryStale: true, entryCount: 1 })

    // Uložení shrnutí příznak vynuluje (i když se zároveň změní popis)
    await storage.updateScene(G, scene.id, { title: scene.title, description: 'Popis', summary: 'Shrnutí v1' })
    expect(await find()).toMatchObject({ summaryStale: false, summary: 'Shrnutí v1' })
    // Stejné shrnutí znovu + beze změny popisu = nic
    await storage.updateScene(G, scene.id, { title: 'Přejmenovaná', summary: 'Shrnutí v1' })
    expect(await find()).toMatchObject({ summaryStale: false })
    // Změna popisu bez nového shrnutí → zastaralé
    await storage.updateScene(G, scene.id, { title: 'Přejmenovaná', description: 'Jiný popis' })
    expect(await find()).toMatchObject({ summaryStale: true })
    await storage.updateScene(G, scene.id, { title: 'Přejmenovaná', summary: 'Shrnutí v2' })
    expect(await find()).toMatchObject({ summaryStale: false })

    // No‑op uložení stejných replik příznak nenastaví, změna textu ano
    await storage.saveSceneEntries(G, scene.id, entries)
    expect(await find()).toMatchObject({ summaryStale: false, entryCount: 1 })
    await storage.saveSceneEntries(G, scene.id, [{ ...entries[0], text: 'Jiný začátek' }])
    expect(await find()).toMatchObject({ summaryStale: true, entryCount: 1 })

    // Řádek ve staré verzi fields (v1 bez příznaku): čtení zmigruje, zápis fields uloží aktuální verzi – příznak pak přežije
    await database.db.execute(sql`UPDATE entities SET fields = fields - 'summaryStale', schema_version = 1 WHERE id = ${scene.id}`)
    expect(await find()).toMatchObject({ summaryStale: false })
    await storage.saveSceneEntries(G, scene.id, [{ ...entries[0], text: 'Zase jiný' }])
    expect(await find()).toMatchObject({ summaryStale: true })
    const [row] = await database.db.execute(sql`SELECT schema_version FROM entities WHERE id = ${scene.id}`).then(r => r.rows as { schema_version: number }[])
    expect(row.schema_version).toBe(15)

    // Scéna z doby pokročilého režimu AI v jádru (v11): načtení nespadne, další zápis staré klíče z `fields` odstraní
    await database.db.execute(sql`UPDATE entities SET fields = fields || '{"aiMode":"advanced","director":{"brief":null,"event":null}}'::jsonb, schema_version = 11 WHERE id = ${scene.id}`)
    expect(await find()).toMatchObject({ summaryStale: true })
    await storage.updateScene(G, scene.id, { title: 'Přejmenovaná' })
    const [migrated] = await database.db.execute(sql`SELECT fields, schema_version FROM entities WHERE id = ${scene.id}`).then(r => r.rows as { fields: Record<string, unknown>; schema_version: number }[])
    expect(migrated.schema_version).toBe(15)
    expect(Object.keys(migrated.fields)).not.toContain('aiMode')
    expect(Object.keys(migrated.fields)).not.toContain('director')

    // Scéna z doby vestavěného AI vypravěče (v12): `ai`, `rulesInAi` a `aiReview` se zahodí, ostatní pole zůstanou
    await database.db.execute(sql`UPDATE entities SET fields = fields || '{"ai":true,"rulesInAi":true,"aiReview":"auto"}'::jsonb, schema_version = 12 WHERE id = ${scene.id}`)
    const v12 = await find()
    expect(v12).toMatchObject({ title: 'Přejmenovaná', summaryStale: true })
    await storage.updateScene(G, scene.id, { title: 'Přejmenovaná' })
    const [v13] = await database.db.execute(sql`SELECT fields, schema_version FROM entities WHERE id = ${scene.id}`).then(r => r.rows as { fields: Record<string, unknown>; schema_version: number }[])
    expect(v13.schema_version).toBe(15)
    for (const key of ['ai', 'rulesInAi', 'aiReview']) expect(Object.keys(v13.fields)).not.toContain(key)

    // Scéna z doby před příznakem „mimo příběh“ (v13): do příběhu patří; PATCH příznak nastaví, bez něj ho zachová
    await database.db.execute(sql`UPDATE entities SET fields = fields - 'offStory', schema_version = 13 WHERE id = ${scene.id}`)
    expect(await find()).toMatchObject({ offStory: false })
    await storage.updateScene(G, scene.id, { title: 'Přejmenovaná', offStory: true })
    expect(await find()).toMatchObject({ offStory: true })
    await storage.updateScene(G, scene.id, { title: 'Přejmenovaná' })
    expect(await find()).toMatchObject({ offStory: true })
    await storage.updateScene(G, scene.id, { title: 'Přejmenovaná', offStory: false })

    // Scéna z doby před fotopříběhem (v14): zůstává tím, čím je, s prázdnou galerií
    await database.db.execute(sql`UPDATE entities SET fields = fields - 'photoStory' - 'gallery', schema_version = 14 WHERE id = ${scene.id}`)
    expect(await find()).toMatchObject({ photoStory: false, gallery: [] })

    // Ztmavení pozadí: default false, dědí se do nové sousední scény, PATCH bez něj hodnotu zachová
    expect(await find()).toMatchObject({ darkBackground: false })
    await storage.updateScene(G, scene.id, { title: 'Přejmenovaná', darkBackground: true })
    expect(await find()).toMatchObject({ darkBackground: true })
    await storage.updateScene(G, scene.id, { title: 'Přejmenovaná', description: 'y' })
    expect(await find()).toMatchObject({ darkBackground: true })
    const inherited = await storage.createScene(G, { title: 'Dědí AI' })
    expect(inherited).toMatchObject({ darkBackground: true })
    // Obsah pro dospělé: default false, PATCH bez něj hodnotu zachová, do nové scény se nedědí
    expect(await find()).toMatchObject({ adult: false })
    await storage.updateScene(G, scene.id, { title: 'Přejmenovaná', adult: true })
    await storage.updateScene(G, scene.id, { title: 'Přejmenovaná', description: 'z' })
    expect(await find()).toMatchObject({ adult: true })
    const notAdult = await storage.createScene(G, { title: 'Nedědí adult' })
    expect(notAdult).toMatchObject({ adult: false })
    await storage.deleteScene(G, notAdult.id)
    await storage.deleteScene(G, inherited.id)

    await storage.deleteScene(G, scene.id)
  })

  it('knihovna obrázků: obrázek scény se počítá do použití, nahrazení ho přemapuje a smazání odebere', async () => {
    const a = await storage.createScene(G, { title: 'Pozadí A' })
    const b = await storage.createScene(G, { title: 'Pozadí B' })
    const image = await storage.saveAsset(G, { kind: 'scene', ownerName: 'Pozadí A', filename: 'bg.png', mimeType: 'image/png', data: Buffer.from('bg') })
    for (const s of [a, b]) expect((await storage.updateScene(G, s.id, { title: s.title, image })).image).toBe(image)
    expect((await storage.listProseImages(G)).find(i => i.path === image)?.usage).toBe(2)

    const assetId = (path: string) => path.replace(/^assets\//, '').replace(/\.[a-z0-9]+$/i, '')
    const replaced = await storage.replaceProseImage(G, assetId(image), { kind: 'illustration', filename: 'bg2.png', mimeType: 'image/png', data: Buffer.from('bg2') })
    expect(replaced).not.toBe(image)
    let scenes = (await storage.listScenes(G)).filter(s => s.id === a.id || s.id === b.id)
    expect(scenes.map(s => s.image)).toEqual([replaced, replaced])
    const library = await storage.listProseImages(G)
    expect(library.find(i => i.path === replaced)?.usage).toBe(2)
    expect(library.some(i => i.path === image)).toBe(false)

    expect(await storage.deleteProseImage(G, assetId(replaced))).toBe(2)
    scenes = (await storage.listScenes(G)).filter(s => s.id === a.id || s.id === b.id)
    expect(scenes.map(s => s.image)).toEqual([null, null])
    for (const s of [a, b]) await storage.deleteScene(G, s.id)
  })

  it('fotopříběh: galerie drží pořadí bez duplicit, přežije změnu druhu a nedědí se; knihovna ji počítá, přemapuje i vyčistí', async () => {
    const upload = (name: string) => storage.saveAsset(G, { kind: 'illustration', filename: `${name}.png`, mimeType: 'image/png', data: Buffer.from(`gallery-${name}`) })
    const [a, b, c] = [await upload('a'), await upload('b'), await upload('c')]
    const scene = await storage.createScene(G, { title: 'Fotopříběh', mode: 'prose', photoStory: true })
    expect(scene).toMatchObject({ mode: 'prose', photoStory: true, gallery: [] })
    const find = async () => (await storage.listScenes(G)).find(s => s.id === scene.id)!

    expect((await storage.updateScene(G, scene.id, { title: scene.title, gallery: [b, a, b, c] })).gallery).toEqual([b, a, c])
    // Úprava bez galerie i přepnutí na jiný druh ji zachová
    await storage.updateScene(G, scene.id, { title: scene.title, mode: 'play', photoStory: false })
    expect(await find()).toMatchObject({ mode: 'play', photoStory: false, gallery: [b, a, c] })
    await storage.updateScene(G, scene.id, { title: scene.title, mode: 'prose', photoStory: true })
    const next = await storage.createScene(G, { title: 'Po fotopříběhu', mode: 'prose' })
    expect(next).toMatchObject({ photoStory: false, gallery: [] })

    expect((await storage.listProseImages(G)).find(i => i.path === a)).toMatchObject({ usage: 1, uses: { gallery: 1, prose: 0 }, places: ['Galerie fotopříběhu: Fotopříběh'] })
    const assetId = (path: string) => path.replace(/^assets\//, '').replace(/\.[a-z0-9]+$/i, '')
    const replaced = await storage.replaceProseImage(G, assetId(a), { kind: 'illustration', filename: 'a2.png', mimeType: 'image/png', data: Buffer.from('gallery-a2') })
    expect((await find()).gallery).toEqual([b, replaced, c])
    expect(await storage.deleteProseImage(G, assetId(b))).toBe(1)
    expect((await find()).gallery).toEqual([replaced, c])
    for (const ref of [replaced, c]) await storage.deleteProseImage(G, assetId(ref))
    expect((await find()).gallery).toEqual([])
    for (const s of [scene, next]) await storage.deleteScene(G, s.id)
  })

  it('knihovna obrázků: portrét postavy je v knihovně s rozlišením použití; nahrazení ho přemapuje a smazání odebere', async () => {
    const hero = await storage.createCharacter(G, { firstName: 'Knihovní', lastName: 'Portrét', nickname: 'Kniha' })
    const scene = await storage.createScene(G, { title: 'Scéna s portrétem na pozadí' })
    const image = await storage.saveAsset(G, { kind: 'portrait', ownerName: hero.name, filename: 'hero.png', mimeType: 'image/png', data: Buffer.from('hero-portrait') })
    const find = async (path: string) => (await storage.listProseImages(G)).find(i => i.path === path)
    // Nahraný, ale zatím nikde nepoužitý
    expect(await find(image)).toMatchObject({ usage: 0, uses: { portrait: 0, background: 0, prose: 0, notes: 0 }, places: [] })

    await storage.updateCharacter(G, hero.id, { firstName: 'Knihovní', lastName: 'Portrét', nickname: 'Kniha', image })
    await storage.updateScene(G, scene.id, { title: scene.title, image })
    expect(await find(image)).toMatchObject({
      usage: 2,
      uses: { portrait: 1, background: 1, prose: 0, notes: 0 },
      places: ['Portrét: Knihovní Portrét', 'Pozadí scény: Scéna s portrétem na pozadí'],
    })

    // Odebrání portrétu z postavy se v knihovně projeví hned (použití se počítá z aktuálního stavu); obrázek v knihovně zůstává
    await storage.updateCharacter(G, hero.id, { firstName: 'Knihovní', lastName: 'Portrét', nickname: 'Kniha', image: null })
    expect(await find(image)).toMatchObject({ usage: 1, uses: { portrait: 0, background: 1 }, places: ['Pozadí scény: Scéna s portrétem na pozadí'] })
    await storage.updateCharacter(G, hero.id, { firstName: 'Knihovní', lastName: 'Portrét', nickname: 'Kniha', image })

    const assetId = (path: string) => path.replace(/^assets\//, '').replace(/\.[a-z0-9]+$/i, '')
    const replaced = await storage.replaceProseImage(G, assetId(image), { kind: 'portrait', filename: 'hero2.png', mimeType: 'image/png', data: Buffer.from('hero-portrait-2') })
    const character = async () => (await storage.getGame(G))!.setup.characters.find(c => c.id === hero.id)!
    expect((await character()).image).toBe(replaced)
    expect(await find(replaced)).toMatchObject({ usage: 2, uses: { portrait: 1, background: 1 } })

    expect(await storage.deleteProseImage(G, assetId(replaced))).toBe(2)
    expect((await character()).image).toBeNull()
    expect(await find(replaced)).toBeUndefined()
    await storage.deleteScene(G, scene.id)
    await storage.deleteCharacter(G, hero.id)
  })

  it('replika „neposílat AI“: příznak se uloží a přepnutí označí shrnutí za zastaralé', async () => {
    const scene = await storage.createScene(G, { title: 'Scéna s tabulkou', summary: 'Shrnutí.' })
    const table = { id: 't', characterName: null, text: '| k6 | Možnost |', timestamp: 1 }
    const read = async () => (await storage.getSceneEntries(G, scene.id))![0]
    const stale = async () => (await storage.getGame(G))!.scenes.find(s => s.id === scene.id)!.summaryStale
    await storage.saveSceneEntries(G, scene.id, [table])
    expect((await read()).noAi).toBeUndefined()
    await storage.updateScene(G, scene.id, { title: scene.title, summary: 'Nové shrnutí.' })
    expect(await stale()).toBe(false)
    await storage.saveSceneEntries(G, scene.id, [{ ...table, noAi: true }])
    expect((await read()).noAi).toBe(true)
    expect(await stale()).toBe(true)
  })

  it('změna pozadí ve scéně: záznam `background` se uloží bez mluvčího, počítá se do použití obrázku, nahrazení ho přemapuje a smazání obrázku záznam odebere', async () => {
    const scene = await storage.createScene(G, { title: 'Dlouhá scéna' })
    const image = await storage.saveAsset(G, { kind: 'scene', ownerName: 'Dlouhá scéna – pozadí', filename: 'next.png', mimeType: 'image/png', data: Buffer.from('next-bg') })
    await storage.saveSceneEntries(G, scene.id, [
      { id: 't1', characterName: null, narratorName: null, text: 'Začátek.', timestamp: 1 },
      { id: 'bg', characterName: null, narratorName: null, text: image, timestamp: 2, kind: 'background' },
      { id: 't2', characterName: null, narratorName: null, text: 'Po změně.', timestamp: 3 },
    ])
    const read = async () => (await storage.getSceneEntries(G, scene.id))!
    expect((await read())[1]).toEqual({ id: 'bg', characterName: null, narratorName: null, text: image, timestamp: 2, kind: 'background' })
    expect((await storage.listProseImages(G)).find(i => i.path === image)?.usage).toBe(1)
    // Změna pozadí není obsah scény: nepočítá se do entryCount a její přidání / odebrání nezneplatní shrnutí
    const meta = async () => (await storage.listScenes(G)).find(s => s.id === scene.id)!
    expect(await meta()).toMatchObject({ entryCount: 2, summaryStale: true })
    await storage.updateScene(G, scene.id, { title: scene.title, summary: 'Shrnutí' })
    await storage.saveSceneEntries(G, scene.id, (await read()).filter(e => e.kind !== 'background'))
    await storage.saveSceneEntries(G, scene.id, [...(await read()).slice(0, 1), { id: 'bg', characterName: null, narratorName: null, text: image, timestamp: 2, kind: 'background' }, ...(await read()).slice(1)])
    expect(await meta()).toMatchObject({ entryCount: 2, summaryStale: false })

    const assetId = (path: string) => path.replace(/^assets\//, '').replace(/\.[a-z0-9]+$/i, '')
    const replaced = await storage.replaceProseImage(G, assetId(image), { kind: 'scene', filename: 'next2.png', mimeType: 'image/png', data: Buffer.from('next-bg-2') })
    expect((await read()).map(e => [e.id, e.kind, e.text])).toEqual([['t1', undefined, 'Začátek.'], ['bg', 'background', replaced], ['t2', undefined, 'Po změně.']])

    expect(await storage.deleteProseImage(G, assetId(replaced))).toBe(1)
    expect((await read()).map(e => e.id)).toEqual(['t1', 't2'])
    await storage.deleteScene(G, scene.id)
  })

  it('knihovna zvuků: druh při nahrání, použití v textech, změna druhu, nahrazení a smazání přepíšou vložení', async () => {
    const scene = await storage.createScene(G, { title: 'Scéna se zvukem', mode: 'prose' })
    const note = await storage.createNote(G, { title: 'Poznámky se zvukem' })
    const story = await storage.saveAsset(G, { kind: 'narration', filename: 'Příběh.mp3', mimeType: 'audio/mpeg', data: Buffer.from('story-audio') })
    const rain = await storage.saveAsset(G, { kind: 'ambient', filename: 'dest.ogg', mimeType: '', data: Buffer.from('rain-audio') })
    expect(story).toMatch(/^assets\/.+\.mp3$/)
    expect(rain).toMatch(/^assets\/.+\.ogg$/)
    // Zvuky nejsou v knihovně obrázků
    expect((await storage.listProseImages(G)).some(i => i.path === story || i.path === rain)).toBe(false)

    const audio = (src: string, start: number | null = null) => ({ type: 'audio', attrs: { src, kind: 'narration', title: 'Kapitola', start, end: null } })
    await storage.saveSceneDocument(G, scene.id, { type: 'doc', content: [audio(story), { type: 'paragraph', content: [{ type: 'text', text: 'Text' }] }, audio(story, 90)] })
    await storage.saveNoteDocument(G, note.id, { type: 'doc', content: [audio(story)] })
    const find = async (path: string) => (await storage.listProseSounds(G)).find(s => s.path === path)
    expect(await find(story)).toMatchObject({ kind: 'narration', name: 'Příběh.mp3', usage: 3, places: ['Próza: Scéna se zvukem', 'Poznámky: Poznámky se zvukem'] })
    expect(await find(rain)).toMatchObject({ kind: 'ambient', usage: 0, places: [] })
    // Prohlížeč neposlal MIME → odvodí se z přípony
    expect((await storage.getAsset(G, rain.slice('assets/'.length)))?.mime).toBe('audio/ogg')

    const assetId = (path: string) => path.replace(/^assets\//, '').replace(/\.[a-z0-9]+$/i, '')
    await storage.setProseSoundKind(G, assetId(story), 'ambient')
    expect((await find(story))?.kind).toBe('ambient')
    const sceneDoc = async () => (await storage.getSceneDocument(G, scene.id))!
    expect((await sceneDoc()).content?.filter(n => n.type === 'audio').map(n => n.attrs?.kind)).toEqual(['ambient', 'ambient'])

    // Přejmenování mění jen název v knihovně – cesta (uložený soubor) ani popisky ikonek v textech se nemění
    const storageKey = (await storage.getAsset(G, story.slice('assets/'.length)))?.storageKey
    await storage.renameProseSound(G, assetId(story), '  Kapitola 1 – příjezd.mp3 ')
    expect(await find(story)).toMatchObject({ name: 'Kapitola 1 – příjezd.mp3', usage: 3 })
    expect((await storage.getAsset(G, story.slice('assets/'.length)))?.storageKey).toBe(storageKey)
    expect((await sceneDoc()).content?.filter(n => n.type === 'audio').map(n => n.attrs?.title)).toEqual(['Kapitola', 'Kapitola'])

    const replaced = await storage.replaceProseSound(G, assetId(story), { kind: 'narration', filename: 'novy.mp3', mimeType: 'audio/mpeg', data: Buffer.from('story-audio-2') })
    expect(await find(replaced)).toMatchObject({ kind: 'ambient', usage: 3 })
    expect(await find(story)).toBeUndefined()
    // Úsek nahrávky (start) zůstane
    expect((await sceneDoc()).content?.filter(n => n.type === 'audio').map(n => [n.attrs?.src, n.attrs?.start])).toEqual([[replaced, null], [replaced, 90]])

    expect(await storage.deleteProseSound(G, assetId(replaced))).toBe(3)
    expect((await sceneDoc()).content?.map(n => n.type)).toEqual(['paragraph'])
    expect(await storage.getNoteDocument(G, note.id)).toEqual({ type: 'doc', content: [] })
    await expect(storage.deleteProseSound(G, assetId(replaced))).rejects.toBeInstanceOf(NotFoundError)
    // Obrázek knihovnou zvuků smazat nejde
    const image = await storage.saveAsset(G, { kind: 'illustration', filename: 'x.png', mimeType: 'image/png', data: Buffer.from('not-a-sound') })
    await expect(storage.deleteProseSound(G, assetId(image))).rejects.toBeInstanceOf(NotFoundError)

    await storage.deleteProseSound(G, assetId(rain))
    await storage.deleteScene(G, scene.id)
    await storage.deleteNote(G, note.id)
  })
})

describe('vypravěči a setup', () => {
  it('nastavení AI kampaně: bez uloženého nastavení výchozí dvě AI, uložení se zachová, neplatné vazby odmítne', async () => {
    expect(await storage.getGameAi(G)).toEqual(defaultGameAiConfig())
    const custom = defaultGameAiConfig()
    custom.ais.push({ id: 'ai-test', name: 'Mistral na shrnutí', uncensored: false, provider: 'mistral', model: 'mistral-large-latest' })
    custom.usage.summary = 'ai-test'
    custom.correctionEnabled = true
    expect(await storage.saveGameAi(G, custom)).toEqual(custom)
    expect(await storage.getGameAi(G)).toEqual(custom)

    // Smazání používané AI a duplicitní jméno neprojdou a uložené nastavení zůstane
    await expect(storage.saveGameAi(G, { ...custom, ais: custom.ais.filter(a => a.id !== 'ai-test') })).rejects.toBeInstanceOf(ValidationError)
    await expect(storage.saveGameAi(G, { ...custom, ais: [...custom.ais, { ...custom.ais[0], id: 'dup' }] })).rejects.toBeInstanceOf(ValidationError)
    expect(await storage.getGameAi(G)).toEqual(custom)
    await expect(storage.getGameAi('Neexistující hra')).rejects.toBeInstanceOf(NotFoundError)

    // Poškozený záznam v DB = výchozí nastavení (stejně jako kampaň z doby před AI kampaně)
    await database.db.execute(sql`UPDATE games SET ai_config = '{"ais": []}'::jsonb WHERE name = ${G}`)
    expect(await storage.getGameAi(G)).toEqual(defaultGameAiConfig())
    await database.db.execute(sql`UPDATE games SET ai_config = NULL WHERE name = ${G}`)
  })

  it('jediný vypravěč kampaně: vzniká s kampaní, jméno drží s nastavením, repliky patří vždy jemu', async () => {
    const name = `${G} vypravěč`
    const created = await storage.createGame(name)
    expect(created.setup.narrator).toMatchObject({ name: 'Vypravěč', description: '', image: null })
    const narratorId = created.setup.narrator.id
    expect(narratorId).toMatch(/^nar_/)

    // Replika vypravěče se uloží pod vypravěče kampaně bez ohledu na jméno, které poslal klient
    const scene = await storage.createScene(name, { title: 'Úvod' })
    await storage.saveSceneEntries(name, scene.id, [
      { id: 'n1', characterName: null, narratorName: 'Kdokoli', text: 'Padá mlha.', timestamp: 1 },
      { id: 'n2', characterName: null, narratorName: null, text: 'Ticho.', timestamp: 2 },
    ])
    expect((await storage.getSceneEntries(name, scene.id))!.map(e => e.narratorName)).toEqual(['Vypravěč', 'Vypravěč'])

    // Změna názvu vypravěče kampaně přejmenuje entitu i dřívější repliky
    const preferences = { ...DEFAULT_CAMPAIGN_PREFERENCES, interactiveTextWidth: 512, autoBackground: false, newSceneAdult: true, remoteCharacters: false }
    const setup = await storage.saveSetup(name, { backgroundImage: 'https://x/bg.png', rules: 'VtM', narratorName: ' Storyteller ', proseFonts: [], preferences })
    expect(setup.narratorName).toBe('Storyteller')
    expect(setup.narrator).toMatchObject({ id: narratorId, name: 'Storyteller' })
    expect(setup.backgroundImage).toBe('https://x/bg.png')
    expect(setup.rules).toBe('VtM')
    const detail = (await storage.getGame(name))!
    expect(detail.setup.preferences).toEqual(preferences)
    expect(detail.setup.narrator.name).toBe('Storyteller')
    expect((await storage.getSceneEntries(name, scene.id))!.map(e => e.narratorName)).toEqual(['Storyteller', 'Storyteller'])

    // Úprava vypravěče mění jen popis a portrét
    const updated = await storage.updateNarrator(name, { description: 'Tichý hlas', image: 'https://x/n.png' })
    expect(updated).toEqual({ id: narratorId, name: 'Storyteller', description: 'Tichý hlas', image: 'https://x/n.png' })
    expect(await storage.updateNarrator(name, {})).toEqual(updated)

    // Prázdný název = výchozí „Vypravěč“
    await storage.saveSetup(name, { backgroundImage: null, rules: '', narratorName: '', proseFonts: [], preferences: DEFAULT_CAMPAIGN_PREFERENCES })
    expect((await storage.getGame(name))!.setup.narrator.name).toBe('Vypravěč')
    await storage.deleteGame(name)
  })

  it('migrace vypravěče v1 → v2: doplňkový prompt AI se přesune do _legacy', async () => {
    const id = (await storage.getGame(G))!.setup.narrator.id
    await database.db.execute(sql`UPDATE entities SET fields = '{"description":"Popis","aiPrompt":"Mluv temně."}'::jsonb, schema_version = 1 WHERE id = ${id}`)
    expect((await storage.getGame(G))!.setup.narrator.description).toBe('Popis')
    expect(parseFields('narrator', { description: 'Popis', aiPrompt: 'Mluv temně.' }, 1)).toEqual({ description: 'Popis', _legacy: { aiPrompt: 'Mluv temně.' } })
    expect(parseFields('narrator', { description: '', aiPrompt: ' ' }, 1)).toEqual({ description: '' })
  })
})

describe('místa', () => {
  it('rodič: neexistující → null, sám sobě / cyklus → 400; přejmenování a smazání se promítne do dětí i scén', async () => {
    const root = await storage.createLocation(G, { title: 'Praha', state: 'Hlavní město.', parentLocation: 'Neexistuje' })
    expect(root).toMatchObject({ title: 'Praha', parentLocation: null, state: 'Hlavní město.', image: null })
    const child = await storage.createLocation(G, { title: 'Pankrác', parentLocation: 'praha' })
    expect(child.parentLocation).toBe('Praha')
    expect(child.state).toBe('')
    await expect(storage.updateLocation(G, root.id, { title: 'Praha', parentLocation: 'Pankrác' })).rejects.toBeInstanceOf(ValidationError)
    await expect(storage.updateLocation(G, root.id, { title: 'Praha', parentLocation: 'Praha' })).rejects.toBeInstanceOf(ValidationError)
    // úprava bez stavu ho nemění
    expect((await storage.updateLocation(G, root.id, { title: 'Praha' })).state).toBe('Hlavní město.')
    const scene = await storage.createScene(G, { title: 'Na Pankráci', location: 'pankrác' })
    expect(scene.location).toBe('Pankrác')
    await storage.updateLocation(G, child.id, { title: 'Pankrácká pláň', state: 'Pod věží.' })
    const renamed = (await storage.getGame(G))!
    expect(renamed.scenes.find(s => s.id === scene.id)?.location).toBe('Pankrácká pláň')
    expect(renamed.locations.find(l => l.id === child.id)?.state).toBe('Pod věží.')
    await storage.deleteLocation(G, child.id)
    expect((await storage.getGame(G))!.scenes.find(s => s.id === scene.id)?.location).toBeNull()
    await storage.deleteScene(G, scene.id)
    const sub = await storage.createLocation(G, { title: 'Vyšehrad', parentLocation: 'Praha' })
    await storage.updateLocation(G, root.id, { title: 'Hlavní Praha' })
    expect((await storage.listLocations(G)).find(l => l.id === sub.id)?.parentLocation).toBe('Hlavní Praha')
  })

  it('stará data (v1): popis → stav místa, tajemství → poznámky, typ a stav → _legacy (migrace 0020 + kinds)', async () => {
    expect(parseFields('location', { type: 'city', status: 'known', description: 'Popis', secrets: 'Tajné' }, 1)).toEqual({
      _legacy: { type: 'city', status: 'known', description: 'Popis', secrets: 'Tajné' },
      secret: '',
      stateSceneId: null,
      secretSceneId: null,
    })
  })
})

describe('sezení', () => {
  it('kolize začátku se posune o 1 ms, seznam je od nejnovějšího, update na cizí začátek = 409', async () => {
    const a = await storage.createSession(G, { startedAt: 1_700_000_000_000, durationSeconds: 60, fun: 7.5 })
    const b = await storage.createSession(G, { startedAt: 1_700_000_000_000, durationSeconds: 10, fun: 5 })
    expect(b.startedAt).toBe(1_700_000_000_001)
    expect((await storage.listSessions(G)).map(s => s.id)).toEqual([b.id, a.id])
    await expect(storage.updateSession(G, a.id, { startedAt: b.startedAt, durationSeconds: 1, fun: 1 })).rejects.toBeInstanceOf(ConflictError)
    const upd = await storage.updateSession(G, a.id, { startedAt: 1_600_000_000_000, durationSeconds: 1, fun: 1, description: 'x' })
    expect(upd.id).toBe(a.id)
    expect(upd.description).toBe('x')
    // Obsah pro dospělé: výchozí ne, úprava bez příznaku ho nemění
    expect(upd.adult).toBe(false)
    expect((await storage.updateSession(G, a.id, { startedAt: upd.startedAt, durationSeconds: 1, fun: 1, adult: true })).adult).toBe(true)
    expect((await storage.updateSession(G, a.id, { startedAt: upd.startedAt, durationSeconds: 1, fun: 2 })).adult).toBe(true)
    expect((await storage.listSessions(G)).find(s => s.id === a.id)?.adult).toBe(true)
    await storage.deleteSession(G, b.id)
    expect(await storage.listSessions(G)).toHaveLength(1)
  })

  it('připojené scény: neznámé se vypustí, úprava bez scén je nemění, přejmenování i smazání scény se promítne', async () => {
    const scene = await storage.createScene(G, { title: 'Scéna sezení' })
    const s = await storage.createSession(G, { startedAt: 1_500_000_000_000, durationSeconds: 60, fun: 6, scenes: [scene.title, 'Neexistující scéna', scene.title] })
    expect(s.scenes).toEqual([scene.title])
    expect((await storage.updateSession(G, s.id, { startedAt: s.startedAt, durationSeconds: 60, fun: 7 })).scenes).toEqual([scene.title])
    await storage.updateScene(G, scene.id, { title: 'Scéna sezení 2' })
    expect((await storage.listSessions(G)).find(x => x.id === s.id)?.scenes).toEqual(['Scéna sezení 2'])
    await storage.deleteScene(G, scene.id)
    expect((await storage.listSessions(G)).find(x => x.id === s.id)?.scenes).toEqual([])
    await storage.deleteSession(G, s.id)
  })

  it('rozepsané sezení: uloží historii stopek, přepíše ji a null ji zahodí', async () => {
    expect(await storage.getSessionDraft(G)).toBeNull()
    const draft = { events: [{ type: 'start' as const, at: 1_700_000_000_000 }, { type: 'pause' as const, at: 1_700_000_060_000 }, { type: 'start' as const, at: 1_700_000_120_000 }], fun: 6.5, description: 'rozepsáno', adult: true, scenes: ['Scéna A'], customDuration: { hours: 1, minutes: 60 } }
    await storage.saveSessionDraft(G, draft)
    expect(await storage.getSessionDraft(G)).toEqual(draft)
    await storage.saveSessionDraft(G, { ...draft, description: 'dál' })
    expect((await storage.getSessionDraft(G))?.description).toBe('dál')
    await storage.saveSessionDraft(G, null)
    expect(await storage.getSessionDraft(G)).toBeNull()
    await expect(storage.getSessionDraft('Neexistuje')).rejects.toBeInstanceOf(NotFoundError)
  })
})

describe('export → import (round trip přes Obsidian vault)', () => {
  it('vyexportovaná hra se dá načíst v1 providerem a znovu importovat se stejným obsahem', async () => {
    const vault = path.join(tmp, 'vault')
    // Prózová scéna s obrázkem z assetů – do vaultu se musí dostat jako markdown s překopírovaným obrázkem
    const illustration = await storage.saveAsset(G, { kind: 'illustration', ownerName: 'Próza', filename: 'ilu.png', mimeType: 'image/png', data: Buffer.from('ilu') })
    const sound = await storage.saveAsset(G, { kind: 'narration', filename: 'kapitola.mp3', mimeType: 'audio/mpeg', data: Buffer.from('kapitola-audio') })
    const photos = [
      await storage.saveAsset(G, { kind: 'illustration', filename: 'foto-1.png', mimeType: 'image/png', data: Buffer.from('foto-1') }),
      await storage.saveAsset(G, { kind: 'illustration', filename: 'foto-2.png', mimeType: 'image/png', data: Buffer.from('foto-2') }),
    ]
    const prose = await storage.createScene(G, { title: 'Próza', mode: 'prose', photoStory: true, gallery: photos })
    await storage.saveSceneDocument(G, prose.id, {
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Kapitola' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'Souvislý ', marks: [{ type: 'bold' }] }, { type: 'text', text: 'text.' }] },
        { type: 'image', attrs: { src: illustration, layout: 'left', alt: 'ilu' } },
        { type: 'audio', attrs: { src: sound, kind: 'narration', title: 'Úvod', start: 5, end: null } },
      ],
    })
    // Próza s textem se počítá jako „má co shrnout“ a změna textu označí shrnutí za zastaralé
    const proseMeta = (await storage.getGame(G))!.scenes.find(s => s.id === prose.id)!
    expect(proseMeta.entryCount).toBe(1)
    expect(proseMeta.summaryStale).toBe(true)
    const exporter = new ObsidianExporter(storage, assetStore)
    const dir = await exporter.exportGame(G, vault)
    expect(dir).toBe(path.join(vault, G))
    const v1 = new ObsidianVaultProvider(vault)
    const exported = await v1.getGame(G)
    const original = (await storage.getGame(G))!
    const exportedProse = exported!.scenes.find(s => s.title === 'Próza')!
    expect(exportedProse.mode).toBe('prose')
    expect(exportedProse.photoStory).toBe(true)
    const exportedPhotos = await Promise.all(exportedProse.gallery.map(ref => fs.readFile(path.join(dir, ref), 'utf8')))
    expect(exportedPhotos).toEqual(['foto-1', 'foto-2'])
    const proseFiles = await fs.readdir(path.join(dir, 'scenes'))
    const proseFile = proseFiles.find(f => f.includes('Próza'))!
    const proseBody = await fs.readFile(path.join(dir, 'scenes', proseFile), 'utf8')
    expect(proseBody).toContain('## Kapitola')
    expect(proseBody).toContain('**Souvislý** text.')
    expect(proseBody).toMatch(/!\[ilu\]\(illustrations\/[^)]+\) <!-- layout="left" -->/)
    expect(proseBody).toContain('![🔊 Úvod](sounds/%C3%9Avod.mp3) <!-- sound kind="narration" start="5" -->')
    expect((await fs.readFile(path.join(dir, 'sounds', 'Úvod.mp3'))).toString()).toBe('kapitola-audio')
    expect(exported?.setup.characters.map(c => c.name)).toEqual(original.setup.characters.map(c => c.name))
    expect(exported?.scenes.map(s => [s.order, s.title, s.characters])).toEqual(original.scenes.map(s => [s.order, s.title, s.characters]))
    expect(exported?.locations.map(l => [l.title, l.parentLocation, l.state])).toEqual(original.locations.map(l => [l.title, l.parentLocation, l.state]))
    expect(exported?.setup.characters[0].image).toMatch(/^portraits\//)
    expect((await v1.getSceneEntries(G, exported!.scenes[0].id))?.map(e => e.text)).toEqual((await storage.getSceneEntries(G, original.scenes[0].id))?.map(e => e.text))

    const importer = new VaultImporter(vault, storage)
    await expect(importer.importGame(G)).rejects.toBeInstanceOf(ConflictError)
    const report = await importer.importGame(G, { replace: true })
    // Próza se z vaultu zpět neimportuje (jen jednosměrný markdown), takže její ilustrace se nepočítá – jen portrét a galerie fotopříběhu
    expect(report.assets).toBe(3)
    expect(report.missingAssets).toEqual([])
    const reimported = (await storage.getGame(G))!
    expect(reimported.setup.characters.map(c => c.name)).toEqual(original.setup.characters.map(c => c.name))
    expect(reimported.setup.characters[0].image).toMatch(/^assets\//)
    const reimportedProse = reimported.scenes.find(s => s.title === 'Próza')!
    expect(reimportedProse.photoStory).toBe(true)
    expect(reimportedProse.gallery).toEqual([expect.stringMatching(/^assets\//), expect.stringMatching(/^assets\//)])
    expect(reimported.scenes.map(s => [s.order, s.title, s.characters])).toEqual(original.scenes.map(s => [s.order, s.title, s.characters]))
    expect(reimported.locations.map(l => [l.title, l.parentLocation, l.state])).toEqual(original.locations.map(l => [l.title, l.parentLocation, l.state]))
    expect((await storage.listSessions(G)).length).toBe(1)
    expect((await storage.getSceneEntries(G, reimported.scenes[0].id))?.length).toBe(4)
  })
})
