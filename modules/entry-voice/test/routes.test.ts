import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify'
import { defaultGameAiConfig, type ProseDoc, type SceneMeta } from '@solo-rpg/shared'
// Výjimka §3.4 pravidlo 6: testy modulu smějí sáhnout do jádra, aby ho spustily nad skutečným Postgresem
import type { Config } from '../../../solo-rpg-be/src/config.js'
import { loadConfig } from '../../../solo-rpg-be/src/config.js'
import { ModuleHost } from '../../../solo-rpg-be/src/moduleHost/host.js'
import { registerModuleRoutes } from '../../../solo-rpg-be/src/moduleHost/routes.js'
import { registerGameRoutes, sendError } from '../../../solo-rpg-be/src/routes/games.js'
import { FsAssetStore } from '../../../solo-rpg-be/src/storage/AssetStore.js'
import { openDatabase, type Database } from '../../../solo-rpg-be/src/storage/db.js'
import { GenerationRepository } from '../../../solo-rpg-be/src/storage/GenerationRepository.js'
import { ModuleRepository } from '../../../solo-rpg-be/src/storage/ModuleRepository.js'
import type { ObsidianExporter } from '../../../solo-rpg-be/src/storage/ObsidianExporter.js'
import { PostgresProvider } from '../../../solo-rpg-be/src/storage/PostgresProvider.js'
import type { VaultManager } from '../../../solo-rpg-be/src/vault/VaultManager.js'
import {
  MODULE_ID,
  speechText,
  splitSpeaker,
  textHash,
  VoiceSettingsSchema,
  type AltVoiceOption,
  type SceneRecording,
  type SceneVoices,
  type VoiceRecording,
} from '../shared/index.js'
import entryVoice from '../server/index.js'

const log = { warn() {}, info() {}, error() {}, debug() {}, trace() {}, fatal() {}, child: () => log } as unknown as FastifyBaseLogger
const DATABASE_URL = loadConfig().databaseUrl
const PREFIX = 'Test namlouvani '
const STORY = 'Muž s **baterkou** přitiskne dva prsty na [[Plomba|plombu]].'

const config = {
  dataDir: path.join(os.tmpdir(), 'solo-rpg-entry-voice-test'),
  ai: {
    providers: { openrouter: { apiKey: 'or-key' }, mistral: { apiKey: null }, venice: { apiKey: 'venice-key' }, elevenlabs: { apiKey: 'el-key' } },
    maxTokens: 100,
    temperature: 0.5,
    contextTokens: 1000,
    generationRunsKept: 200,
  },
} as unknown as Config

let database: Database
let tmp: string
let storage: PostgresProvider
let host: ModuleHost
let app: FastifyInstance
/** Routy jádra (ukládání scény volá hooky modulů) */
let core: FastifyInstance
let G: string
let play: SceneMeta
let counter = 0

/** Stub ElevenLabs: každé volání vrátí jiné bajty (jiný soubor); zapamatuje si URL a tělo požadavků */
const mockSpeech = () => {
  let call = 0
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
    call++
    return new Response(Buffer.from(`mp3-${call}`), { status: 200, headers: { 'content-type': 'audio/mpeg' } })
  })
}

const base = () => `/api/games/${encodeURIComponent(G)}/modules/${MODULE_ID}/scenes/${play.id}`
const narrate = (entryId = 'e1') => app.inject({ method: 'POST', url: `${base()}/entries/${entryId}` })
const voices = async () => (await app.inject({ method: 'GET', url: base() })).json<SceneVoices>()
const assetExists = async (ref: string) => (await storage.getAsset(G, ref.slice('assets/'.length))) !== null

