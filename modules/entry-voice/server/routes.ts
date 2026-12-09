import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { SceneVoices, SpeechAiOption, VoiceRecording } from '../shared/index.js'
import type { VoiceService } from './service.js'

const SceneParams = z.object({ game: z.string().min(1), scene: z.string().min(1) })
const EntryParams = SceneParams.extend({ entry: z.string().min(1) })

/** Routy modulu; prefix `/api/games/:game/modules/entry-voice` doplní host */
export function registerRoutes(app: FastifyInstance, service: VoiceService): void {
  /** Hlasové AI kampaně – nabídka hlasu v dialogu postavy */
  app.get('/speech-ais', async (request): Promise<SpeechAiOption[]> => {
    const { game } = z.object({ game: z.string().min(1) }).parse(request.params)
    return service.speechAis(game)
  })

  /** Nahrávky replik scény */
  app.get('/scenes/:scene', async (request): Promise<SceneVoices> => {
    const { game, scene } = SceneParams.parse(request.params)
    return service.list(game, scene)
  })

  /** Namluví repliku hlasovou AI a uloží nahrávku */
  app.post('/scenes/:scene/entries/:entry', async (request): Promise<VoiceRecording> => {
    const { game, scene, entry } = EntryParams.parse(request.params)
    return service.narrate(game, scene, entry)
  })

  /** Smaže nahrávku repliky */
  app.delete('/scenes/:scene/entries/:entry', async (request, reply) => {
    const { game, scene, entry } = EntryParams.parse(request.params)
    await service.remove(game, scene, entry)
    return reply.code(204).send()
  })
}
