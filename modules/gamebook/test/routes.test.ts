import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify'
import type { ProseDoc, SceneMeta } from '@solo-rpg/shared'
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
import { MODULE_ID, type ChooseResponse, type SceneView } from '../shared/index.js'
import gamebook, { gamebookService } from '../server/index.js'

const log = { warn() {}, info() {}, error() {}, debug() {}, trace() {}, fatal() {}, child: () => log } as unknown as FastifyBaseLogger
const DATABASE_URL = loadConfig().databaseUrl
const PREFIX = 'Test gamebook '

const config = {
  dataDir: path.join(os.tmpdir(), 'solo-rpg-gamebook-test'),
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
let scene: SceneMeta
let counter = 0

/** Odpověď AI: text a varianty */
const reply = (text: string, ...lines: string[]) => [text, '', '=== VARIANTY ===', ...(lines.length ? lines : ['- [bez rizika] Počkat.', '- [těžká] Skočit.'])].join('\n')

const aiResponse = (content: string) =>
  new Response(JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 5 } }), { status: 200 })
/** Stub AI: odpovědi postupně podle pořadí volání, poslední se opakuje; `null` = provider spadne */
const mockAi = (...contents: (string | null)[]) => {
  let call = 0
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
    const content = contents[Math.min(call++, contents.length - 1)]
    return content === null ? new Response(JSON.stringify({ error: { message: 'mimo provoz' } }), { status: 400 }) : aiResponse(content)
  })
}

const url = (action = '', of = scene) => `/api/games/${encodeURIComponent(G)}/modules/${MODULE_ID}/scenes/${of.id}${action ? `/${action}` : ''}`
const post = (action: string, payload: object = {}, of = scene) => app.inject({ method: 'POST', url: url(action, of), payload })
const ok = async (action: string, payload: object = {}, of = scene) => {
  const res = await post(action, payload, of)
  expect(res.statusCode, res.body).toBe(200)
  return res.json<SceneView>()
}
const del = async (action: string) => (await app.inject({ method: 'DELETE', url: url(action) })).json<SceneView>()
const view = async (of = scene) => (await app.inject({ method: 'GET', url: url('', of) })).json<SceneView>()
const choose = async (payload: object) => {
  const res = await post('choose', payload)
  expect(res.statusCode, res.body).toBe(200)
  return res.json<ChooseResponse>()
}

const runOf = async (runId: string) => (await generation.getRun(await generation.gameId(G), runId))!
const sent = async (runId: string) => (await runOf(runId)).trace!.messages.map(m => m.content).join('\n\n')
const runs = async () => (await generation.listRuns(await generation.gameId(G), { limit: 200 })).filter(r => r.moduleId === MODULE_ID)

/** Text scény – jako by ho uložil editor; id bloků `b0`, `b1`… */
const setProse = async (texts: string[], of = scene) =>
  storage.saveSceneDocument(G, of.id, { type: 'doc', content: texts.map((text, i) => ({ type: 'paragraph', attrs: { blockId: `b${i}` }, content: [{ type: 'text', text }] })) } as unknown as ProseDoc)
const proseOf = async () => ((await storage.getSceneDocument(G, scene.id))?.content ?? []).map(n => (n.content ?? []).map(c => c.text).join(''))

/** Klientská část tahu: vloží koncept na konec prózy a ohlásí to */
const insertDraft = async () => {
  const { state } = await view()
  const before = await proseOf()
  await setProse([...before, state.draft!.text])
  return ok('accept', { runId: state.draft!.runId, firstBlockId: `b${before.length}` })
}
const play = async (payload: object, action = 'turn') => {
  await choose(payload)
  await ok(action)
  return insertDraft()
}
const roll = (value: number) => { gamebookService()!.roll = () => value }

