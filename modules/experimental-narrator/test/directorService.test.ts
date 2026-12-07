import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { FastifyBaseLogger } from 'fastify'
import Fastify from 'fastify'
import type { ModuleServerContext } from '@solo-rpg/module-sdk/server'
// Výjimka §3.4 pravidlo 6: testy modulu smějí sáhnout do jádra, aby ho spustily nad skutečným Postgresem
import type { Config } from '../../../solo-rpg-be/src/config.js'
import { loadConfig } from '../../../solo-rpg-be/src/config.js'
import { ModuleHost } from '../../../solo-rpg-be/src/moduleHost/host.js'
import type { NarratorPipeline } from '../../../solo-rpg-be/src/narrative/narratorPipeline.js'
import { SuggestionService } from '../../../solo-rpg-be/src/narrative/suggestions.js'
import { FsAssetStore } from '../../../solo-rpg-be/src/storage/AssetStore.js'
import { openDatabase, type Database } from '../../../solo-rpg-be/src/storage/db.js'
import { ModuleRepository } from '../../../solo-rpg-be/src/storage/ModuleRepository.js'
import { GenerationRepository } from '../../../solo-rpg-be/src/storage/GenerationRepository.js'
import { PostgresProvider } from '../../../solo-rpg-be/src/storage/PostgresProvider.js'
import type { StorageProvider } from '../../../solo-rpg-be/src/vault/StorageProvider.js'
import { NotFoundError, ValidationError } from '../../../solo-rpg-be/src/vault/StorageProvider.js'
import { DEFAULT_SCENE_DATA, MODULE_ID, type NarrativeBrief, type NarratorSettings } from '../shared/index.js'
import { BEAT_ACCEPTED_EVENT, BRIEF_CREATED_EVENT, DirectorService, EVENT_ABANDONED_EVENT, EVENT_RESOLVED_EVENT, EVENT_STARTED_EVENT } from '../server/director/directorService.js'
import narratorModule from '../server/index.js'
import { registerRoutes } from '../server/routes.js'

// AI se nevolá – mock projde hooky vypravěče (jako skutečný draftSceneReply), vrátí jeden řádek a zapamatuje si,
// jaký brief se dostal do promptu (ověření, že režie jde do promptu)
const seenBriefs: (string | null)[] = []
vi.mock('../../../solo-rpg-be/src/ai/sceneAi.js', () => ({
  draftSceneReply: vi.fn(async (storage: StorageProvider, _c: unknown, game: string, sceneId: string, options: { narrator?: NarratorPipeline }) => {
    const detail = (await storage.getGame(game))!
    const scene = detail.scenes.find(s => s.id === sceneId)!
    const additions = await options.narrator!.beforeGenerate({ game, detail, scene, entries: [], userPrompt: '', rejectedReasons: [], budget: { contextTokens: 1000, transcriptTokens: 1000 } })
    const tag = additions.tags[MODULE_ID] as { briefId: string } | undefined
    seenBriefs.push(tag?.briefId ?? null)
    return {
      entries: [{ id: `ai-${Date.now()}`, characterName: null, narratorName: 'Vypravěč', text: 'Text.', timestamp: Date.now() }],
      raw: 'RAW',
      included: additions.included,
      tags: additions.tags,
    }
  }),
}))

const briefIdOf = (s: { moduleTags: Record<string, unknown> }) => (s.moduleTags[MODULE_ID] as { briefId?: string } | undefined)?.briefId ?? null

const log = { warn() {}, info() {}, error() {}, debug() {}, trace() {}, fatal() {}, child: () => log } as unknown as FastifyBaseLogger
const CONFIG = {
  dataDir: path.join(os.tmpdir(), 'solo-rpg-narrator-test'),
  ai: { contextTokens: 1000, transcriptTokens: 1000, providers: {}, maxTokens: 100, temperature: 0.5 },
} as unknown as Config

const DATABASE_URL = loadConfig().databaseUrl
const G = `Test dir ${Date.now()}`

let database: Database
let tmp: string
let storage: PostgresProvider
let host: ModuleHost
let ctx: ModuleServerContext
let director: DirectorService
let suggestions: SuggestionService
let sceneId: string

const activate = (id: string, active = true) => director.saveSceneData(G, id, { ...DEFAULT_SCENE_DATA, active })

