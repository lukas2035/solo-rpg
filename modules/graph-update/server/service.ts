import fs from 'node:fs/promises'
import { AiError, ConflictError, NotFoundError, ValidationError, formatTranscript, storyEntries, type ModuleServerContext } from '@solo-rpg/module-sdk/server'
import { campaignNarratorName, proseDocToMarkdown, type GameDetail, type GraphOrigin, type SceneMeta } from '@solo-rpg/shared'
import {
  CLOSE_GENERATOR_ID,
  GENERATOR_ID,
  type CloseOutput,
  type CloseResult,
  type AcceptProposal,
  type GraphUpdateSettings,
  type JobData,
  type Proposal,
  type ScenePendingProposals,
  type SceneUpdateData,
  type SceneUpdateState,
  type UpdateOutput,
  type UpdateResult,
  type UpdateStatus,
} from '../shared/index.js'
import { applyChanges } from './apply.js'
import { buildCloseMessages, parseCloseResponse } from './close.js'
import { MAX_TOKENS, buildUpdateMessages, fillPrompt, legacySceneSourceHash, parseUpdateResponse, sceneContentFromEntries, sceneSourceHash, sceneTextFromEntries, sceneTextFromProse, v2SceneSourceHash, type SceneText } from './messages.js'

async function readPrompt(file: string): Promise<string> {
  const url = new URL(`./prompts/${file}`, import.meta.url)
  try {
    return await fs.readFile(url, 'utf8')
  } catch {
    throw new AiError(500, `Soubor s promptem modulu Aktualizace grafu nenalezen: ${url.pathname}`)
  }
}

/** Text scény: celý (pro otisk) a oříznutý pro AI; null = scéna nemá text */
interface SceneSource {
  /** Obsah pro otisk (bez jmen mluvčích) */
  content: string
  /** Obsah otisku v2 (postavy jménem) a celý přepis – jen kvůli převodu starších otisků */
  contentV2: string
  full: string
  text: SceneText
}

/** Fronta kampaně – žije jen v paměti; po restartu se nezpracované scény poznají z dat */
interface Queue {
  running: string | null
  queued: string[]
  loop: Promise<void> | null
}

/** Chyba, po které nemá smysl pokračovat dalšími scénami (AI nenastavená, neplatný klíč, došel kredit) */
const pendingOf = (data: SceneUpdateData | null | undefined): Proposal[] => data?.proposals?.filter(p => p.status === 'pending') ?? []

/** Otisk ze zpracování sedí na současnou scénu: je aktuální, nebo je starší a sedí na současný obsah ve svém tvaru */
const hashMatches = (hash: string, source: SceneSource, summary: string) =>
  hash === sceneSourceHash(source.content, summary) || isOlderHashMatch(hash, source, summary)

const isOlderHashMatch = (hash: string, source: SceneSource, summary: string) =>
  hash.startsWith('v2:') ? hash === v2SceneSourceHash(source.contentV2, summary) : hash === legacySceneSourceHash(source.full, summary)

const stopsQueue = (error: unknown) => error instanceof AiError && (error.status === 503 || [401, 402, 403].includes(error.httpStatus ?? 0))

export class GraphUpdateService {
  private readonly queues = new Map<string, Queue>()

  constructor(private readonly ctx: ModuleServerContext) {}

  // ---------- fronta ----------

  /** Zařadí scény na konec fronty kampaně (scéna, která ve frontě už čeká, se nezařadí podruhé) */
  enqueue(game: string, sceneIds: readonly string[]): void {
    let queue = this.queues.get(game)
    if (!queue) {
      queue = { running: null, queued: [], loop: null }
      this.queues.set(game, queue)
    }
    for (const id of sceneIds) if (!queue.queued.includes(id)) queue.queued.push(id)
    if (!queue.loop && queue.queued.length) queue.loop = this.drain(game, queue)
  }

  /** Dokončení fronty kampaně (testy) */
  idle(game: string): Promise<void> {
    return this.queues.get(game)?.loop ?? Promise.resolve()
  }