beforeAll(async () => {
  database = await openDatabase(DATABASE_URL)
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'solo-rpg-entry-voice-'))
  storage = new PostgresProvider(database.db, new FsAssetStore(path.join(tmp, 'assets')))
  const generation = new GenerationRepository(database.db, name => storage.getGameRow(name))
  host = new ModuleHost([entryVoice], { storage, repo: new ModuleRepository(database.db, name => storage.getGameRow(name)), generation, config, log })
  await host.setup()
  app = Fastify({ logger: false })
  app.setErrorHandler((error, _request, reply) => sendError(reply, error))
  await registerModuleRoutes(app, host)
  await app.ready()
  core = Fastify({ logger: false })
  await registerGameRoutes(core, { storage, watcher: { noteOwnChange() {} } } as unknown as VaultManager, config, {} as ObsidianExporter, host)
  await core.ready()
})

beforeEach(async () => {
  G = `${PREFIX}${Date.now()} ${++counter}`
  await storage.createGame(G)
  await host.update(G, MODULE_ID, { enabled: true })
  play = await storage.createScene(G, { title: 'Sklad', mode: 'play' })
  await storage.saveSceneEntries(G, play.id, [
    { id: 'e1', characterName: null, narratorName: 'Vypravěč', text: STORY, timestamp: 1 },
    { id: 'e2', characterName: null, narratorName: 'Vypravěč', text: 'Zevnitř bedny se neozve nic.', timestamp: 2 },
  ])
})

afterEach(() => {
  vi.restoreAllMocks()
})

afterAll(async () => {
  await app?.close()
  await core?.close()
  for (const g of await storage.listGames()) if (g.name.startsWith(PREFIX)) await storage.deleteGame(g.name)
  await database.close()
  await fs.rm(tmp, { recursive: true, force: true })
})