beforeAll(async () => {
  database = await openDatabase(DATABASE_URL)
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'solo-rpg-gamebook-'))
  storage = new PostgresProvider(database.db, new FsAssetStore(path.join(tmp, 'assets')))
  generation = new GenerationRepository(database.db, name => storage.getGameRow(name))
  host = new ModuleHost([gamebook], { storage, repo: new ModuleRepository(database.db, name => storage.getGameRow(name)), generation, config, log })
  await host.setup()
  app = Fastify({ logger: false })
  app.setErrorHandler((error, _request, r) => sendError(r, error))
  await registerModuleRoutes(app, host)
  await app.ready()
})

beforeEach(async () => {
  G = `${PREFIX}${Date.now()} ${++counter}`
  await storage.createGame(G)
  await host.update(G, MODULE_ID, { enabled: true })
  scene = await storage.createScene(G, { title: 'Večeře', mode: 'prose' })
  roll(50)
})

afterEach(() => { vi.restoreAllMocks() })

afterAll(async () => {
  await app?.close()
  for (const g of await storage.listGames()) if (g.name.startsWith(PREFIX)) await storage.deleteGame(g.name)
  await database.close()
  await fs.rm(tmp, { recursive: true, force: true })
})

describe('začátek scény', () => {
  it('uloží zadání a 🔞, vygeneruje úvod a čeká na vložení do prózy', async () => {
    mockAi(reply('Číšník přináší víno.'))
    expect(await view()).toEqual({ state: { turns: [], pending: null, draft: null }, running: false, hasText: false, textOmitted: false })
    const { state } = await ok('start', { brief: 'Získat podpis.', adult: true })
    expect(state.turns).toEqual([])
    expect(state.draft).toMatchObject({ text: 'Číšník přináší víno.', decision: null, hasText: true, ending: null, choices: [{ text: 'Počkat.', difficulty: 'none' }, { text: 'Skočit.', difficulty: 'hard' }] })
    const saved = (await storage.getGame(G))!.scenes.find(s => s.id === scene.id)!
    expect(saved).toMatchObject({ title: 'Večeře', aiPrompt: 'Získat podpis.', adult: true })
    const run = await runOf(state.draft!.runId)
    expect(run).toMatchObject({ status: 'ok', generatorId: 'turn' })
    expect(run.trace!.ai!.usage).toBe('turn-adult')
    expect(await sent(run.id)).toContain('## Zadání scény\nZískat podpis.')
  })

  it('běžná scéna používá AI `turn`', async () => {
    mockAi(reply('Úvod.'))
    const { state } = await ok('start', { brief: '', adult: false })
    expect((await runOf(state.draft!.runId)).trace!.ai!.usage).toBe('turn')
  })

  it('jen v prázdné scéně typu próza', async () => {
    mockAi(reply('Úvod.'))
    const played = await storage.createScene(G, { title: 'Hraná', mode: 'play' })
    expect((await post('start', { adult: false }, played)).statusCode).toBe(400)
    await setProse(['Něco už tu je.'])
    expect((await post('start', { adult: false })).statusCode).toBe(400)
    expect(await runs()).toEqual([])
  })

  it('po chybě AI zůstane zadání uložené a jde začít znovu', async () => {
    mockAi(null, reply('Úvod.'))
    expect((await post('start', { brief: 'Zadání.', adult: false })).statusCode).toBeGreaterThanOrEqual(400)
    expect((await storage.getGame(G))!.scenes[0].aiPrompt).toBe('Zadání.')
    expect((await ok('start', { brief: 'Zadání.', adult: false })).state.draft!.text).toBe('Úvod.')
  })
})