  private async drain(game: string, queue: Queue): Promise<void> {
    while (queue.queued.length) {
      const sceneId = queue.queued.shift()!
      queue.running = sceneId
      try {
        await this.process(game, sceneId)
        await this.setJob(game, { lastError: null })
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        this.ctx.log.warn(`[graph-update] scéna ${sceneId}: ${message}`)
        const title = (await this.ctx.storage.getGame(game).catch(() => null))?.scenes.find(s => s.id === sceneId)?.title ?? sceneId
        await this.setJob(game, { lastError: { sceneId, sceneTitle: title, message, at: Date.now() } }).catch(() => undefined)
        if (stopsQueue(error)) queue.queued = []
      } finally {
        queue.running = null
      }
    }
    queue.loop = null
  }

  private async setJob(game: string, job: JobData): Promise<void> {
    const current = await this.ctx.data.get<JobData>(game, 'job')
    if (!current?.lastError && !job.lastError) return
    await this.ctx.data.set(game, 'job', job)
  }

  /** Hook po shrnutí scény */
  async onSummarized(game: string, sceneId: string): Promise<void> {
    const settings = await this.ctx.settings<GraphUpdateSettings>(game)
    if (settings.autoOnSummary) this.enqueue(game, [sceneId])
  }

  // ---------- jeden běh ----------

  private async sceneOf(game: string, sceneId: string): Promise<{ detail: GameDetail; scene: SceneMeta }> {
    const detail = await this.ctx.storage.getGame(game)
    if (!detail) throw new NotFoundError(`Hra „${game}“ neexistuje.`)
    const scene = detail.scenes.find(s => s.id === sceneId)
    if (!scene) throw new NotFoundError(`Scéna „${sceneId}“ neexistuje.`)
    return { detail, scene }
  }

  private async source(game: string, detail: GameDetail, scene: SceneMeta): Promise<SceneSource | null> {
    if (scene.mode === 'prose') {
      const doc = await this.ctx.storage.getSceneDocument(game, scene.id)
      const text = sceneTextFromProse(doc)
      if (!text || !doc) return null
      const markdown = proseDocToMarkdown(doc, () => null).trim()
      return { content: markdown, contentV2: markdown, full: markdown, text }
    }
    const entries = (await this.ctx.storage.getSceneEntries(game, scene.id)) ?? []
    const narrator = campaignNarratorName(detail.setup.narratorName)
    const text = sceneTextFromEntries(entries, detail.setup.characters, narrator)
    if (!text) return null
    return {
      content: sceneContentFromEntries(entries, detail.setup.characters),
      contentV2: sceneContentFromEntries(entries),
      full: formatTranscript(storyEntries(entries), detail.setup.characters, narrator),
      text,
    }
  }

  /** Zpracuje scénu: běh AI → změny v grafu → data scény. Prázdnou scénu přeskočí. */
  async process(game: string, sceneId: string): Promise<void> {
    if (!(await this.ctx.enabled(game))) return
    const { detail, scene } = await this.sceneOf(game, sceneId)
    if (scene.offStory) return
    const source = await this.source(game, detail, scene)
    if (!source) return
    const settings = await this.ctx.settings<GraphUpdateSettings>(game)
    const graph = await this.ctx.storage.getGraph(game)
    const secrets = await this.ctx.storage.getGraphSecrets(game, graph.entities.filter(e => e.hasSecret).map(e => e.id))
    const prompt = fillPrompt(await readPrompt('update.md'), { stateWords: settings.stateWords, storylineStateWords: settings.storylineStateWords })
    const sourceHash = sceneSourceHash(source.content, scene.summary)

    const { runId, output } = await this.ctx.generation.run<UpdateOutput>({
      game,
      sceneId: scene.id,
      generatorId: GENERATOR_ID,
      input: { storylineId: scene.storylineId },
      secret: true,
      buildMessages: material => buildUpdateMessages(material, { prompt, graph, secrets, sceneText: source.text, characters: detail.setup.characters }),
      parse: result => parseUpdateResponse(result.content),
      options: { context: false, memory: true, maxTokens: MAX_TOKENS },
    })

    // Během volání AI mohl hráč scénu změnit – zápis jde nad jejím současným stavem
    const { scene: current } = await this.sceneOf(game, sceneId)
    const origin: GraphOrigin = { by: 'ai', sceneId: scene.id, runId, moduleId: this.ctx.moduleId }
    const result = await applyChanges({ storage: this.ctx.storage, game, scene: current, origin, settings, changes: output.changes, newId: () => this.ctx.newId('prp') })
    const data: SceneUpdateData = {
      processedAt: Date.now(),
      storylineId: scene.storylineId,
      sourceHash,
      lastRunId: runId,
      dropped: [...output.dropped, ...result.dropped],
      proposals: result.proposals,
    }
    await this.ctx.data.set(game, 'scene', data, scene.id)
  }