describe('namlouvání repliky', () => {
  it('pošle hlasové AI čistý text výchozím hlasem a uloží nahrávku mimo knihovnu zvuků', async () => {
    const fetch = mockSpeech()
    const res = await narrate()
    expect(res.statusCode).toBe(200)
    const recording = res.json<VoiceRecording>()
    expect(recording.ref).toMatch(/^assets\/.+\.mp3$/)
    expect(recording.textHash).toBe(textHash(STORY))

    const [url, init] = fetch.mock.calls[0]
    expect(String(url)).toContain('/v1/text-to-speech/cgSgspJ2msm6clMCkdW9')
    expect(JSON.parse(String(init?.body))).toMatchObject({ text: 'Muž s baterkou přitiskne dva prsty na plombu.', model_id: 'eleven_v4' })

    expect(await voices()).toEqual({ e1: recording })
    expect(await assetExists(recording.ref)).toBe(true)
    expect(await storage.listProseSounds(G)).toEqual([])
  })

  it('znovu namluvená replika nahradí starou nahrávku i soubor', async () => {
    mockSpeech()
    const first = (await narrate()).json<VoiceRecording>()
    const second = (await narrate()).json<VoiceRecording>()
    expect(second.ref).not.toBe(first.ref)
    expect(await assetExists(first.ref)).toBe(false)
    expect((await voices()).e1).toEqual(second)
  })

  it('nahrávku smazané repliky výpis uklidí i se souborem', async () => {
    mockSpeech()
    const recording = (await narrate('e2')).json<VoiceRecording>()
    const entries = (await storage.getSceneEntries(G, play.id))!
    await storage.saveSceneEntries(G, play.id, entries.filter(e => e.id !== 'e2'))
    expect(await voices()).toEqual({})
    expect(await assetExists(recording.ref)).toBe(false)
  })

  it('smazání repliky ve scéně hned smaže její nahrávky obou hlasů i se soubory', async () => {
    mockSpeech()
    const marek = await storage.createCharacter(G, { firstName: 'Marek', lastName: 'Novák', nickname: 'Marek' })
    const line = (id: string) => ({ id, characterName: marek.name, text: `Text ${id}.`, timestamp: 1 })
    const save = (ids: string[]) => core.inject({ method: 'PUT', url: `/api/games/${encodeURIComponent(G)}/scenes/${play.id}`, payload: ids.map(line) })
    const data = (key: string, entity: string, payload: Record<string, unknown>) =>
      app.inject({ method: 'PUT', url: `/api/games/${encodeURIComponent(G)}/modules/${MODULE_ID}/data/${key}?entity=${entity}`, payload })
    expect((await save(['m1', 'm2', 'm3'])).statusCode).toBe(204)
    const refs: Record<string, string[]> = { m1: [], m2: [], m3: [] }
    const narrateAll = async () => {
      for (const id of Object.keys(refs)) refs[id].push((await narrate(id)).json<VoiceRecording>().ref)
    }
    await narrateAll()
    await data('characterAltVoice', marek.id, { ai: 'speech-male' })
    await data('voiceCast', play.id, { alt: [marek.id] })
    await narrateAll()

    // Bez načtení nahrávek (GET), i s vypnutým modulem
    await host.update(G, MODULE_ID, { enabled: false })
    expect((await save(['m2'])).statusCode).toBe(204)
    for (const ref of [...refs.m1, ...refs.m3]) expect(await assetExists(ref)).toBe(false)
    expect(refs.m2).toHaveLength(2)
    for (const ref of refs.m2) expect(await assetExists(ref)).toBe(true)
  })

  it('replika smazaná během namlouvání po sobě nenechá nahrávku', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      await storage.saveSceneEntries(G, play.id, [])
      return new Response(Buffer.from('mp3'), { status: 200, headers: { 'content-type': 'audio/mpeg' } })
    })
    const saved = vi.spyOn(storage, 'saveModuleFile')
    expect((await narrate('e1')).statusCode).toBe(404)
    expect(saved).toHaveBeenCalledTimes(1)
    expect(await assetExists(await saved.mock.results[0].value as string)).toBe(false)
  })

  it('DELETE smaže nahrávku; „Smazat data modulu“ smaže i soubory', async () => {
    mockSpeech()
    const one = (await narrate('e1')).json<VoiceRecording>()
    const two = (await narrate('e2')).json<VoiceRecording>()
    expect((await app.inject({ method: 'DELETE', url: `${base()}/entries/e1` })).statusCode).toBe(204)
    expect(await assetExists(one.ref)).toBe(false)
    expect(Object.keys(await voices())).toEqual(['e2'])

    await host.update(G, MODULE_ID, { enabled: false })
    await host.deleteData(G, MODULE_ID)
    expect(await assetExists(two.ref)).toBe(false)
  })

  it('smazání scény smaže i soubory jejích nahrávek (hook před smazáním)', async () => {
    mockSpeech()
    const one = (await narrate('e1')).json<VoiceRecording>()
    const two = (await narrate('e2')).json<VoiceRecording>()
    // Jako route DELETE /scenes/:scene v jádru: nejdřív hook modulů, pak smazání
    await host.sceneDeleting(G, play.id)
    await storage.deleteScene(G, play.id)
    expect(await assetExists(one.ref)).toBe(false)
    expect(await assetExists(two.ref)).toBe(false)
  })

  it('kampaň bez hlasové AI → 503 s hláškou, nic se neuloží', async () => {
    const fetch = mockSpeech()
    const ai = defaultGameAiConfig()
    await storage.saveGameAi(G, { ...ai, ais: ai.ais.filter(a => a.kind !== 'speech') })
    const res = await narrate()
    expect(res.statusCode).toBe(503)
    expect(res.json<{ error: string }>().error).toContain('nemá žádnou hlasovou AI')
    expect(fetch).not.toHaveBeenCalled()
    expect(await voices()).toEqual({})
  })

  it('replika postavy s vlastním hlasem se namluví zvolenou hlasovou AI, ostatní výchozím hlasem', async () => {
    const fetch = mockSpeech()
    const klara = await storage.createCharacter(G, { firstName: 'Klára', lastName: 'Nová', nickname: 'Klára' })
    const petr = await storage.createCharacter(G, { firstName: 'Petr', lastName: 'Starý', nickname: 'Petr' })
    await storage.saveSceneEntries(G, play.id, [
      { id: 'k1', characterName: klara.name, text: 'Ahoj.', timestamp: 1 },
      { id: 'p1', characterName: petr.name, text: 'Nazdar.', timestamp: 2 },
    ])
    const ais = (await app.inject({ method: 'GET', url: `/api/games/${encodeURIComponent(G)}/modules/${MODULE_ID}/speech-ais` })).json<{ id: string; name: string }[]>()
    expect(ais.map(a => [a.id, a.name])).toEqual([['speech', 'Ženská hlasová AI'], ['speech-male', 'Mužská hlasová AI']])
    const saved = await app.inject({
      method: 'PUT',
      url: `/api/games/${encodeURIComponent(G)}/modules/${MODULE_ID}/data/characterVoice?entity=${petr.id}`,
      payload: { ai: 'speech-male' },
    })
    expect(saved.statusCode).toBe(200)

    expect((await narrate('p1')).statusCode).toBe(200)
    expect((await narrate('k1')).statusCode).toBe(200)
    expect(String(fetch.mock.calls[0][0])).toContain('/v1/text-to-speech/iP95p4xoKVk53GoZ742B')
    expect(String(fetch.mock.calls[1][0])).toContain('/v1/text-to-speech/cgSgspJ2msm6clMCkdW9')

    // Zvolená AI mezitím zmizela z nastavení → výchozí hlas
    const ai = defaultGameAiConfig()
    await storage.saveGameAi(G, { ...ai, ais: ai.ais.filter(a => a.id !== 'speech-male') })
    expect((await narrate('p1')).statusCode).toBe(200)
    expect(String(fetch.mock.calls[2][0])).toContain('/v1/text-to-speech/cgSgspJ2msm6clMCkdW9')
  })

  it('postava přepnutá ve scéně na alternativní hlas má vlastní nahrávky; ty hlavního hlasu zůstanou', async () => {
    const fetch = mockSpeech()
    const marek = await storage.createCharacter(G, { firstName: 'Marek', lastName: 'Novák', nickname: 'Marek' })
    await storage.saveSceneEntries(G, play.id, [
      { id: 'm1', characterName: marek.name, text: 'Pojď blíž.', timestamp: 1 },
      { id: 'n1', characterName: null, narratorName: 'Vypravěč', text: 'Svíčka zhasne.', timestamp: 2 },
    ])
    /** Zápis dat modulu jako z FE (obecné datové API); bez `payload` = smazání */
    const data = (key: string, entity: string, payload?: Record<string, unknown>) => {
      const url = `/api/games/${encodeURIComponent(G)}/modules/${MODULE_ID}/data/${key}?entity=${entity}`
      return payload ? app.inject({ method: 'PUT', url, payload }) : app.inject({ method: 'DELETE', url })
    }
    await data('characterVoice', marek.id, { ai: 'speech-male' })
    const main = (await narrate('m1')).json<SceneRecording>()
    const narrator = (await narrate('n1')).json<SceneRecording>()
    expect(main.alt).toBeUndefined()

    // Přepnutí ve scéně bez alternativního hlasu postavy nic nemění
    expect((await data('voiceCast', play.id, { alt: [marek.id] })).statusCode).toBe(200)
    expect(await voices()).toEqual({ m1: main, n1: narrator })

    await data('characterAltVoice', marek.id, { ai: 'speech' })
    const options = (await app.inject({ method: 'GET', url: `/api/games/${encodeURIComponent(G)}/modules/${MODULE_ID}/alt-voices` })).json<AltVoiceOption[]>()
    expect(options).toEqual([{
      characterId: marek.id,
      name: marek.name,
      voice: expect.stringMatching(/^Mužská hlasová AI – Chris/),
      altVoice: expect.stringMatching(/^Ženská hlasová AI – Jessica/),
    }])
    // Alternativní hlas zapnutý: Markova replika je nenamluvená, vypravěč beze změny
    expect(await voices()).toEqual({ n1: narrator })

    const alt = (await narrate('m1')).json<SceneRecording>()
    expect(alt.alt).toBe(true)
    expect(String(fetch.mock.calls[2][0])).toContain('/v1/text-to-speech/cgSgspJ2msm6clMCkdW9')
    expect(await assetExists(main.ref)).toBe(true)
    expect(await voices()).toEqual({ m1: alt, n1: narrator })

    // Smazání nahrávky ve scéně s alternativním hlasem smaže jen tu alternativní
    expect((await app.inject({ method: 'DELETE', url: `${base()}/entries/m1` })).statusCode).toBe(204)
    expect(await assetExists(alt.ref)).toBe(false)
    expect(await assetExists(main.ref)).toBe(true)
    const again = (await narrate('m1')).json<SceneRecording>()

    // Zpět na hlavní hlas: hraje původní nahrávka, alternativní zůstane uložená
    await data('voiceCast', play.id)
    expect(await voices()).toEqual({ m1: main, n1: narrator })
    expect(await assetExists(again.ref)).toBe(true)

    // Smazaná replika uklidí obě varianty
    await storage.saveSceneEntries(G, play.id, [{ id: 'n1', characterName: null, narratorName: 'Vypravěč', text: 'Svíčka zhasne.', timestamp: 2 }])
    expect(await voices()).toEqual({ n1: narrator })
    expect(await assetExists(main.ref)).toBe(false)
    expect(await assetExists(again.ref)).toBe(false)
  })

  it('změnu pozadí ani neznámou repliku namluvit nejde', async () => {
    mockSpeech()
    await storage.saveSceneEntries(G, play.id, [{ id: 'p1', kind: 'background', characterName: null, narratorName: null, text: 'https://example.com/pozadi.jpg', timestamp: 1 }])
    expect((await narrate('p1')).statusCode).toBe(400)
    expect((await narrate('neni')).statusCode).toBe(404)
  })
})

