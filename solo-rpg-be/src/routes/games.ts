import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import {
  AssetFromUrlRequestSchema,
  AssetKindSchema,
  CharacterInputSchema,
  CreateGameRequestSchema,
  GameSettingsSchema,
  NarratorInputSchema,
  RenameGameRequestSchema,
  SceneInputSchema,
  SceneImportRequestSchema,
  StoryEntrySchema,
  ThreadInputSchema,
  FactionInputSchema,
  QuestInputSchema,
  LocationInputSchema,
  LoreInputSchema,
  NoteInputSchema,
  GameSessionInputSchema,
  SessionDraftSchema,
  BackupGameRequestSchema,
  AiGenerateRequestSchema,
  AiSuggestionAcceptRequestSchema,
  AiSuggestionRejectRequestSchema,
  BriefPatchSchema,
  BriefRequestSchema,
  ProseDocSchema,
  ProseAiRequestSchema,
  SceneCorrectionRequestSchema,
  ImagePromptRequestSchema,
  GameAiConfigSchema,
  ProseSoundUpdateRequestSchema,
  SoundKindSchema,
  isValidGameName,
} from '@solo-rpg/shared'
import type { GameAiConfig, SceneProse, NoteDoc, SessionDraftResponse, ProseAiResponse, AiSuggestion, AiSuggestionAcceptResponse, AiSuggestionState, DirectorState, NarrativeBrief, RulesPromptResponse, SceneContextSuggestionResponse, SceneCorrectionResponse, ImagePromptResponse } from '@solo-rpg/shared'
import { ConflictError, NotFoundError, ValidationError } from '../vault/StorageProvider.js'
import type { VaultManager } from '../vault/VaultManager.js'
import { backupGameFolder } from '../vault/backup.js'
import type { ObsidianExporter } from '../storage/ObsidianExporter.js'
import { DialogBusyError } from '../system/dialogs.js'
import type { Config } from '../config.js'
import { AiError } from '../ai/types.js'
import { SuggestionService } from '../narrative/suggestions.js'
import { DirectorService } from '../director/directorService.js'
import { directorContributor } from '../director/narratorContributor.js'
import type { ModuleHost } from '../moduleHost/host.js'
import { registerModuleRoutes } from '../moduleHost/routes.js'
import { summarizeScene } from '../ai/sceneSummary.js'
import { generateImagePrompt } from '../ai/imagePrompt.js'
import { runProseAi } from '../ai/proseAi.js'
import { correctBlocks } from '../ai/correction.js'
import { correctRewrite } from '../ai/correctionRewrite.js'
import { suggestContextScenes } from '../ai/sceneContextScenes.js'
import { buildRulesSection } from '../ai/rulesPrompt.js'
import { importSceneTranscript } from '../vault/sceneImport.js'
import { AUDIO_FILE_PATTERN } from '../vault/fsUtils.js'

const MAX_IMAGE_BYTES = 25 * 1024 * 1024
/** Namluvený příběh může být dlouhý (hodina MP3 ve 128 kb/s ≈ 60 MB) */
const MAX_SOUND_BYTES = 300 * 1024 * 1024
const SSE_HEARTBEAT_MS = 25_000
const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

const GameParams = z.object({ game: z.string().min(1) })
const SceneParams = GameParams.extend({ scene: z.string().min(1) })
const CharacterParams = GameParams.extend({ character: z.string().min(1) })
const NarratorParams = GameParams.extend({ narrator: z.string().min(1) })
const ThreadParams = GameParams.extend({ thread: z.string().min(1) })
const FactionParams = GameParams.extend({ faction: z.string().min(1) })
const QuestParams = GameParams.extend({ quest: z.string().min(1) })
const LocationParams = GameParams.extend({ location: z.string().min(1) })
const LoreParams = GameParams.extend({ lore: z.string().min(1) })
const NoteParams = GameParams.extend({ note: z.string().min(1) })
const SessionParams = GameParams.extend({ session: z.string().min(1) })
const SuggestionParams = SceneParams.extend({ suggestion: z.string().min(1) })
const AssetParams = GameParams.extend({ asset: z.string().min(1) })