  // ---------- stav ----------

  private stateOf(scene: SceneMeta, data: SceneUpdateData | null | undefined, source: SceneSource | null): SceneUpdateState {
    if (scene.offStory) return 'offStory'
    if (!source) return 'empty'
    if (!data) return 'never'
    if (data.storylineId !== scene.storylineId || !hashMatches(data.sourceHash, source, scene.summary)) return 'changed'
    return 'processed'
  }

  /** Starší otisk, který na scénu sedí, nahradí aktuálním – další přejmenování už scénu nezmění */
  private async upgradeHash(game: string, sceneId: string, data: SceneUpdateData | null | undefined, source: SceneSource | null, summary: string): Promise<void> {
    if (!data || !source) return
    const current = sceneSourceHash(source.content, summary)
    if (data.sourceHash === current || !isOlderHashMatch(data.sourceHash, source, summary)) return
    await this.ctx.data.set(game, 'scene', { ...data, sourceHash: current }, sceneId)
  }

  async status(game: string): Promise<UpdateStatus> {
    const detail = await this.ctx.storage.getGame(game)
    if (!detail) throw new NotFoundError(`Hra „${game}“ neexistuje.`)
    const all = await this.ctx.data.byEntity<SceneUpdateData>(game, 'scene')
    const unprocessed: SceneMeta[] = []
    const changed: string[] = []
    for (const scene of [...detail.scenes].sort((a, b) => a.order - b.order)) {
      if (scene.offStory) continue
      const source = await this.source(game, detail, scene)
      const state = this.stateOf(scene, all[scene.id], source)
      if (state === 'changed') changed.push(scene.id)
      if (state === 'never' || state === 'changed') unprocessed.push(scene)
      else if (state === 'processed') await this.upgradeHash(game, scene.id, all[scene.id], source, scene.summary)
    }
    const queue = this.queues.get(game)
    const job = await this.ctx.data.get<JobData>(game, 'job')
    return {
      running: queue?.running ?? null,
      queued: [...(queue?.queued ?? [])],
      unprocessed: unprocessed.map(s => s.id),
      unprocessedWithoutStoryline: unprocessed.filter(s => !s.storylineId).length,
      unprocessedChanged: changed,
      pendingProposals: detail.scenes.reduce((n, s) => n + pendingOf(all[s.id]).length, 0),
      lastError: job?.lastError ?? null,
    }
  }

  /** Tlačítko u scény: zařadit (prázdnou scénu odmítne) */
  async requestUpdate(game: string, sceneId: string): Promise<UpdateStatus> {
    const { detail, scene } = await this.sceneOf(game, sceneId)
    if (scene.offStory) throw new ValidationError('Scéna je mimo příběh – do grafu se nezapisuje.')
    if (!(await this.source(game, detail, scene))) throw new ValidationError('Scéna je prázdná – není co zapsat do grafu.')
    this.enqueue(game, [sceneId])
    return this.status(game)
  }

  /** Dohnání: všechny nezpracované scény v pořadí děje */
  async catchUp(game: string): Promise<UpdateStatus> {
    const before = await this.status(game)
    this.enqueue(game, before.unprocessed)
    return this.status(game)
  }

