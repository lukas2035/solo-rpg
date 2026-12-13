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
import { ModuleRepository } from '../../../solo-rpg-be/src/storage/ModuleRepository.js'
import { PostgresProvider } from '../../../solo-rpg-be/src/storage/PostgresProvider.js'
import { MODULE_ID, addAdultStyle, type AcceptResponse, type GenerateResponse, type ImagePromptResponse } from '../shared/index.js'
import sceneOpening from '../server/index.js'
import { SECRET_MEMORY_TITLE } from '../server/service.js'

const log = { warn() {}, info() {}, error() {}, debug() {}, trace() {}, fatal() {}, child: () => log } as unknown as FastifyBaseLogger
const DATABASE_URL = loadConfig().databaseUrl
const PREFIX = 'Test zacatek sceny '

const OPENING = 'Mlha leží nad hřbitovem a brána tiše vrže.'
const SECRET = 'Hrobník Josef je upír a čeká na půlnoc.'
const OPENING_WITH_SECRET = `${OPENING}\n\n=== TAJNÉ POZADÍ ===\n${SECRET}`
const IMAGE_PROMPT = 'foggy graveyard at night, creaking gate --ar 16:9'

const build = vi.fn(async (_request: ContextRequest) => ({
  sections: [{ id: 'prev', title: 'Minulá scéna', markdown: 'Hrdinové utekli z vesnice.' }],
  sources: [],
}))
const contextBuilder: ServerModule = {
  manifest: { id: 'ctx-a', name: 'ctx-a', description: '', icon: '🧩', contextBuilder: { label: 'ctx-a', hint: '' } },
  contextBuilder: { build },
}