export function sendError(reply: FastifyReply, error: unknown): FastifyReply {
  if (error instanceof z.ZodError) return reply.code(400).send({ error: z.prettifyError(error) })
  if (error instanceof ValidationError) return reply.code(400).send({ error: error.message })
  if (error instanceof NotFoundError) return reply.code(404).send({ error: error.message })
  if (error instanceof ConflictError) return reply.code(409).send({ error: error.message })
  if (error instanceof DialogBusyError) return reply.code(409).send({ error: error.message })
  if (error instanceof AiError) {
    // Chyby providera / nastavení (5xx) zalogovat, aby byl důvod vidět i bez FE
    if (error.status >= 500) reply.log.warn({ status: error.status }, `[AI] ${error.message}`)
    return reply.code(error.status).send({ error: error.message })
  }
  // Chyby Fastify / @fastify/static s vlastním HTTP kódem (nevalidní JSON, 403 mimo kořen, …)
  const statusCode = (error as { statusCode?: unknown }).statusCode
  if (typeof statusCode === 'number' && statusCode >= 400 && statusCode < 500) {
    return reply.code(statusCode).send({ error: error instanceof Error ? error.message : String(error) })
  }
  reply.log.error(error)
  return reply.code(500).send({ error: error instanceof Error ? error.message : 'Neznámá chyba.' })
}

