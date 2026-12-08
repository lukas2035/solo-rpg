import Fastify from 'fastify'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Config } from '../src/config.js'
import { describeElevenLabsError, elevenLabsTextToSpeech, listElevenLabsVoices, parseElevenLabsModels, parseElevenLabsVoices } from '../src/ai/elevenLabs.js'
import { chatCompletion } from '../src/ai/provider.js'
import { synthesizeSpeech } from '../src/ai/speech.js'
import { AiError } from '../src/ai/types.js'
import { setAiRequestRecorder, type AiRequestRecord } from '../src/ai/usage.js'
import { registerAiRoutes } from '../src/routes/ai.js'
import { sendError } from '../src/routes/games.js'
import type { AiRequestLog } from '../src/storage/AiRequestLog.js'

const MP3 = Buffer.from([0x49, 0x44, 0x33, 0x04, 0x00])
const audioResponse = () => new Response(MP3, { status: 200, headers: { 'content-type': 'audio/mpeg', 'request-id': 'req-1' } })
const jsonResponse = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

let records: AiRequestRecord[]
beforeEach(() => {
  records = []
  setAiRequestRecorder(r => records.push(r))
})
afterEach(() => {
  setAiRequestRecorder(null)
  vi.restoreAllMocks()
})

describe('ElevenLabs klient', () => {
  it('převod textu na řeč: POST na hlas s klíčem v xi-api-key, vrátí MP3 a id požadavku', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(audioResponse())
    const result = await elevenLabsTextToSpeech({ apiKey: 'el-key', model: 'eleven_multilingual_v2', voiceId: 'voice 1', text: 'Ahoj.', languageCode: 'cs', voiceSettings: { stability: 0.4, speed: 1.1 } })
    expect(result).toEqual({ audio: MP3, contentType: 'audio/mpeg', requestId: 'req-1' })
    const [url, init] = fetchSpy.mock.calls[0]
    expect(url).toBe('https://api.elevenlabs.io/v1/text-to-speech/voice%201?output_format=mp3_44100_128')
    expect(init?.method).toBe('POST')
    expect(init?.headers).toMatchObject({ 'xi-api-key': 'el-key', accept: 'audio/mpeg' })
    expect(JSON.parse(String(init?.body))).toEqual({ text: 'Ahoj.', model_id: 'eleven_multilingual_v2', language_code: 'cs', voice_settings: { stability: 0.4, speed: 1.1 } })
  })

  it('chybu providera převede na AiError s hláškou z `detail`', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse({ detail: { status: 'quota_exceeded', message: 'Došel kredit.' } }, 401))
    const attempt = elevenLabsTextToSpeech({ apiKey: 'k', model: 'm', voiceId: 'v', text: 'x' })
    await expect(attempt).rejects.toBeInstanceOf(AiError)
    await expect(attempt).rejects.toThrow('HTTP 401: Došel kredit.')
    expect(describeElevenLabsError(JSON.stringify({ detail: [{ msg: 'text je prázdný' }, { msg: 'chybí model' }] }))).toBe('text je prázdný; chybí model')
    expect(describeElevenLabsError('Bad gateway')).toBe('Bad gateway')
  })

  it('katalog modelů: jen modely pro převod textu na řeč, bez duplicit, seřazené', () => {
    expect(parseElevenLabsModels([
      { model_id: 'eleven_v3', name: 'Eleven v3', can_do_text_to_speech: true },
      { model_id: 'eleven_english_sts_v2', name: 'STS', can_do_text_to_speech: false },
      { model_id: 'eleven_multilingual_v2', name: 'Eleven Multilingual v2', can_do_text_to_speech: true },
      { name: 'bez id' },
    ])).toEqual([
      { id: 'eleven_multilingual_v2', name: 'Eleven Multilingual v2', contextLength: null },
      { id: 'eleven_v3', name: 'Eleven v3', contextLength: null },
    ])
    expect(parseElevenLabsModels({ data: [] })).toEqual([])
  })

  it('katalog hlasů: projde všechny stránky a seřadí podle jména', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse({ voices: [{ voice_id: 'b', name: 'Zuzana', category: 'premade', labels: { gender: 'female', age: '' }, preview_url: 'https://x/b.mp3' }], has_more: true, next_page_token: 't2' }))
      .mockResolvedValueOnce(jsonResponse({ voices: [{ voice_id: 'a', name: 'Adam', description: 'Hluboký hlas' }, { name: 'bez id' }], has_more: false }))
    expect(await listElevenLabsVoices('k')).toEqual([
      { id: 'a', name: 'Adam', category: null, description: 'Hluboký hlas', labels: {}, previewUrl: null },
      { id: 'b', name: 'Zuzana', category: 'premade', description: null, labels: { gender: 'female' }, previewUrl: 'https://x/b.mp3' },
    ])
    expect(String(fetchSpy.mock.calls[0][0])).toBe('https://api.elevenlabs.io/v2/voices?page_size=100')
    expect(String(fetchSpy.mock.calls[1][0])).toBe('https://api.elevenlabs.io/v2/voices?page_size=100&next_page_token=t2')
    expect(parseElevenLabsVoices(null)).toEqual([])
  })
})