  async result(game: string, sceneId: string): Promise<UpdateResult> {
    const { detail, scene } = await this.sceneOf(game, sceneId)
    const data = await this.ctx.data.get<SceneUpdateData>(game, 'scene', sceneId)
    const state = this.stateOf(scene, data, await this.source(game, detail, scene))
    if (!data) return { state, processedAt: null, runId: null, applied: [], skipped: [], reverted: [], dropped: [], proposals: [] }
    const changes = await this.ctx.storage.listGraphChanges(game, { runId: data.lastRunId, limit: 500 })
    // Vrácení jde přes historii jádra bez runId – hledá se mezi posledními změnami kampaně
    const ids = new Set(changes.map(c => c.id))
    const recent = await this.ctx.storage.listGraphChanges(game, { limit: 500 })
    const reverted = [...new Set(recent.filter(c => c.revertOf !== undefined && ids.has(c.revertOf)).map(c => c.revertOf!))]
    return {
      state,
      processedAt: data.processedAt,
      runId: data.lastRunId,
      applied: changes.filter(c => !c.skipped),
      skipped: changes.filter(c => c.skipped),
      reverted,
      dropped: data.dropped,
      proposals: data.proposals,
    }
  }

  // ---------- uzavření linky ----------

  /**
   * Shrnout a uzavřít linku (architektura grafu §6.6): AI ze shrnutí scén linky napíše celkové shrnutí (nový stav
   * linky) a u dílčí linky nový stav nadřazené; pak se linka uzavře. Vše jedním během – „vrátit běh“ linku znovu
   * otevře. Běh je vázaný na poslední scénu linky; linka bez scén se jen uzavře.
   */
  async closeStoryline(game: string, storylineId: string): Promise<CloseResult> {
    const detail = await this.ctx.storage.getGame(game)
    if (!detail) throw new NotFoundError(`Hra „${game}“ neexistuje.`)
    const graph = await this.ctx.storage.getGraph(game)
    const storyline = graph.entities.find(e => e.id === storylineId && e.kind === 'storyline')
    if (!storyline) throw new NotFoundError('Dějová linka neexistuje.')
    if (storyline.status === 'closed') throw new ValidationError('Linka už je uzavřená.')
    const scenes = detail.scenes.filter(s => s.storylineId === storylineId && !s.offStory).sort((a, b) => a.order - b.order)
    const last = scenes[scenes.length - 1]
    if (!last) {
      const result = await this.ctx.storage.updateGraphEntity(game, storylineId, { status: 'closed' }, { by: 'player', moduleId: this.ctx.moduleId })
      return { runId: null, applied: result.applied, skipped: result.skipped }
    }

    const settings = await this.ctx.settings<GraphUpdateSettings>(game)
    const ids = [storyline.id, ...(storyline.parentId ? [storyline.parentId] : [])]
    const secrets = await this.ctx.storage.getGraphSecrets(game, graph.entities.filter(e => ids.includes(e.id) && e.hasSecret).map(e => e.id))
    const prompt = fillPrompt(await readPrompt('close.md'), { storylineStateWords: settings.storylineStateWords })
    const { runId, output } = await this.ctx.generation.run<CloseOutput>({
      game,
      sceneId: last.id,
      generatorId: CLOSE_GENERATOR_ID,
      input: { storylineId },
      secret: true,
      buildMessages: material => buildCloseMessages(material, { prompt, graph, secrets, storyline, scenes }),
      parse: result => parseCloseResponse(result.content),
      options: { context: false, memory: true, maxTokens: MAX_TOKENS },
    })

    const origin: GraphOrigin = { by: 'ai', sceneId: last.id, runId, moduleId: this.ctx.moduleId }
    await this.ctx.storage.updateGraphEntity(game, storylineId, { state: output.summary, ...(output.secret ? { secret: output.secret } : {}) }, origin)
    if (storyline.parentId && output.parentState) await this.ctx.storage.updateGraphEntity(game, storyline.parentId, { state: output.parentState }, origin)
    await this.ctx.storage.updateGraphEntity(game, storylineId, { status: 'closed' }, origin)
    const changes = await this.ctx.storage.listGraphChanges(game, { runId, limit: 500 })
    return { runId, applied: changes.filter(c => !c.skipped), skipped: changes.filter(c => c.skipped) }
  }

  // ---------- návrhy ----------