beforeAll(async () => {
  database = await openDatabase(DATABASE_URL)
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'solo-rpg-dir-'))
  storage = new PostgresProvider(database.db, new FsAssetStore(path.join(tmp, 'assets')))
  host = new ModuleHost([narratorModule], {
    storage,
    repo: new ModuleRepository(database.db, name => storage.getGameRow(name)),
    generation: new GenerationRepository(database.db, name => storage.getGameRow(name)),
    config: CONFIG,
    log,
  })
  await host.setup()
  ctx = host.require(MODULE_ID).ctx
  await storage.createGame(G)
  await host.update(G, MODULE_ID, { enabled: true })
  await storage.createNarrator(G, { name: 'Vypravěč' })
  await storage.createCharacter(G, { firstName: 'Klára', lastName: 'Nováková', nickname: 'Klára' })
  await storage.createThread(G, { title: 'Zrada', type: 'threat', status: 'escalated', horizon: 'short-term', certainty: 'confirmed', characters: ['Klára Nováková'] })
  const scene = await storage.createScene(G, { title: 'Noc', ai: true, characters: ['Klára Nováková'] })
  sceneId = scene.id
  director = new DirectorService(ctx)
  await activate(sceneId)
  suggestions = new SuggestionService(storage, CONFIG, host.narratorPipeline())
})

afterAll(async () => {
  for (const g of await storage.listGames()) if (g.name.startsWith('Test dir ')) await storage.deleteGame(g.name)
  await database.close()
  await fs.rm(tmp, { recursive: true, force: true })
})