describe('tah', () => {
  beforeEach(async () => {
    mockAi(reply('Úvod scény.'))
    await ok('start', { brief: 'Zadání.', adult: false })
    await insertDraft()
    vi.restoreAllMocks()
  })
  const choice = async (index: number) => ({ choiceId: (await view()).state.turns.at(-1)!.choices[index].id })

  it('celý tah: hod, pokračování jedním voláním AI, vložení', async () => {
    const ai = mockAi(reply('Spadl jsi do vody.', '- [snadná] Plavat.'))
    roll(41)
    const { decision, view: chosen } = await choose(await choice(1))
    expect(decision).toMatchObject({ text: 'Skočit.', difficulty: 'hard', chance: 40, roll: 41, success: false })
    expect(chosen.state.pending).toEqual(decision)
    expect(ai).not.toHaveBeenCalled()

    const { state } = await ok('turn')
    expect(ai).toHaveBeenCalledOnce()
    const messages = await sent(state.draft!.runId)
    expect(messages).toContain('Hráč zvolil: Skočit.\nVýsledek: NEÚSPĚCH')
    expect(messages).not.toMatch(/\b4[01]\b|%/)

    const done = await insertDraft()
    expect(done.state).toMatchObject({ pending: null, draft: null })
    expect(done.state.turns).toHaveLength(2)
    expect(done.state.turns[1]).toMatchObject({ decision, firstBlockId: 'b1', choices: [{ text: 'Plavat.', difficulty: 'easy' }] })
  })

  it('hrana šance: hod roven šanci je úspěch; bez rizika se nehází', async () => {
    roll(40)
    expect((await choose(await choice(1))).decision.success).toBe(true)
    await del('pending')
    expect((await choose(await choice(0))).decision).toMatchObject({ chance: null, roll: null, success: null })
  })

  it('po chybě AI platí stejná volba i stejný hod', async () => {
    mockAi(null, reply('Doskočil jsi.'))
    roll(12)
    const { decision } = await choose(await choice(1))
    roll(99)
    expect((await post('turn')).statusCode).toBeGreaterThanOrEqual(400)
    expect((await view()).state.pending).toEqual(decision)
    const { state } = await ok('turn')
    expect(state.draft!.decision).toEqual(decision)
    expect(await sent(state.draft!.runId)).toContain('Výsledek: ÚSPĚCH')
  })

  it('zpět k variantám zruší volbu; druhá volba, dokud první platí, neprojde', async () => {
    await choose(await choice(1))
    expect((await post('choose', await choice(1))).statusCode).toBe(409)
    expect((await del('pending')).state.pending).toBeNull()
    await choose(await choice(0))
  })

  it('vlastní varianta s obtížností; neplatná varianta, prázdný text a podstrčený hod neprojdou', async () => {
    mockAi(reply('Povedlo se.'))
    expect((await post('choose', { choiceId: 'chc_neni' })).statusCode).toBe(400)
    expect((await post('choose', { text: '  ', difficulty: 'easy' })).statusCode).toBe(400)
    expect((await post('choose', { text: 'Utéct.', difficulty: 'easy', roll: 1 })).statusCode).toBe(400)
    const { decision } = await choose({ text: ' Utéct oknem. ', difficulty: 'easy' })
    expect(decision).toMatchObject({ choiceId: null, text: 'Utéct oknem.', chance: 80, roll: 50, success: true })
    expect(await sent((await ok('turn')).state.draft!.runId)).toContain('Hráč zvolil: Utéct oknem.')
  })

  it('změna šancí platí pro další volby, už hozená se nemění', async () => {
    const { decision } = await choose(await choice(1))
    await host.update(G, MODULE_ID, { settings: { chances: { easy: 80, medium: 60, hard: 70, extreme: 15 } } })
    expect((await view()).state.pending).toEqual(decision)
    await del('pending')
    expect((await choose(await choice(1))).decision).toMatchObject({ chance: 70, success: true })
  })

  it('AI dostane uložený text scény včetně ručních úprav', async () => {
    mockAi(reply('Dál.'))
    await setProse(['Úvod scény, který hráč přepsal.'])
    await choose(await choice(0))
    const messages = await sent((await ok('turn')).state.draft!.runId)
    expect(messages).toContain('Úvod scény, který hráč přepsal.')
  })

  it('dlouhá scéna: začátek se vynechá, pošlou se dřívější volby a pohled to ohlásí', async () => {
    mockAi(reply('Dál.'))
    await host.update(G, MODULE_ID, { settings: { sceneTextTokens: 2000 } })
    await play({ text: 'Rozbít okno.', difficulty: 'none' })
    await setProse(['ZAČÁTEK', 'x'.repeat(5000), 'y'.repeat(5000)])
    expect((await view()).textOmitted).toBe(true)
    await choose({ text: 'Utéct.', difficulty: 'none' })
    const messages = await sent((await ok('turn')).state.draft!.runId)
    expect(messages).not.toContain('ZAČÁTEK')
    expect(messages).toContain('## Dřívější volby hráče\n- Rozbít okno.')
  })

  it('`accept` dvakrát nic nezdvojí; cizí běh neprojde', async () => {
    mockAi(reply('Dál.'))
    await choose(await choice(0))
    const { runId } = (await ok('turn')).state.draft!
    expect((await post('accept', { runId: 'gen_neni', firstBlockId: 'b1' })).statusCode).toBe(400)
    const first = await ok('accept', { runId, firstBlockId: 'b1' })
    expect((await ok('accept', { runId, firstBlockId: 'b9' })).state).toEqual(first.state)
    expect(first.state.turns).toHaveLength(2)
  })

  it('nevložený text: nejde volit ani generovat; po zahození platí stejná volba', async () => {
    mockAi(reply('Dál.'))
    const { decision } = await choose(await choice(1))
    await ok('turn')
    expect((await post('turn')).statusCode).toBe(409)
    expect((await post('choose', await choice(0))).statusCode).toBe(409)
    expect((await del('draft')).state).toMatchObject({ draft: null, pending: decision })
    await ok('turn')
  })

  it('bez volby se nepokračuje', async () => {
    expect((await post('turn')).statusCode).toBe(400)
  })

  it('odpověď bez variant: text se použije a jde pokračovat vlastní volbou', async () => {
    mockAi('Dveře se zabouchly.', reply('Dál.'))
    const after = await play(await choice(0))
    expect(after.state.turns.at(-1)).toMatchObject({ choices: [], ending: null })
    expect((await play({ text: 'Zaklepat.', difficulty: 'none' })).state.turns).toHaveLength(3)
  })

  it('ve scéně běží nejvýš jedna AI naráz; pohled běh hlásí', async () => {
    let release = () => {}
    const started = new Promise<void>(resolveStarted => {
      vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
        resolveStarted()
        return new Promise(resolve => { release = () => resolve(aiResponse(reply('Dál.'))) })
      })
    })
    await choose(await choice(0))
    const first = post('turn')
    void first.then(() => {})
    await started
    expect((await view()).running).toBe(true)
    expect((await post('turn')).statusCode).toBe(409)
    release()
    expect((await first).statusCode).toBe(200)
    expect((await view()).running).toBe(false)
  })
})