  /** Čekající návrhy všech scén v pořadí děje – pro souhrnný dialog potvrzení */
  async pendingProposals(game: string): Promise<ScenePendingProposals[]> {
    const detail = await this.ctx.storage.getGame(game)
    if (!detail) throw new NotFoundError(`Hra „${game}“ neexistuje.`)
    const all = await this.ctx.data.byEntity<SceneUpdateData>(game, 'scene')
    return [...detail.scenes]
      .sort((a, b) => a.order - b.order)
      .map(scene => ({ sceneId: scene.id, proposals: pendingOf(all[scene.id]) }))
      .filter(s => s.proposals.length > 0)
  }

  private async proposalOf(game: string, sceneId: string, proposalId: string): Promise<{ data: SceneUpdateData; proposal: Proposal }> {
    const data = await this.ctx.data.get<SceneUpdateData>(game, 'scene', sceneId)
    const proposal = data?.proposals.find(p => p.id === proposalId)
    if (!data || !proposal) throw new NotFoundError('Návrh neexistuje – scéna se mezitím zpracovala znovu?')
    if (proposal.status !== 'pending') throw new ValidationError('O návrhu už je rozhodnuto.')
    return { data, proposal }
  }

  async acceptProposal(game: string, sceneId: string, proposalId: string, edit: AcceptProposal): Promise<UpdateResult> {
    await this.sceneOf(game, sceneId)
    const { data, proposal } = await this.proposalOf(game, sceneId, proposalId)
    const origin: GraphOrigin = { by: 'ai', sceneId, runId: data.lastRunId, moduleId: this.ctx.moduleId }
    const accepted = (id: string | undefined) => (id ? data.proposals.find(p => p.id === id && p.status === 'accepted')?.entityId : undefined)
    const parentId = proposal.parentId ?? accepted(proposal.parentProposalId)
    let entityId: string
    try {
      const created = await this.ctx.storage.createGraphEntity(
        game,
        {
          kind: proposal.kind,
          name: edit.name ?? proposal.name,
          aliases: proposal.aliases,
          state: edit.state ?? proposal.state,
          ...(proposal.secret ? { secret: proposal.secret } : {}),
          ...(parentId && proposal.kind === 'location' ? { parentId } : {}),
        },
        origin,
      )
      entityId = created.entityId!
    } catch (error) {
      // Entita se stejným jménem už je v grafu (týž návrh z jiné scény přijatý dřív, nebo ji založil hráč):
      // použije se ta – vazby a místo scény se doplní, její stav zůstane
      if (!(error instanceof ConflictError && error.existingId)) throw error
      entityId = error.existingId
    }
    // Vazby návrhu a vazby dřív přijatých návrhů, které na tento odkazují
    for (const link of proposal.links) {
      const other = link.otherId ?? accepted(link.otherProposalId)
      if (other) await this.ctx.storage.setGraphLink(game, entityId, other, { note: link.note }, origin)
    }
    for (const p of data.proposals) {
      if (p.status !== 'accepted' || !p.entityId) continue
      for (const link of p.links) if (link.otherProposalId === proposal.id) await this.ctx.storage.setGraphLink(game, p.entityId, entityId, { note: link.note }, origin)
      if (p.parentProposalId === proposal.id && p.kind === 'location' && proposal.kind === 'location') await this.ctx.storage.updateGraphEntity(game, p.entityId, { parentId: entityId }, origin)
    }
    if (proposal.sceneLocation) await this.ctx.storage.setSceneLocation(game, sceneId, entityId, origin)
    const proposals = data.proposals.map(p => (p.id === proposal.id ? { ...p, status: 'accepted' as const, entityId } : p))
    await this.ctx.data.set(game, 'scene', { ...data, proposals }, sceneId)
    return this.result(game, sceneId)
  }

  async rejectProposal(game: string, sceneId: string, proposalId: string): Promise<UpdateResult> {
    const { data, proposal } = await this.proposalOf(game, sceneId, proposalId)
    const proposals = data.proposals.map(p => (p.id === proposal.id ? { ...p, status: 'rejected' as const } : p))
    await this.ctx.data.set(game, 'scene', { ...data, proposals }, sceneId)
    return this.result(game, sceneId)
  }
}
