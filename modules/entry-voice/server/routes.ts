import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { AltVoiceOption, ProseVoice, SceneRecording, SceneVoices, SpeechAiOption } from '../shared/index.js'
import type { VoiceService } from './service.js'

const SceneParams = z.object({ game: z.string().min(1), scene: z.string().min(1) })
const EntryParams = SceneParams.extend({ entry: z.string().min(1) })
const BlockParams = SceneParams.extend({ block: z.string().min(1) })

/** Routy modulu; prefix `/api/games/:game/modules/entry-voice` doplní host */
export function registerRoutes(app: FastifyInstance, service: VoiceService): void {
  /** Hlasové AI kampaně – nabídka hlasu v dialogu postavy */
  app.get('/speech-ais', async (request): Promise<SpeechAiOption[]> => {
    const { game } = z.object({ game: z.string().min(1) }).parse(request.params)
    return service.speechAis(game)
  })

  /** Postavy s alternativním hlasem – nabídka panelu 🎭 Hlasy */
  app.get('/alt-voices', async (request): Promise<AltVoiceOption[]> => {
    const { game } = z.object({ game: z.string().min(1) }).parse(request.params)
    return service.altVoices(game)
  })

  /** Nahrávky scény (replik, u prózy odstavců) */
  app.get('/scenes/:scene', async (request): Promise<SceneVoices> => {
    const { game, scene } = SceneParams.parse(request.params)
    return service.list(game, scene)
  })

  /** Namluví repliku hlasovou AI a uloží nahrávku */
  app.post('/scenes/:scene/entries/:entry', async (request): Promise<SceneRecording> => {
    const { game, scene, entry } = EntryParams.parse(request.params)
    return service.narrate(game, scene, entry)
  })

  /** Smaže nahrávku repliky */
  app.delete('/scenes/:scene/entries/:entry', async (request, reply) => {
    const { game, scene, entry } = EntryParams.parse(request.params)
    await service.remove(game, scene, entry)
    return reply.code(204).send()
  })

  /** Zapne namlouvání odstavců prózy u scény */
  app.put('/scenes/:scene/prose', async (request): Promise<ProseVoice> => {
    const { game, scene } = SceneParams.parse(request.params)
    return service.enableProse(game, scene)
  })

  /** Vypne namlouvání odstavců prózy u scény a smaže její nahrávky */
  app.delete('/scenes/:scene/prose', async (request, reply) => {
    const { game, scene } = SceneParams.parse(request.params)
    await service.disableProse(game, scene)
    return reply.code(204).send()
  })

  /** Namluví odstavec prózy a uloží nahrávku */
  app.post('/scenes/:scene/blocks/:block', async (request): Promise<SceneRecording> => {
    const { game, scene, block } = BlockParams.parse(request.params)
    return service.narrateBlock(game, scene, block)
  })

  /** Smaže nahrávku odstavce */
  app.delete('/scenes/:scene/blocks/:block', async (request, reply) => {
    const { game, scene, block } = BlockParams.parse(request.params)
    await service.remove(game, scene, block)
    return reply.code(204).send()
  })
}