describe('akce nad posledním tahem', () => {
  beforeEach(async () => {
    mockAi(reply('Úvod scény.', '- [těžká] Skočit.', '- [bez rizika] Čekat.'))
    await ok('start', { brief: 'Zadání.', adult: false })
    await insertDraft()
    vi.restoreAllMocks()
  })

  it('krok zpět třikrát po sobě vrátí varianty o tři tahy', async () => {
    mockAi(reply('Druhý.', '- [snadná] B.'), reply('Třetí.', '- [snadná] C.'), reply('Čtvrtý.', '- [snadná] D.'))
    const states = [(await view()).state]
    for (const text of ['První volba.', 'Druhá volba.', 'Třetí volba.']) states.push((await play({ text, difficulty: 'medium' })).state)
    expect(states[3].turns).toHaveLength(4)
    for (const expected of [states[2], states[1], states[0]]) expect((await ok('revert')).state).toEqual(expected)
    expect((await ok('revert')).state).toEqual({ turns: [], pending: null, draft: null })
    expect((await post('revert')).statusCode).toBe(400)
  })

  it('napsat znovu: stejná volba i hod, pokyn platí jen pro tento běh', async () => {
    mockAi(reply('Spadl jsi.'), reply('Spadl jsi jinak.'))
    roll(90)
    const after = await play({ choiceId: (await view()).state.turns[0].choices[0].id })
    const { decision } = after.state.turns[1]
    roll(1)
    expect((await ok('revert', { keepDecision: true })).state).toMatchObject({ pending: decision, turns: [{ decision: null }] })
    await setProse(['Úvod scény.'])
    const { state } = await ok('turn', { instruction: 'Víc dialogů.' })
    expect(state.draft).toMatchObject({ text: 'Spadl jsi jinak.', decision })
    const messages = await sent(state.draft!.runId)
    expect(messages).toContain('Víc dialogů.')
    expect(messages).toContain('Výsledek: NEÚSPĚCH')
    expect(messages).not.toContain('Spadl jsi.')
  })

  it('napsat znovu první tah: nový úvod scény', async () => {
    mockAi(reply('Jiný úvod.'))
    await ok('revert', { keepDecision: true })
    await setProse([''])
    const { state } = await ok('turn', { instruction: 'Kratší.' })
    expect(state.draft).toMatchObject({ text: 'Jiný úvod.', decision: null })
    expect(await sent(state.draft!.runId)).toContain('Scéna začíná.')
  })

  it('jiné varianty: nahradí je u posledního tahu, text ani volba se nemění', async () => {
    mockAi('=== VARIANTY ===\n- [střední] Utéct.\nKONEC: host odešel')
    const before = (await view()).state.turns[0]
    const { state } = await ok('choices')
    expect(state.turns).toHaveLength(1)
    expect(state.turns[0]).toMatchObject({ id: before.id, hasText: true, firstBlockId: before.firstBlockId, choices: [{ text: 'Utéct.', difficulty: 'medium' }], ending: 'host odešel' })
    expect(await proseOf()).toEqual(['Úvod scény.'])
    const run = await runOf(state.turns[0].runId)
    expect(run.generatorId).toBe('choices')
    expect(await sent(run.id)).toContain('- [těžká] Skočit.')
  })

  it('selhání jiných variant nechá původní', async () => {
    mockAi('Nevím.\n\n=== VARIANTY ===\n')
    const before = await view()
    expect((await post('choices')).statusCode).toBe(502)
    expect(await view()).toEqual(before)
  })
})