describe('DirectorService (modul experimental-narrator)', () => {
  it('puls z dat hry; brief vzniká per scéna a přepis seedu je deterministický', async () => {
    const state = await director.get(G, sceneId)
    expect(state.brief).toBeNull()
    expect(state.pulse.tension).toBe(2)
    expect(state.pulse.escalatedThreads).toBe(1)

    const a = await director.create(G, sceneId, 99)
    const b = await director.create(G, sceneId, 99)
    expect(a.id).not.toBe(b.id)
    expect({ ...a, id: '', createdAt: 0 }).toEqual({ ...b, id: '', createdAt: 0 })
    expect(a.focus.thread).toBe('Zrada')
    expect((await director.get(G, sceneId)).brief?.id).toBe(b.id)
    await expect(director.create(G, 'scn_neni', 1)).rejects.toBeInstanceOf(NotFoundError)
  })

  it('scéna bez zapnutého modulu: režie se nevytvoří a rozpracovaný brief se při psaní ignoruje', async () => {
    const plain = await storage.createScene(G, { title: 'Klidná scéna', ai: true, characters: ['Klára Nováková'] })
    await expect(director.create(G, plain.id, 1)).rejects.toBeInstanceOf(ValidationError)
    expect(await director.pending(G, plain.id)).toBeNull()

    // Brief vznikl se zapnutým modulem; po vypnutí ve scéně ho AI nedostane (zůstává uložený pro případný návrat)
    await activate(plain.id)
    const brief = await director.create(G, plain.id, 1)
    await director.saveSceneData(G, plain.id, { ...(await director.sceneData(G, plain.id)), active: false })
    expect(await director.pending(G, plain.id)).toBeNull()
    expect((await director.get(G, plain.id)).brief?.id).toBe(brief.id)
    seenBriefs.length = 0
    const suggestion = await suggestions.generate(G, plain.id)
    expect(seenBriefs).toEqual([null])
    expect(briefIdOf(suggestion)).toBeNull()
    expect(suggestion.contextIncluded).toEqual([])
    await storage.deleteScene(G, plain.id)
    // data modulu u smazané scény zmizí s ní; hook zahození scény to snese
    expect(await ctx.data.get(G, 'scene', plain.id)).toBeNull()
    await expect(narratorModule.narrator!.onSceneForgotten!(G, plain.id)).resolves.toBeUndefined()
  })

  it('patch upraví brief; ruční korekce pulsu a systém pravidel z nastavení modulu se projeví', async () => {
    const patched = await director.patch(G, sceneId, { difficulty: 5, outcome: 'fail', notes: 'dopis' })
    expect(patched.difficulty).toBe(5)
    expect(patched.outcome).toBe('fail')
    expect(patched.difficultyLabel).toBeNull()

    const settings: NarratorSettings = { rulesSystem: 'dnd5e', pulseOverride: { tension: 8, phase: null } }
    await host.update(G, MODULE_ID, { settings })
    const relabeled = await director.patch(G, sceneId, { difficulty: 3 })
    expect(relabeled.difficultyLabel).toBe('DC 15 (střední)')
    const pulse = await director.pulse(G)
    expect(pulse.tension).toBe(8)
    expect(pulse.phase).toBe('peak')
    expect(pulse.overridden.tension).toBe(true)
  })

  it('výsledek hodu „po“ bez zadání zablokuje generování', async () => {
    const data = await director.sceneData(G, sceneId)
    const brief = data.director!.brief!
    // stav „po hodu bez výsledku“ vzniká uvnitř události – tady ho nastavíme přímo
    await director.saveSceneData(G, sceneId, { ...data, director: { ...data.director!, brief: { ...brief, rollPhase: 'after', outcome: null } } })
    await expect(suggestions.generate(G, sceneId)).rejects.toBeInstanceOf(ValidationError)
    await director.saveSceneData(G, sceneId, data)
  })

  it('návrh AI dostane brief; přijetí zapíše beat do událostí modulu, brief uvolní (hod zadaný rovnou = jednorázový beat)', async () => {
    const brief = (await director.pending(G, sceneId))!
    await director.patch(G, sceneId, { mode: 'event', eventType: 'obstacle', obstacleKind: 'check', beatKind: 'resolution', outcome: 'fail', difficulty: 2 })
    const s = await suggestions.generate(G, sceneId)
    expect(briefIdOf(s)).toBe(brief.id)
    expect(seenBriefs[seenBriefs.length - 1]).toBe(brief.id)
    expect(s.contextIncluded.some(i => i.startsWith('Nit: Zrada'))).toBe(true)

    await suggestions.accept(G, sceneId, s.id, s.entries)
    expect(await director.pending(G, sceneId)).toBeNull()
    // rozuzlení s již zadaným výsledkem je jednorázová událost – nic nezůstává aktivní
    expect((await director.get(G, sceneId)).event).toBeNull()

    const beats = await ctx.events.list(G, { kinds: [BEAT_ACCEPTED_EVENT] })
    expect(beats).toHaveLength(1)
    expect(beats[0].sceneId).toBe(sceneId)
    expect((beats[0].payload as { brief: NarrativeBrief }).brief.outcome).toBe('fail')
    // v úložišti jádra mají události prefix modulu
    expect(await storage.listEvents(G, { kinds: [`module.${MODULE_ID}.${BEAT_ACCEPTED_EVENT}`] })).toHaveLength(1)
    // neúspěch → dluh následků v dalším pulsu
    expect((await director.pulse(G)).consequenceDebt).toBe(1)
    const created = await ctx.events.list(G, { kinds: [BRIEF_CREATED_EVENT], sceneId })
    expect(created.length).toBeGreaterThanOrEqual(2)
    expect(created[0].createdAt).toBeGreaterThanOrEqual(created[1].createdAt)
  })

  it('bez briefu jde návrh bez režie; clear přeskočí režii', async () => {
    const s = await suggestions.generate(G, sceneId)
    expect(briefIdOf(s)).toBeNull()
    expect(seenBriefs[seenBriefs.length - 1]).toBeNull()
    await director.create(G, sceneId)
    await director.clear(G, sceneId)
    expect(await director.pending(G, sceneId)).toBeNull()
    await expect(director.patch(G, sceneId, { notes: 'x' })).rejects.toBeInstanceOf(NotFoundError)
  })

  it('událost přes několik beatů: před hodem → po hodu → uzavření; stav přežije novou instanci služby', async () => {
    await director.create(G, sceneId, 7)
    const first = await director.patch(G, sceneId, { mode: 'event', eventType: 'obstacle', obstacleKind: 'encounter', beatKind: 'escalation', twist: false })
    expect(first.rollPhase).toBe('before')
    expect(first.difficulty).toBeNull()
    let s = await suggestions.generate(G, sceneId)
    await suggestions.accept(G, sceneId, s.id, s.entries)

    // nová instance služby čte stav z DB
    const fresh = new DirectorService(ctx)
    const state = await fresh.get(G, sceneId)
    expect(state.event?.status).toBe('active')
    expect(state.event?.obstacleKind).toBe('encounter')
    expect(state.event?.beats).toHaveLength(1)
    expect(state.event?.beats[0].rollPhase).toBe('before')
    expect(state.event?.id.startsWith('evt_')).toBe(true)
    expect(await ctx.events.list(G, { kinds: [EVENT_STARTED_EVENT], sceneId })).toHaveLength(1)

    // další brief je beat uvnitř události – po boji, výsledek zadá hráč
    const second = await fresh.create(G, sceneId, 11)
    expect(second.eventId).toBe(state.event!.id)
    expect(second.mode).toBe('event')
    expect(second.obstacleKind).toBe('encounter')
    expect(second.rollPhase).toBe('after')
    expect(second.outcome).toBeNull()
    const withOutcome = await fresh.patch(G, sceneId, { outcome: 'partial', beatKind: 'consequence' })
    expect(withOutcome.rollPhase).toBe('after')
    s = await suggestions.generate(G, sceneId)
    await suggestions.accept(G, sceneId, s.id, s.entries)
    expect((await fresh.get(G, sceneId)).event?.beats).toHaveLength(2)

    // uzavřít událost: brief rozuzlení s celkovým výsledkem
    await expect(fresh.create(G, 'scn_neni', 1, { outcome: 'success' })).rejects.toBeInstanceOf(NotFoundError)
    const closing = await fresh.create(G, sceneId, 13, { outcome: 'success' })
    expect(closing.beatKind).toBe('resolution')
    expect(closing.outcome).toBe('success')
    expect(closing.rollPhase).toBe('none')
    s = await suggestions.generate(G, sceneId)
    await suggestions.accept(G, sceneId, s.id, s.entries)
    const after = await fresh.get(G, sceneId)
    expect(after.event).toBeNull()
    expect(after.brief).toBeNull()
    expect(await ctx.events.list(G, { kinds: [EVENT_RESOLVED_EVENT], sceneId })).toHaveLength(1)

    // zahození události bez rozuzlení
    await fresh.create(G, sceneId, 21)
    await fresh.patch(G, sceneId, { mode: 'event', eventType: 'opportunity', beatKind: 'escalation', difficulty: null, twist: false })
    s = await suggestions.generate(G, sceneId)
    await suggestions.accept(G, sceneId, s.id, s.entries)
    expect((await fresh.get(G, sceneId)).event?.eventType).toBe('opportunity')
    const abandoned = await fresh.abandonEvent(G, sceneId)
    expect(abandoned.event).toBeNull()
    expect(await ctx.events.list(G, { kinds: [EVENT_ABANDONED_EVENT], sceneId })).toHaveLength(1)
  })

  it('vypnutý modul v kampani se generování neúčastní', async () => {
    await director.create(G, sceneId, 5)
    await host.update(G, MODULE_ID, { enabled: false })
    const s = await suggestions.generate(G, sceneId)
    expect(briefIdOf(s)).toBeNull()
    expect(s.contextIncluded).toEqual([])
    await host.update(G, MODULE_ID, { enabled: true })
  })

  it('PUT nastavení scény: nová scéna s `inherit` převezme zapnutí od sousední scény', async () => {
    const app = Fastify()
    await app.register(async instance => registerRoutes(instance, ctx, director), { prefix: '/g/:game' })
    const put = async (id: string, body: unknown) => {
      const res = await app.inject({ method: 'PUT', url: `/g/${encodeURIComponent(G)}/scenes/${id}`, payload: body as object })
      expect(res.statusCode).toBe(200)
      return res.json() as { active: boolean; contextSceneIds: string[] }
    }
    try {
      const second = await storage.createScene(G, { title: 'Ráno' })
      expect(await put(second.id, { inherit: true, contextSceneIds: [sceneId] })).toEqual({ active: true, contextSceneIds: [sceneId] })

      await put(second.id, { active: false })
      const third = await storage.createScene(G, { title: 'Poledne' })
      expect((await put(third.id, { inherit: true })).active).toBe(false)

      // explicitní `active` má přednost před zděděním
      expect((await put(third.id, { inherit: true, active: true })).active).toBe(true)
    } finally {
      await app.close()
    }
  })
})