describe('namlouvání odstavců prózy', () => {
  let prose: SceneMeta
  const proseBase = () => `/api/games/${encodeURIComponent(G)}/modules/${MODULE_ID}/scenes/${prose.id}`
  const paragraph = (blockId: string | null, text: string) => ({
    type: 'paragraph',
    ...(blockId ? { attrs: { blockId } } : {}),
    content: [{ type: 'text', text }],
  })
  const DOC: ProseDoc = {
    type: 'doc',
    content: [
      { type: 'heading', attrs: { level: 1, blockId: 'h1' }, content: [{ type: 'text', text: 'Sklad' }] },
      paragraph('b1', 'Ve skladu je tma.'),
      paragraph('b2', 'Klára: Kdo je tam?'),
      paragraph(null, 'Odstavec bez id.'),
      { type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableCell', content: [paragraph('t1', 'Buňka')] }] }] },
    ],
  }
  const narrateBlock = (blockId: string) => app.inject({ method: 'POST', url: `${proseBase()}/blocks/${blockId}` })
  const proseVoices = async () => (await app.inject({ method: 'GET', url: proseBase() })).json<SceneVoices>()

  beforeEach(async () => {
    prose = await storage.createScene(G, { title: 'Próza', mode: 'prose' })
    await storage.saveSceneDocument(G, prose.id, DOC)
  })

  it('zapnutí uloží příznak u scény; u hrané scény zapnout nejde', async () => {
    expect((await app.inject({ method: 'PUT', url: `${proseBase()}/prose` })).statusCode).toBe(200)
    const flag = await app.inject({ method: 'GET', url: `/api/games/${encodeURIComponent(G)}/modules/${MODULE_ID}/data/proseVoice?entity=${prose.id}` })
    expect(flag.json<{ enabledAt: number } | null>()).toMatchObject({ enabledAt: expect.any(Number) })
    expect((await app.inject({ method: 'PUT', url: `${base()}/prose` })).statusCode).toBe(400)
  })

  it('namluví odstavec podle uloženého dokumentu; otisk je z prostého textu odstavce', async () => {
    const fetch = mockSpeech()
    const res = await narrateBlock('b1')
    expect(res.statusCode).toBe(200)
    const recording = res.json<VoiceRecording>()
    expect(recording.textHash).toBe(textHash('Ve skladu je tma.'))
    expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).toMatchObject({ text: 'Ve skladu je tma.' })
    expect(await proseVoices()).toEqual({ b1: recording })
  })

  it('odstavec „Jméno: text“ postavy se čte bez jména jejím hlasem', async () => {
    const fetch = mockSpeech()
    const klara = await storage.createCharacter(G, { firstName: 'Klára', lastName: 'Nová', nickname: 'Klára' })
    await app.inject({
      method: 'PUT',
      url: `/api/games/${encodeURIComponent(G)}/modules/${MODULE_ID}/data/characterVoice?entity=${klara.id}`,
      payload: { ai: 'speech-male' },
    })
    const res = await narrateBlock('b2')
    expect(res.statusCode).toBe(200)
    expect(res.json<VoiceRecording>().textHash).toBe(textHash('Klára: Kdo je tam?'))
    expect(String(fetch.mock.calls[0][0])).toContain('/v1/text-to-speech/iP95p4xoKVk53GoZ742B')
    expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).toMatchObject({ text: 'Kdo je tam?' })
  })

  it('odstavec bez id, v tabulce nebo neexistující namluvit nejde', async () => {
    mockSpeech()
    expect((await narrateBlock('t1')).statusCode).toBe(404)
    expect((await narrateBlock('neni')).statusCode).toBe(404)
  })

  it('nahrávku smazaného odstavce výpis uklidí; vypnutí smaže všechny nahrávky i příznak', async () => {
    mockSpeech()
    await app.inject({ method: 'PUT', url: `${proseBase()}/prose` })
    const heading = (await narrateBlock('h1')).json<VoiceRecording>()
    const first = (await narrateBlock('b1')).json<VoiceRecording>()
    await storage.saveSceneDocument(G, prose.id, { ...DOC, content: DOC.content!.filter(n => n.attrs?.blockId !== 'h1') })
    expect(Object.keys(await proseVoices())).toEqual(['b1'])
    expect(await assetExists(heading.ref)).toBe(false)

    expect((await app.inject({ method: 'DELETE', url: `${proseBase()}/prose` })).statusCode).toBe(204)
    expect(await assetExists(first.ref)).toBe(false)
    expect(await proseVoices()).toEqual({})
    const flag = await app.inject({ method: 'GET', url: `/api/games/${encodeURIComponent(G)}/modules/${MODULE_ID}/data/proseVoice?entity=${prose.id}` })
    expect(flag.json()).toBeNull()
  })
})