describe('varianty k textu hráče', () => {
  it('založí tah bez textu; krok zpět ho jen odebere, napsat znovu nejde', async () => {
    mockAi('=== VARIANTY ===\n- [snadná] Jít dál.')
    expect((await post('choices')).statusCode).toBe(400)
    await setProse(['Napsal hráč.'])
    const { state } = await ok('choices')
    expect(state.turns).toEqual([expect.objectContaining({ hasText: false, firstBlockId: null, decision: null, choices: [expect.objectContaining({ text: 'Jít dál.' })] })])
    expect((await post('revert', { keepDecision: true })).statusCode).toBe(400)
    expect((await ok('revert')).state.turns).toEqual([])
    expect(await proseOf()).toEqual(['Napsal hráč.'])
  })
})

it('vypnutí a zapnutí modulu varianty zachová', async () => {
  mockAi(reply('Úvod.'))
  await ok('start', { brief: '', adult: false })
  const before = await insertDraft()
  await host.update(G, MODULE_ID, { enabled: false })
  expect((await app.inject({ method: 'GET', url: url() })).statusCode).toBeGreaterThanOrEqual(400)
  await host.update(G, MODULE_ID, { enabled: true })
  expect(await view()).toEqual(before)
})

describe('návaznost scén', () => {
  const EXPLICIT = 'EXPLICITNÍ podrobnosti jejich noci.'
  let next: SceneMeta
  /** Stub AI rozlišující neutrální shrnutí od tahu */
  const mockBoth = (neutral: string | null, delay = 0) =>
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const isNeutral = String((init as RequestInit).body).includes('neutrální shrnutí pro autora')
      if (isNeutral && delay) await new Promise(resolve => setTimeout(resolve, delay))
      if (isNeutral && neutral === null) return new Response('{}', { status: 400 })
      return aiResponse(isNeutral ? neutral! : reply('Ráno.'))
    })
  const neutralCalls = (spy: ReturnType<typeof mockBoth>) => spy.mock.calls.filter(c => String((c[1] as RequestInit).body).includes('neutrální shrnutí pro autora')).length
  const summarize = async (summary: string) => {
    await storage.updateScene(G, scene.id, { title: scene.title, adult: true, summary })
    await host.sceneSaved(G, scene.id, '', summary)
  }
  const neutralOf = async () => (await app.inject({ method: 'GET', url: url('neutral') })).json()

  beforeEach(async () => { next = await storage.createScene(G, { title: 'Ráno', mode: 'prose' }) })

  it('zapnutí modulu vybere jeho sestavovač; další scéna dostane shrnutí předchozí', async () => {
    expect((await storage.getGameAi(G)).contextBuilder).toBe(MODULE_ID)
    mockBoth('nepoužije se')
    await storage.updateScene(G, scene.id, { title: scene.title, summary: 'Smlouva je podepsaná.' })
    const { state } = await ok('start', { brief: '', adult: false }, next)
    expect(await sent(state.draft!.runId)).toContain('### Předchozí scéna: Večeře\nSmlouva je podepsaná.')
  })

  it('po shrnutí scény 🔞 vznikne neutrální; běžná scéna dostane jen to, 🔞 scéna plné', async () => {
    const spy = mockBoth('Sblížili se.')
    await summarize(EXPLICIT)
    expect(await neutralOf()).toEqual({ text: 'Sblížili se.', current: true })
    const plain = await sent((await ok('start', { brief: '', adult: false }, next)).state.draft!.runId)
    expect(plain).toContain('Sblížili se.')
    expect(plain).not.toContain(EXPLICIT)
    expect(neutralCalls(spy)).toBe(1)
    const after = await storage.createScene(G, { title: 'Další noc', mode: 'prose' })
    expect(await sent((await ok('start', { brief: '', adult: true }, after)).state.draft!.runId)).toContain(EXPLICIT)
  })

  it('chybějící neutrální shrnutí se dožene před tahem; souběžné žádosti = jedno volání', async () => {
    const spy = mockBoth('Sblížili se.', 100)
    await storage.updateScene(G, scene.id, { title: scene.title, adult: true, summary: EXPLICIT })
    const [, started] = await Promise.all([host.sceneSaved(G, scene.id, '', EXPLICIT), ok('start', { brief: '', adult: false }, next)])
    expect(await sent(started.state.draft!.runId)).toContain('Sblížili se.')
    expect(neutralCalls(spy)).toBe(1)
  })

  it('selhání neutrálního shrnutí tah nezastaví a explicitní text se neprozradí', async () => {
    mockBoth(null)
    await summarize(EXPLICIT)
    const { state } = await ok('start', { brief: '', adult: false }, next)
    const run = await runOf(state.draft!.runId)
    expect(await sent(run.id)).not.toContain(EXPLICIT)
    expect(run.trace!.context.warnings.join()).toContain('Scéna 🔞 bez aktuálního neutrálního shrnutí')
  })

  it('úprava hráče platí a běžící AI ji nepřepíše; smazání = vytvoří se znovu', async () => {
    mockBoth('Od AI.', 150)
    await storage.updateScene(G, scene.id, { title: scene.title, adult: true, summary: EXPLICIT })
    const hook = host.sceneSaved(G, scene.id, '', EXPLICIT)
    const put = (text: string) => app.inject({ method: 'PUT', url: url('neutral'), payload: { text } })
    expect((await put(' Vlastní znění. ')).json()).toEqual({ text: 'Vlastní znění.', current: true })
    await hook
    expect(await neutralOf()).toEqual({ text: 'Vlastní znění.', current: true })
    await storage.updateScene(G, scene.id, { title: scene.title, summary: 'Nové shrnutí.' })
    expect(await neutralOf()).toEqual({ text: 'Vlastní znění.', current: false })
    expect((await put('')).json()).toEqual({ text: '', current: false })
  })

  it('s jiným sestavovačem se za neutrální shrnutí neplatí', async () => {
    const spy = mockBoth('Sblížili se.')
    await storage.saveGameAi(G, { ...(await storage.getGameAi(G)), contextBuilder: null })
    await summarize(EXPLICIT)
    await ok('start', { brief: '', adult: false }, next)
    expect(neutralCalls(spy)).toBe(0)
  })
})