const config = {
  dataDir: path.join(os.tmpdir(), 'solo-rpg-scene-opening-test'),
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
const generate = async (scene: SceneMeta, payload: Partial<{ brief: string; length: string; secret: string; secretHints: string; previous: boolean }> = {}) => {
  const res = await post(scene, 'generate', { brief: 'Hororová scéna, pomalé tempo.', length: 'medium', secret: 'always', ...payload })
  expect(res.statusCode).toBe(200)
  return { body: res.json<GenerateResponse>(), raw: res.body }
}
const accept = async (scene: SceneMeta, runId: string) => {
  const res = await post(scene, 'accept', { runId })
  expect(res.statusCode).toBe(200)
  return res.json<AcceptResponse>()
}
const runOf = async (runId: string) => (await generation.getRun(await generation.gameId(G), runId))!
const memoryOf = async (scene: SceneMeta) => generation.listMemory(await generation.gameId(G), scene.id)
const sceneOf = async (scene: SceneMeta) => (await storage.getGame(G))!.scenes.find(s => s.id === scene.id)!

beforeAll(async () => {
  database = await openDatabase(DATABASE_URL)
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'solo-rpg-scene-opening-'))
  storage = new PostgresProvider(database.db, new FsAssetStore(path.join(tmp, 'assets')))
  generation = new GenerationRepository(database.db, name => storage.getGameRow(name))
  host = new ModuleHost([sceneOpening, contextBuilder], {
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
  await storage.createLocation(G, { title: 'Hřbitov', state: 'Starý hřbitov za vsí.' })
  play = await storage.createScene(G, {
    title: 'Noc na hřbitově',
    mode: 'play',
    location: 'Hřbitov',
    description: 'Postavy hledají ztracený hrob.',
    characters: [klara.name, josef.name],
    aiCharacters: [josef.name],
  })
  prose = await storage.createScene(G, { title: 'Ráno', mode: 'prose' })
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

describe('generování úvodu', () => {
  it('hraná scéna: zprávy obsahují zadání, scénu, postavy, kontext a stav místa', async () => {
    mockAi(OPENING_WITH_SECRET)
    await host.update(G, 'ctx-a', { enabled: true })
    await storage.saveGameAi(G, { ...defaultGameAiConfig(), contextBuilder: 'ctx-a' })
    const { body } = await generate(play)
    expect(build).toHaveBeenCalledOnce()
    const run = await runOf(body.runId)
    const [system, user] = run.trace!.messages
    expect(system.content).toContain('=== TAJNÉ POZADÍ ===')
    expect(user.content).toContain('## Zadání scény\nHororová scéna, pomalé tempo.')
    expect(user.content).toContain('Hrdinové utekli z vesnice.')
    expect(user.content).toContain('Starý hřbitov za vsí.')
    expect(user.content).toContain('## Postavy hráče')
    expect(user.content).toContain('## Další postavy ve scéně')
    expect(user.content).not.toContain('Dosavadní text scény')
  })

  it('bez builderu je zpráva bez kontextu', async () => {
    mockAi(OPENING)
    const { body } = await generate(play, { secret: 'off' })
    expect(build).not.toHaveBeenCalled()
    const [system, user] = (await runOf(body.runId)).trace!.messages
    expect(user.content).not.toContain('Hrdinové utekli z vesnice.')
    expect(system.content).not.toContain('=== TAJNÉ POZADÍ ===')
  })

  it('routa nevrací tajné pozadí; běh je tajný a pozadí drží jen jeho výstup', async () => {
    mockAi(OPENING_WITH_SECRET)
    const { body, raw } = await generate(play)
    expect(body).toMatchObject({ text: OPENING, hasSecret: true })
    expect(raw).not.toContain(SECRET)
    const run = await runOf(body.runId)
    expect(run).toMatchObject({ secret: true, status: 'ok', generatorId: 'opening', output: { text: OPENING, secret: SECRET } })
  })

  it('do skryté paměti se tajné pozadí zapíše až po accept, opakovaný accept nic nezdvojí', async () => {
    mockAi(OPENING_WITH_SECRET)
    const { body } = await generate(play)
    expect(await memoryOf(play)).toEqual([])
    const first = await accept(play, body.runId)
    const second = await accept(play, body.runId)
    expect(first.memoryItemId).not.toBeNull()
    expect(second.memoryItemId).toBe(first.memoryItemId)
    const memory = await memoryOf(play)
    expect(memory).toHaveLength(1)
    expect(memory[0]).toMatchObject({ title: SECRET_MEMORY_TITLE, markdown: SECRET, runId: body.runId, generatorId: 'opening' })
  })

  it('zahozený běh nic nezanechá', async () => {
    mockAi(OPENING_WITH_SECRET)
    const discarded = await generate(play)
    const kept = await generate(play)
    expect(await memoryOf(play)).toEqual([])
    await accept(play, kept.body.runId)
    const memory = await memoryOf(play)
    expect(memory.map(m => m.runId)).toEqual([kept.body.runId])
    expect(memory.map(m => m.runId)).not.toContain(discarded.body.runId)
  })

  it('model nevrátil oddělovač: úvod je celý text, tajné pozadí nevznikne', async () => {
    mockAi(OPENING)
    const { body } = await generate(play)
    expect(body).toMatchObject({ text: OPENING, hasSecret: false, noSecretReason: null })
    expect(await accept(play, body.runId)).toEqual({ memoryItemId: null })
    expect(await memoryOf(play)).toEqual([])
  })

  it('nech na AI: prompt s rozhodnutím; AI pozadí odmítne → nic do paměti, důvod v odpovědi', async () => {
    mockAi(`${OPENING}\n\n=== TAJNÉ POZADÍ ===\nŽÁDNÉ – Klidná scéna bez skrytého dna.`)
    const { body } = await generate(play, { secret: 'auto' })
    expect(body).toMatchObject({ text: OPENING, hasSecret: false, noSecretReason: 'Klidná scéna bez skrytého dna.' })
    const run = await runOf(body.runId)
    expect(run.trace!.messages[0].content).toContain('ŽÁDNÉ – ')
    expect(run.trace!.messages[1].content).toContain('Rozhodni, jestli scéna tajné pozadí potřebuje.')
    expect(await accept(play, body.runId)).toEqual({ memoryItemId: null })
    expect(await memoryOf(play)).toEqual([])
  })

  it('nápady pro tajné pozadí jdou jen do běhu, ne do zadání scény ani klientovi', async () => {
    mockAi(OPENING_WITH_SECRET)
    const hints = 'hrobník je upír (spíš ano)\nhrobník je jen podivín'
    const { body, raw } = await generate(play, { secret: 'auto', secretHints: hints })
    expect(raw).not.toContain('upír')
    const run = await runOf(body.runId)
    expect(run.secret).toBe(true)
    expect(run.input).toMatchObject({ secret: 'auto', secretHints: hints })
    expect(run.trace!.messages[1].content).toContain(`## Nápady pro tajné pozadí (od hráče)\n- hrobník je upír (spíš ano)\n- hrobník je jen podivín`)
    expect(run.trace!.messages[0].content).not.toContain('ŽÁDNÉ – ')
    expect((await sceneOf(play)).aiPrompt).not.toContain('upír')

    const off = await generate(play, { secret: 'off', secretHints: hints })
    expect((await runOf(off.body.runId)).trace!.messages[1].content).not.toContain('upír')
  })

  it('nech na AI: AI pozadí vytvoří → zapíše se jako obvykle', async () => {
    mockAi(OPENING_WITH_SECRET)
    const { body } = await generate(play, { secret: 'auto' })
    expect(body).toMatchObject({ hasSecret: true, noSecretReason: null })
    expect((await accept(play, body.runId)).memoryItemId).not.toBeNull()
  })

  it('v próze tajné pozadí nevzniká, i když o něj klient požádá', async () => {
    mockAi(OPENING_WITH_SECRET)
    const { body } = await generate(prose)
    expect(body.hasSecret).toBe(false)
    const run = await runOf(body.runId)
    expect(run.secret).toBe(false)
    expect(run.trace!.messages[0].content).not.toContain('=== TAJNÉ POZADÍ ===')
    expect(run.trace!.messages[1].content).toContain('## Postavy ve scéně')
    expect(await accept(prose, body.runId)).toEqual({ memoryItemId: null })
    expect(await memoryOf(prose)).toEqual([])
  })

  it('navazuje na dosavadní text scény', async () => {
    mockAi(OPENING)
    await storage.saveSceneEntries(G, play.id, [{ id: 'e1', characterName: null, narratorName: 'Vypravěč', text: 'Brána zavrzala.', timestamp: 1 }])
    const { body } = await generate(play, { secret: 'off' })
    expect((await runOf(body.runId)).trace!.messages[1].content).toContain('## Dosavadní text scény (konec)')
  })

  it('na přání naváže na předchozí scénu (shrnutí a konec textu), jen pro tento běh', async () => {
    mockAi(OPENING)
    await storage.saveSceneEntries(G, play.id, [{ id: 'e1', characterName: null, narratorName: 'Vypravěč', text: 'Hrobník zmizel v kryptě.', timestamp: 1 }])
    await storage.updateScene(G, play.id, { title: play.title, summary: 'Hrdinové našli kryptu, hrobník utekl.' })

    const linked = await generate(prose, { previous: true })
    const user = (await runOf(linked.body.runId)).trace!.messages[1].content
    expect(user).toContain('## Předchozí scéna: Noc na hřbitově')
    expect(user).toContain('Hrdinové našli kryptu, hrobník utekl.')
    expect(user).toContain('Hrobník zmizel v kryptě.')
    expect(user).toContain('Děj navazuje na předchozí scénu')
    expect((await sceneOf(prose)).aiPrompt).not.toContain('krypt')

    const plain = await generate(prose)
    expect((await runOf(plain.body.runId)).trace!.messages[1].content).not.toContain('## Předchozí scéna')

    // První scéna předchozí nemá – volba nic nepřidá
    const first = await generate(play, { previous: true, secret: 'off' })
    expect((await runOf(first.body.runId)).trace!.messages[1].content).not.toContain('## Předchozí scéna')
  })
})

describe('zadání scény a styl 🔞', () => {
  it('generování uloží zadání do scény; beze změny scénu nemění', async () => {
    mockAi(OPENING)
    const first = await generate(play, { brief: 'Nové zadání.' })
    expect(first.body.sceneUpdated).toBe(true)
    expect(await sceneOf(play)).toMatchObject({ aiPrompt: 'Nové zadání.', adult: false })
    const second = await generate(play, { brief: 'Nové zadání.' })
    expect(second.body.sceneUpdated).toBe(false)
  })

  it('generování se stylem označí scénu 🔞 a použije AI pro 🔞', async () => {
    mockAi(OPENING)
    const brief = addAdultStyle('Noční klub.', '**Styl scény (🔞):**\nPiš otevřeně.')
    const { body } = await generate(play, { brief })
    expect(body.sceneUpdated).toBe(true)
    expect(await sceneOf(play)).toMatchObject({ aiPrompt: brief, adult: true })
    expect((await runOf(body.runId)).trace!.ai!.usage).toBe('text-adult')
  })

  it('příliš dlouhé zadání odmítne', async () => {
    const res = await post(play, 'generate', { brief: 'x'.repeat(5001), length: 'medium', secret: 'off' })
    expect(res.statusCode).toBe(400)
  })
})

describe('prompt obrázku', () => {
  it('druhý běh má parentRunId, vlastní použití AI, nedostane paměť ani tajné pozadí', async () => {
    mockAi(OPENING_WITH_SECRET, `\`\`\`\n${IMAGE_PROMPT}\n\`\`\``)
    await host.update(G, 'ctx-a', { enabled: true })
    await storage.saveGameAi(G, { ...defaultGameAiConfig(), contextBuilder: 'ctx-a' })
    const { body } = await generate(play)
    await accept(play, body.runId)
    build.mockClear()

    const res = await post(play, 'image-prompt', { parentRunId: body.runId, text: 'Upravený úvod u brány.' })
    expect(res.statusCode).toBe(200)
    const image = res.json<ImagePromptResponse>()
    expect(image.prompt).toBe(IMAGE_PROMPT)
    expect(build).not.toHaveBeenCalled()
    const run = await runOf(image.runId)
    expect(run).toMatchObject({ parentRunId: body.runId, secret: false, status: 'ok' })
    expect(run.trace!.ai!.usage).toBe('image-prompt')
    expect(run.trace!.memory).toEqual([])
    const user = run.trace!.messages[1].content
    expect(user).toContain('Upravený úvod u brány.')
    expect(user).not.toContain(SECRET)
    expect(user).not.toContain('Hrdinové utekli z vesnice.')
  })

  it('accept ani prompt obrázku nepřijmou cizí běh', async () => {
    mockAi(OPENING_WITH_SECRET, IMAGE_PROMPT)
    const { body } = await generate(play)
    const image = (await post(play, 'image-prompt', { parentRunId: body.runId, text: OPENING })).json<ImagePromptResponse>()
    expect((await post(play, 'accept', { runId: image.runId })).statusCode).toBe(400)
    expect((await post(prose, 'accept', { runId: body.runId })).statusCode).toBe(400)
    expect((await post(play, 'accept', { runId: 'gen_neni' })).statusCode).toBe(400)
    expect((await post(prose, 'image-prompt', { parentRunId: body.runId, text: OPENING })).statusCode).toBe(400)
    expect(await memoryOf(play)).toEqual([])
  })
})