export async function registerGameRoutes(app: FastifyInstance, vault: VaultManager, config: Config, exporter: ObsidianExporter, modules: ModuleHost): Promise<void> {
  app.setErrorHandler((error, _request, reply) => sendError(reply, error))
  const director = new DirectorService(vault.storage)
  // Režie je do přestěhování do modulu (fáze 3) vnitřním přispěvatelem vypravěče přes stejné hooky jako moduly
  const suggestions = new SuggestionService(vault.storage, config, modules.narratorPipeline([directorContributor(director, vault.storage)]))

  // Vlastní zápisy BE do složky hry nemají vyvolat hlášení „změna ve vaultu“ – utišit watcher před i po zpracování
  const noteOwnChange = (request: { method: string; params: unknown }) => {
    if (!MUTATING_METHODS.has(request.method)) return
    const params = request.params as { game?: unknown } | undefined
    if (typeof params?.game === 'string') vault.watcher.noteOwnChange(params.game)
  }
  app.addHook('preHandler', async (request) => noteOwnChange(request))
  app.addHook('onResponse', async (request) => noteOwnChange(request))

  // ---------- změny ve vaultu (SSE) ----------

  app.get('/api/games/:game/events', async (request, reply) => {
    const { game } = GameParams.parse(request.params)
    if (!(await vault.storage.getGame(game))) return reply.code(404).send({ error: `Hra „${game}“ neexistuje.` })

    // Stream si obsluhujeme sami přes raw response
    reply.hijack()
    reply.raw.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'access-control-allow-origin': (request.headers.origin as string | undefined) ?? '*',
      'access-control-allow-credentials': 'true',
    })
    reply.raw.write('retry: 3000\n\n')

    const unsubscribe = vault.watcher.subscribe(game, paths => {
      reply.raw.write(`event: change\ndata: ${JSON.stringify({ paths })}\n\n`)
    })
    const heartbeat = setInterval(() => reply.raw.write(': ping\n\n'), SSE_HEARTBEAT_MS)

    request.raw.on('close', () => {
      clearInterval(heartbeat)
      unsubscribe?.()
    })
  })

  // ---------- hry ----------

  app.get('/api/games', async () => vault.storage.listGames())

  app.post('/api/games', async (request, reply) => {
    const { name } = CreateGameRequestSchema.parse(request.body)
    if (!isValidGameName(name)) throw new ValidationError('Název hry obsahuje nepovolené znaky (\\ / : * ? " < > | # ^ [ ]).')
    return reply.code(201).send(await vault.storage.createGame(name))
  })

  app.get('/api/games/:game', async (request, reply) => {
    const { game } = GameParams.parse(request.params)
    const detail = await vault.storage.getGame(game)
    if (!detail) return reply.code(404).send({ error: `Hra „${game}“ neexistuje.` })
    return detail
  })

  app.patch('/api/games/:game', async (request) => {
    const { game } = GameParams.parse(request.params)
    const { name } = RenameGameRequestSchema.parse(request.body)
    if (!isValidGameName(name)) throw new ValidationError('Název hry obsahuje nepovolené znaky (\\ / : * ? " < > | # ^ [ ]).')
    return vault.storage.renameGame(game, name)
  })

  app.delete('/api/games/:game', async (request, reply) => {
    const { game } = GameParams.parse(request.params)
    await vault.storage.deleteGame(game)
    return reply.code(204).send()
  })

  // Záloha: hra se vyexportuje do Obsidian vaultu (aktuální exportní složka) a její složka se zabalí do zipu
  app.post('/api/games/:game/backup', async (request, reply) => {
    const { game } = GameParams.parse(request.params)
    const { targetPath } = BackupGameRequestSchema.parse(request.body)
    if (!(await vault.storage.getGame(game))) return reply.code(404).send({ error: `Hra „${game}“ neexistuje.` })
    const gameDir = await exporter.exportGame(game, vault.path)
    return reply.code(201).send(await backupGameFolder(gameDir, game, targetPath))
  })

  // Export do Obsidian vaultu bez zipu
  app.post('/api/games/:game/export', async (request, reply) => {
    const { game } = GameParams.parse(request.params)
    if (!(await vault.storage.getGame(game))) return reply.code(404).send({ error: `Hra „${game}“ neexistuje.` })
    const path = await exporter.exportGame(game, vault.path)
    return reply.code(201).send({ path })
  })

  // ---------- setup (pozadí, aktuální vypravěč) ----------

  app.put('/api/games/:game/setup', async (request) => {
    const { game } = GameParams.parse(request.params)
    const settings = GameSettingsSchema.parse(request.body)
    return vault.storage.saveSetup(game, settings)
  })

  // ---------- postavy ----------

  app.post('/api/games/:game/characters', async (request, reply) => {
    const { game } = GameParams.parse(request.params)
    const input = CharacterInputSchema.parse(request.body)
    return reply.code(201).send(await vault.storage.createCharacter(game, input))
  })

  app.put('/api/games/:game/characters/:character', async (request) => {
    const { game, character } = CharacterParams.parse(request.params)
    const input = CharacterInputSchema.parse(request.body)
    return vault.storage.updateCharacter(game, character, input)
  })

  app.delete('/api/games/:game/characters/:character', async (request, reply) => {
    const { game, character } = CharacterParams.parse(request.params)
    await vault.storage.deleteCharacter(game, character)
    return reply.code(204).send()
  })

  // ---------- vypravěči ----------

  app.post('/api/games/:game/narrators', async (request, reply) => {
    const { game } = GameParams.parse(request.params)
    const input = NarratorInputSchema.parse(request.body)
    return reply.code(201).send(await vault.storage.createNarrator(game, input))
  })

  app.put('/api/games/:game/narrators/:narrator', async (request) => {
    const { game, narrator } = NarratorParams.parse(request.params)
    const input = NarratorInputSchema.parse(request.body)
    return vault.storage.updateNarrator(game, narrator, input)
  })

  app.delete('/api/games/:game/narrators/:narrator', async (request, reply) => {
    const { game, narrator } = NarratorParams.parse(request.params)
    await vault.storage.deleteNarrator(game, narrator)
    return reply.code(204).send()
  })

  // ---------- obrázky ----------

  app.post('/api/games/:game/assets', async (request) => {
    const { game } = GameParams.parse(request.params)
    const file = await request.file({ limits: { fileSize: MAX_IMAGE_BYTES } })
    if (!file) throw new ValidationError('Chybí soubor s obrázkem.')

    const fieldValue = (key: string): string | undefined => {
      const field = file.fields[key]
      const single = Array.isArray(field) ? field[0] : field
      return single && 'value' in single && typeof single.value === 'string' ? single.value : undefined
    }

    const kind = AssetKindSchema.parse(fieldValue('kind'))
    const data = await file.toBuffer()
    if (!file.mimetype.startsWith('image/') && !/\.(png|jpe?g|jfif|gif|webp|avif|bmp|svg)$/i.test(file.filename)) {
      throw new ValidationError('Soubor není obrázek.')
    }
    const path = await vault.storage.saveAsset(game, {
      kind,
      ownerName: fieldValue('ownerName') ?? fieldValue('characterName'),
      filename: file.filename,
      mimeType: file.mimetype,
      data,
    })
    return { path }
  })

  app.post('/api/games/:game/assets/from-url', async (request) => {
    const { game } = GameParams.parse(request.params)
    const body = AssetFromUrlRequestSchema.parse(request.body)

    try {
      const response = await fetch(body.url, { signal: AbortSignal.timeout(15_000) })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const mimeType = response.headers.get('content-type')?.split(';')[0] ?? undefined
      if (mimeType && !mimeType.startsWith('image/')) throw new Error(`Není obrázek (${mimeType})`)
      const data = Buffer.from(await response.arrayBuffer())
      if (data.byteLength > MAX_IMAGE_BYTES) throw new Error('Obrázek je příliš velký.')
      const filename = decodeURIComponent(new URL(body.url).pathname.split('/').pop() || 'obrazek')
      const path = await vault.storage.saveAsset(game, { kind: body.kind, ownerName: body.ownerName, filename, mimeType, data })
      return { path }
    } catch (error) {
      // Stažení se nepovedlo – ponecháme vzdálenou URL, aby hra fungovala dál
      request.log.warn({ err: error, url: body.url }, 'Stažení obrázku z URL selhalo, ukládám odkaz')
      return { path: body.url }
    }
  })

  // ---------- knihovna obrázků prózy ----------

  app.get('/api/games/:game/prose-images', async (request) => {
    const { game } = GameParams.parse(request.params)
    return vault.storage.listProseImages(game)
  })

  app.put('/api/games/:game/prose-images/:asset', async (request) => {
    const { game, asset } = AssetParams.parse(request.params)
    const file = await request.file({ limits: { fileSize: MAX_IMAGE_BYTES } })
    if (!file) throw new ValidationError('Chybí soubor s obrázkem.')
    const data = await file.toBuffer()
    if (!file.mimetype.startsWith('image/') && !/\.(png|jpe?g|jfif|gif|webp|avif|bmp|svg)$/i.test(file.filename)) {
      throw new ValidationError('Soubor není obrázek.')
    }
    const path = await vault.storage.replaceProseImage(game, asset, { kind: 'illustration', filename: file.filename, mimeType: file.mimetype, data })
    return { path }
  })

  app.delete('/api/games/:game/prose-images/:asset', async (request) => {
    const { game, asset } = AssetParams.parse(request.params)
    const removedReferences = await vault.storage.deleteProseImage(game, asset)
    return { removedReferences }
  })

  // ---------- knihovna zvuků prózy ----------

  /** Nahraný zvukový soubor z multipart požadavku (pole `kind` musí ve formuláři předcházet souboru) */
  const readSound = async (request: FastifyRequest) => {
    const file = await request.file({ limits: { fileSize: MAX_SOUND_BYTES } })
    if (!file) throw new ValidationError('Chybí zvukový soubor.')
    if (!file.mimetype.startsWith('audio/') && !AUDIO_FILE_PATTERN.test(file.filename)) {
      throw new ValidationError('Soubor není zvuk (podporované: mp3, ogg, opus, wav, m4a, aac, flac, webm).')
    }
    const data = await file.toBuffer()
    // Překročený limit: @fastify/multipart soubor jen ořízne
    if (file.file.truncated) throw new ValidationError(`Zvuk je větší než ${MAX_SOUND_BYTES / 1024 / 1024} MB.`)
    const field = file.fields.kind
    const single = Array.isArray(field) ? field[0] : field
    const kindValue = single && 'value' in single && typeof single.value === 'string' ? single.value : undefined
    return { file, data, kind: kindValue === undefined ? undefined : SoundKindSchema.parse(kindValue) }
  }

  app.get('/api/games/:game/prose-sounds', async (request) => {
    const { game } = GameParams.parse(request.params)
    return vault.storage.listProseSounds(game)
  })

  app.post('/api/games/:game/prose-sounds', async (request) => {
    const { game } = GameParams.parse(request.params)
    const { file, data, kind } = await readSound(request)
    const path = await vault.storage.saveAsset(game, { kind: kind ?? 'narration', filename: file.filename, mimeType: file.mimetype, data })
    return { path }
  })

  app.put('/api/games/:game/prose-sounds/:asset', async (request) => {
    const { game, asset } = AssetParams.parse(request.params)
    const { file, data } = await readSound(request)
    const path = await vault.storage.replaceProseSound(game, asset, { kind: 'narration', filename: file.filename, mimeType: file.mimetype, data })
    return { path }
  })

  app.patch('/api/games/:game/prose-sounds/:asset', async (request, reply) => {
    const { game, asset } = AssetParams.parse(request.params)
    const { kind, name } = ProseSoundUpdateRequestSchema.parse(request.body)
    if (name !== undefined) await vault.storage.renameProseSound(game, asset, name)
    if (kind !== undefined) await vault.storage.setProseSoundKind(game, asset, kind)
    return reply.code(204).send()
  })

  app.delete('/api/games/:game/prose-sounds/:asset', async (request) => {
    const { game, asset } = AssetParams.parse(request.params)
    const removedReferences = await vault.storage.deleteProseSound(game, asset)
    return { removedReferences }
  })

  // ---------- scény ----------

  app.get('/api/games/:game/scenes', async (request) => {
    const { game } = GameParams.parse(request.params)
    return vault.storage.listScenes(game)
  })

  app.post('/api/games/:game/scenes', async (request, reply) => {
    const { game } = GameParams.parse(request.params)
    const input = SceneInputSchema.parse(request.body)
    return reply.code(201).send(await vault.storage.createScene(game, input))
  })

  app.patch('/api/games/:game/scenes/:scene', async (request) => {
    const { game, scene } = SceneParams.parse(request.params)
    const input = SceneInputSchema.parse(request.body)
    return vault.storage.updateScene(game, scene, input)
  })

  app.get('/api/games/:game/scenes/:scene', async (request, reply) => {
    const { game, scene } = SceneParams.parse(request.params)
    const entries = await vault.storage.getSceneEntries(game, scene)
    if (!entries) return reply.code(404).send({ error: `Scéna „${scene}“ neexistuje.` })
    return entries
  })

  app.put('/api/games/:game/scenes/:scene', async (request, reply) => {
    const { game, scene } = SceneParams.parse(request.params)
    const entries = z.array(StoryEntrySchema).parse(request.body)
    await vault.storage.saveSceneEntries(game, scene, entries)
    return reply.code(204).send()
  })

  app.delete('/api/games/:game/scenes/:scene', async (request, reply) => {
    const { game, scene } = SceneParams.parse(request.params)
    await vault.storage.deleteScene(game, scene)
    suggestions.forget(game, scene)
    return reply.code(204).send()
  })

  // ---------- próza (textový editor) ----------

  /** Dokument prózy (TipTap JSON); `doc: null` = scéna zatím nic nemá */
  app.get('/api/games/:game/scenes/:scene/prose', async (request): Promise<SceneProse> => {
    const { game, scene } = SceneParams.parse(request.params)
    return { doc: await vault.storage.getSceneDocument(game, scene) }
  })

  app.put('/api/games/:game/scenes/:scene/prose', async (request, reply) => {
    const { game, scene } = SceneParams.parse(request.params)
    const { doc } = z.object({ doc: ProseDocSchema }).parse(request.body)
    await vault.storage.saveSceneDocument(game, scene, doc)
    return reply.code(204).send()
  })

  /** AI v editoru prózy: `continue` = pokračování na konec (BE si vezme dosavadní text), `rewrite` = nový úsek místo označeného. Pokyn i odpověď se uloží do historie scény; text se do dokumentu nezapisuje – to dělá FE. */
  app.post('/api/games/:game/scenes/:scene/prose/ai', async (request): Promise<ProseAiResponse> => {
    const { game, scene } = SceneParams.parse(request.params)
    const body = ProseAiRequestSchema.parse(request.body)
    return runProseAi(vault.storage, config, game, scene, body, request.log)
  })

  /** Ruční korekce celé scény (tlačítko 🩹): FE pošle bloky textu (próza / repliky), vrátí se opravené; nic se neukládá */
  app.post('/api/games/:game/scenes/:scene/correction', async (request): Promise<SceneCorrectionResponse> => {
    const { game, scene } = SceneParams.parse(request.params)
    const { blocks } = SceneCorrectionRequestSchema.parse(request.body)
    const detail = await vault.storage.getGame(game)
    if (!detail) throw new NotFoundError(`Hra „${game}“ neexistuje.`)
    const meta = detail.scenes.find(s => s.id === scene)
    if (!meta) throw new NotFoundError(`Scéna „${scene}“ neexistuje.`)
    const aiConfig = await vault.storage.getGameAi(game)
    const options = { game, scene: meta.title, log: request.log }
    const mode = detail.setup.preferences.correctionMode
    // Literární revize smí měnit počet odstavců – zpracovává celé úseky textu (viz correctionRewrite.ts)
    if (mode === 'rewrite') return correctRewrite(config, aiConfig, blocks, options)
    return correctBlocks(config, aiConfig, blocks, { ...options, mode })
  })

  /** Import odehraného přepisu (`**Jméno**: text`, např. z Notionu) – rozdělí na záznamy podle mluvčích a připíše na konec scény */
  app.post('/api/games/:game/scenes/:scene/import', async (request) => {
    const { game, scene } = SceneParams.parse(request.params)
    const { text, resolutions } = SceneImportRequestSchema.parse(request.body)
    return importSceneTranscript(vault.storage, game, scene, text, resolutions)
  })

  // ---------- AI vypravěč: návrh → přijmout / odmítnout ----------

  /** Nechá aktuálního vypravěče navrhnout pokračování; nic se neukládá, FE zobrazí návrh k přijetí/odmítnutí. Tělo: volitelný jednorázový prompt */
  app.post('/api/games/:game/scenes/:scene/ai', async (request): Promise<AiSuggestion> => {
    const { game, scene } = SceneParams.parse(request.params)
    const { prompt } = AiGenerateRequestSchema.parse(request.body ?? {})
    return suggestions.generate(game, scene, request.log, prompt ?? '')
  })

  /** Rozpracovaný návrh scény (po přepnutí scény / obnovení stránky) */
  app.get('/api/games/:game/scenes/:scene/ai/suggestion', async (request): Promise<AiSuggestionState> => {
    const { game, scene } = SceneParams.parse(request.params)
    if (!(await vault.storage.getGame(game))) throw new NotFoundError(`Hra „${game}“ neexistuje.`)
    return suggestions.get(game, scene)
  })

  /** Přijme návrh (záznamy případně upravené hráčem) – teprve teď se zapíše do scény */
  app.post('/api/games/:game/scenes/:scene/ai/suggestions/:suggestion/accept', async (request): Promise<AiSuggestionAcceptResponse> => {
    const { game, scene, suggestion } = SuggestionParams.parse(request.params)
    const { entries, partial } = AiSuggestionAcceptRequestSchema.parse(request.body)
    const result = await suggestions.accept(game, scene, suggestion, entries, partial ?? false)
    vault.watcher.noteOwnChange(game)
    return result
  })

  /** Odmítne návrh; důvod (je-li) dostane model při dalším pokusu */
  app.post('/api/games/:game/scenes/:scene/ai/suggestions/:suggestion/reject', async (request): Promise<AiSuggestionState> => {
    const { game, scene, suggestion } = SuggestionParams.parse(request.params)
    const { reason } = AiSuggestionRejectRequestSchema.parse(request.body)
    return suggestions.reject(game, scene, suggestion, reason)
  })

  // ---------- Director: puls kampaně + režijní brief scény ----------

  /** Aktuální puls kampaně, rozpracovaný brief a probíhající událost scény */
  app.get('/api/games/:game/scenes/:scene/director', async (request): Promise<DirectorState> => {
    const { game, scene } = SceneParams.parse(request.params)
    return director.get(game, scene)
  })

  /** Nový brief (nahradí rozpracovaný); bez `seed` náhodný = „přehodit“; `resolve` uzavře probíhající událost rozuzlením */
  app.post('/api/games/:game/scenes/:scene/director/brief', async (request): Promise<NarrativeBrief> => {
    const { game, scene } = SceneParams.parse(request.params)
    const { seed, resolve } = BriefRequestSchema.parse(request.body ?? {})
    return director.create(game, scene, seed, resolve)
  })

  /** Ruční úprava briefu hráčem (typ, obtížnost, výsledek hodu, poznámka…) */
  app.patch('/api/games/:game/scenes/:scene/director/brief', async (request): Promise<NarrativeBrief> => {
    const { game, scene } = SceneParams.parse(request.params)
    return director.patch(game, scene, BriefPatchSchema.parse(request.body))
  })

  /** Přeskočit režii – další návrh AI vznikne bez briefu */
  app.delete('/api/games/:game/scenes/:scene/director/brief', async (request, reply) => {
    const { game, scene } = SceneParams.parse(request.params)
    await director.clear(game, scene)
    return reply.code(204).send()
  })

  /** Zahodit probíhající událost bez rozuzlení */
  app.delete('/api/games/:game/scenes/:scene/director/event', async (request): Promise<DirectorState> => {
    const { game, scene } = SceneParams.parse(request.params)
    return director.abandonEvent(game, scene)
  })

  // AI shrnutí děje scény – nic neukládá, FE výsledek vloží do dialogu scény
  app.post('/api/games/:game/scenes/:scene/summary', async (request) => {
    const { game, scene } = SceneParams.parse(request.params)
    return summarizeScene(vault.storage, config, game, scene, request.log)
  })

  // AI výběr předchozích scén relevantních pro tuto scénu – nic neukládá, FE výsledek vloží do dialogu scény (`contextScenes`)
  app.post('/api/games/:game/scenes/:scene/context-scenes', async (request): Promise<SceneContextSuggestionResponse> => {
    const { game, scene } = SceneParams.parse(request.params)
    return suggestContextScenes(vault.storage, config, game, scene, request.log)
  })

  // AI příprava promptu pro generátor obrázků (Midjourney) – nic neukládá, FE prompt ukáže / zkopíruje do schránky
  app.post('/api/games/:game/scenes/:scene/image-prompt', async (request): Promise<ImagePromptResponse> => {
    const { game, scene } = SceneParams.parse(request.params)
    return generateImagePrompt(vault.storage, config, game, scene, ImagePromptRequestSchema.parse(request.body), request.log)
  })

  /** Sekce o kostkách a pravidlech přesně tak, jak ji dostává AI (pro textový export hry; přepínač `SceneMeta.rulesInAi` se ignoruje) */
  app.get('/api/games/:game/rules-prompt', async (request): Promise<RulesPromptResponse> => {
    const { game } = GameParams.parse(request.params)
    const detail = await vault.storage.getGame(game)
    if (!detail) throw new NotFoundError(`Hra „${game}“ neexistuje.`)
    return { text: await buildRulesSection(config, detail.setup) }
  })

  // ---------- dějové nitě (threads) ----------

  app.get('/api/games/:game/threads', async (request) => {
    const { game } = GameParams.parse(request.params)
    return vault.storage.listThreads(game)
  })

  app.post('/api/games/:game/threads', async (request, reply) => {
    const { game } = GameParams.parse(request.params)
    const input = ThreadInputSchema.parse(request.body)
    return reply.code(201).send(await vault.storage.createThread(game, input))
  })

  app.put('/api/games/:game/threads/:thread', async (request) => {
    const { game, thread } = ThreadParams.parse(request.params)
    const input = ThreadInputSchema.parse(request.body)
    return vault.storage.updateThread(game, thread, input)
  })

  app.delete('/api/games/:game/threads/:thread', async (request, reply) => {
    const { game, thread } = ThreadParams.parse(request.params)
    await vault.storage.deleteThread(game, thread)
    return reply.code(204).send()
  })

  // ---------- frakce (factions) ----------

  app.get('/api/games/:game/factions', async (request) => {
    const { game } = GameParams.parse(request.params)
    return vault.storage.listFactions(game)
  })

  app.post('/api/games/:game/factions', async (request, reply) => {
    const { game } = GameParams.parse(request.params)
    const input = FactionInputSchema.parse(request.body)
    return reply.code(201).send(await vault.storage.createFaction(game, input))
  })

  app.put('/api/games/:game/factions/:faction', async (request) => {
    const { game, faction } = FactionParams.parse(request.params)
    const input = FactionInputSchema.parse(request.body)
    return vault.storage.updateFaction(game, faction, input)
  })

  app.delete('/api/games/:game/factions/:faction', async (request, reply) => {
    const { game, faction } = FactionParams.parse(request.params)
    await vault.storage.deleteFaction(game, faction)
    return reply.code(204).send()
  })

  // ---------- questy (quests) ----------

  app.get('/api/games/:game/quests', async (request) => {
    const { game } = GameParams.parse(request.params)
    return vault.storage.listQuests(game)
  })

  app.post('/api/games/:game/quests', async (request, reply) => {
    const { game } = GameParams.parse(request.params)
    const input = QuestInputSchema.parse(request.body)
    return reply.code(201).send(await vault.storage.createQuest(game, input))
  })

  app.put('/api/games/:game/quests/:quest', async (request) => {
    const { game, quest } = QuestParams.parse(request.params)
    const input = QuestInputSchema.parse(request.body)
    return vault.storage.updateQuest(game, quest, input)
  })

  app.delete('/api/games/:game/quests/:quest', async (request, reply) => {
    const { game, quest } = QuestParams.parse(request.params)
    await vault.storage.deleteQuest(game, quest)
    return reply.code(204).send()
  })

  // ---------- lokace (locations) ----------

  app.get('/api/games/:game/locations', async (request) => {
    const { game } = GameParams.parse(request.params)
    return vault.storage.listLocations(game)
  })

  app.post('/api/games/:game/locations', async (request, reply) => {
    const { game } = GameParams.parse(request.params)
    const input = LocationInputSchema.parse(request.body)
    return reply.code(201).send(await vault.storage.createLocation(game, input))
  })

  app.put('/api/games/:game/locations/:location', async (request) => {
    const { game, location } = LocationParams.parse(request.params)
    const input = LocationInputSchema.parse(request.body)
    return vault.storage.updateLocation(game, location, input)
  })

  app.delete('/api/games/:game/locations/:location', async (request, reply) => {
    const { game, location } = LocationParams.parse(request.params)
    await vault.storage.deleteLocation(game, location)
    return reply.code(204).send()
  })

  // ---------- lore ----------

  app.get('/api/games/:game/lore', async (request) => {
    const { game } = GameParams.parse(request.params)
    return vault.storage.listLore(game)
  })

  app.post('/api/games/:game/lore', async (request, reply) => {
    const { game } = GameParams.parse(request.params)
    const input = LoreInputSchema.parse(request.body)
    return reply.code(201).send(await vault.storage.createLore(game, input))
  })

  app.put('/api/games/:game/lore/:lore', async (request) => {
    const { game, lore } = LoreParams.parse(request.params)
    const input = LoreInputSchema.parse(request.body)
    return vault.storage.updateLore(game, lore, input)
  })

  app.delete('/api/games/:game/lore/:lore', async (request, reply) => {
    const { game, lore } = LoreParams.parse(request.params)
    await vault.storage.deleteLore(game, lore)
    return reply.code(204).send()
  })

  // ---------- poznámkové listy ----------

  app.get('/api/games/:game/notes', async (request) => {
    const { game } = GameParams.parse(request.params)
    return vault.storage.listNotes(game)
  })

  app.post('/api/games/:game/notes', async (request, reply) => {
    const { game } = GameParams.parse(request.params)
    const input = NoteInputSchema.parse(request.body)
    return reply.code(201).send(await vault.storage.createNote(game, input))
  })

  app.put('/api/games/:game/notes/:note', async (request) => {
    const { game, note } = NoteParams.parse(request.params)
    const input = NoteInputSchema.parse(request.body)
    return vault.storage.updateNote(game, note, input)
  })

  app.delete('/api/games/:game/notes/:note', async (request, reply) => {
    const { game, note } = NoteParams.parse(request.params)
    await vault.storage.deleteNote(game, note)
    return reply.code(204).send()
  })

  /** Obsah poznámkového listu (dokument editoru jako u prózy); `doc: null` = list zatím nic nemá */
  app.get('/api/games/:game/notes/:note/doc', async (request): Promise<NoteDoc> => {
    const { game, note } = NoteParams.parse(request.params)
    return { doc: await vault.storage.getNoteDocument(game, note) }
  })

  app.put('/api/games/:game/notes/:note/doc', async (request, reply) => {
    const { game, note } = NoteParams.parse(request.params)
    const { doc } = z.object({ doc: ProseDocSchema }).parse(request.body)
    await vault.storage.saveNoteDocument(game, note, doc)
    return reply.code(204).send()
  })

  // ---------- herní sezení (stopky) ----------

  app.get('/api/games/:game/sessions', async (request) => {
    const { game } = GameParams.parse(request.params)
    return vault.storage.listSessions(game)
  })

  app.post('/api/games/:game/sessions', async (request, reply) => {
    const { game } = GameParams.parse(request.params)
    const input = GameSessionInputSchema.parse(request.body)
    return reply.code(201).send(await vault.storage.createSession(game, input))
  })

  /** Rozepsané sezení (historie stopek + hodnocení + popis); `draft: null` = žádné / zahodit */
  app.get('/api/games/:game/session-draft', async (request): Promise<SessionDraftResponse> => {
    const { game } = GameParams.parse(request.params)
    return { draft: await vault.storage.getSessionDraft(game) }
  })

  app.put('/api/games/:game/session-draft', async (request, reply) => {
    const { game } = GameParams.parse(request.params)
    const { draft } = z.object({ draft: SessionDraftSchema.nullable() }).parse(request.body)
    await vault.storage.saveSessionDraft(game, draft)
    return reply.code(204).send()
  })

  // Nastavení AI kampaně: seznam AI (provider + model) a jejich přiřazení k použitím
  app.get('/api/games/:game/ai', async (request): Promise<GameAiConfig> => {
    const { game } = GameParams.parse(request.params)
    return vault.storage.getGameAi(game)
  })

  app.put('/api/games/:game/ai', async (request): Promise<GameAiConfig> => {
    const { game } = GameParams.parse(request.params)
    return vault.storage.saveGameAi(game, GameAiConfigSchema.parse(request.body))
  })

  app.put('/api/games/:game/sessions/:session', async (request) => {
    const { game, session } = SessionParams.parse(request.params)
    const input = GameSessionInputSchema.parse(request.body)
    return vault.storage.updateSession(game, session, input)
  })

  app.delete('/api/games/:game/sessions/:session', async (request, reply) => {
    const { game, session } = SessionParams.parse(request.params)
    await vault.storage.deleteSession(game, session)
    return reply.code(204).send()
  })

  await registerModuleRoutes(app, modules)
}