describe('synthesizeSpeech', () => {
  it('úspěšný i neúspěšný požadavek zapíše do historie s počtem znaků textu', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(audioResponse()).mockResolvedValueOnce(jsonResponse({ detail: 'Neznámý hlas.' }, 404))
    const options = { apiKey: 'k', model: 'eleven_v3', voiceId: 'v', text: 'Dobrou noc.', meta: { purpose: 'speech-test' as const, game: 'Hra' } }
    expect((await synthesizeSpeech('elevenlabs', options)).audio).toEqual(MP3)
    await expect(synthesizeSpeech('elevenlabs', options)).rejects.toThrow('Neznámý hlas.')
    expect(records).toHaveLength(2)
    expect(records[0]).toMatchObject({ provider: 'elevenlabs', model: 'eleven_v3', status: 'ok', promptChars: 11, responseChars: 0, maxTokens: 0, meta: { purpose: 'speech-test', game: 'Hra' } })
    expect(records[1]).toMatchObject({ status: 'error', promptChars: 11, responseText: JSON.stringify({ detail: 'Neznámý hlas.' }) })
  })

  it('textový provider text na řeč nepřevádí a hlasový negeneruje text – bez volání API', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    await expect(synthesizeSpeech('venice', { apiKey: 'k', model: 'm', voiceId: 'v', text: 'x' })).rejects.toThrow('textová AI')
    await expect(chatCompletion('elevenlabs', [{ role: 'user', content: 'x' }], { apiKey: 'k', model: 'm', maxTokens: 10, temperature: 1 })).rejects.toThrow('hlasová AI')
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})

describe('routy hlasové AI', () => {
  const makeApp = async (elevenLabsKey: string | null) => {
    const config = {
      ai: {
        providers: {
          openrouter: { apiKey: null, defaultModel: 'or' },
          mistral: { apiKey: null, defaultModel: 'mi' },
          venice: { apiKey: 'venice-key', defaultModel: 've' },
          elevenlabs: { apiKey: elevenLabsKey, defaultModel: 'eleven_multilingual_v2' },
        },
      },
    } as unknown as Config
    const app = Fastify()
    app.setErrorHandler((error, _request, reply) => sendError(reply, error))
    await registerAiRoutes(app, config, {} as AiRequestLog)
    return app
  }

  it('seznam providerů uvádí druh AI', async () => {
    const app = await makeApp(null)
    const providers = (await app.inject({ method: 'GET', url: '/api/ai/providers' })).json() as { id: string; kind: string; hasApiKey: boolean }[]
    expect(providers.find(p => p.id === 'elevenlabs')).toMatchObject({ kind: 'speech', hasApiKey: false })
    expect(providers.find(p => p.id === 'venice')).toMatchObject({ kind: 'text' })
  })

  it('vyzkoušení hlasu vrátí zvuk; bez klíče 503, u textového providera 400, příliš dlouhý text 400', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(audioResponse())
    const app = await makeApp('el-key')
    const body = { provider: 'elevenlabs', model: 'eleven_v3', voiceId: 'v', text: 'Zkouška.', game: 'Hra' }
    const ok = await app.inject({ method: 'POST', url: '/api/ai/speech/test', payload: body })
    expect(ok.statusCode).toBe(200)
    expect(ok.headers['content-type']).toBe('audio/mpeg')
    expect(ok.rawPayload).toEqual(MP3)
    expect(records[0]).toMatchObject({ status: 'ok', meta: { purpose: 'speech-test', game: 'Hra' } })

    expect((await app.inject({ method: 'POST', url: '/api/ai/speech/test', payload: { ...body, provider: 'venice' } })).statusCode).toBe(400)
    expect((await app.inject({ method: 'POST', url: '/api/ai/speech/test', payload: { ...body, text: 'x'.repeat(501) } })).statusCode).toBe(400)
    const noKey = await (await makeApp(null)).inject({ method: 'POST', url: '/api/ai/speech/test', payload: body })
    expect(noKey.statusCode).toBe(503)
    expect(noKey.json()).toMatchObject({ error: expect.stringContaining('ELEVENLABS_API_KEY') })
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it('katalog hlasů jen u hlasového providera', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse({ voices: [{ voice_id: 'v', name: 'Eva' }], has_more: false }))
    const app = await makeApp('el-key')
    expect((await app.inject({ method: 'GET', url: '/api/ai/providers/elevenlabs/voices' })).json()).toEqual([{ id: 'v', name: 'Eva', category: null, description: null, labels: {}, previewUrl: null }])
    expect((await app.inject({ method: 'GET', url: '/api/ai/providers/mistral/voices' })).statusCode).toBe(400)
  })
})