describe('mluvčí v próze', () => {
  it('odtrhne jen známé jméno před dvojtečkou', () => {
    expect(splitSpeaker('Klára: Kdo je tam?', ['Klára'])).toEqual({ speaker: 'Klára', text: 'Kdo je tam?' })
    expect(splitSpeaker('Poznámka: nic', ['Klára'])).toEqual({ speaker: null, text: 'Poznámka: nic' })
    expect(splitSpeaker('Bez mluvčího.', ['Klára'])).toEqual({ speaker: null, text: 'Bez mluvčího.' })
  })
})

describe('text k namluvení', () => {
  it('zahodí markdown, wikilinky, obrázky a komentáře', () => {
    expect(speechText('# Nadpis\n\n**Tučně** a *kurzíva*, [[Klára Nová|Klára]] a [[Krypta]].\n![obr](x.png)<!-- skryté -->\n> citát\n- bod')).toBe(
      'Nadpis\n\nTučně a kurzíva, Klára a Krypta.\n\ncitát\nbod',
    )
  })

  it('otisk textu je stabilní a liší se při změně', () => {
    expect(textHash('Ahoj')).toBe(textHash('Ahoj'))
    expect(textHash('Ahoj')).not.toBe(textHash('Ahoj!'))
  })
})

describe('nastavení', () => {
  it('starší uložené nastavení (jen značky) projde, automatické namlouvání je vypnuté', () => {
    expect(VoiceSettingsSchema.parse({ showBadges: false })).toEqual({ showBadges: false, autoAi: false, autoPlayer: false, autoPlay: true })
  })
})
