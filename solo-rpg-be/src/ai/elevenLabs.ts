/**
 * Minimální klient ElevenLabs API (https://api.elevenlabs.io, hlavička `xi-api-key`): převod textu na řeč, katalog
 * modelů a hlasů. Nejde o API kompatibilní s OpenAI – ElevenLabs text negeneruje, jen ho namlouvá.
 */
import type { AiModelInfo, AiVoiceInfo } from '@solo-rpg/shared'
import { AI_PROVIDER_DEFS } from './registry.js'
import { AiError, httpErrorInfo } from './types.js'

const label = () => AI_PROVIDER_DEFS.elevenlabs.label
const baseUrl = () => AI_PROVIDER_DEFS.elevenlabs.baseUrl

/** Nastavení hlasu pro jeden požadavek; chybějící hodnota = uložené nastavení hlasu u ElevenLabs */
export interface VoiceSettings {
  /** 0–1: nižší = výraznější projev, vyšší = stabilnější */
  stability?: number
  /** 0–1: jak věrně držet původní hlas */
  similarityBoost?: number
  /** 0–1: zesílení stylu mluvčího */
  style?: number
  /** Rychlost řeči (1 = normální) */
  speed?: number
  useSpeakerBoost?: boolean
}

export interface TextToSpeechOptions {
  apiKey: string
  model: string
  voiceId: string
  text: string
  /** ISO 639-1 (např. `cs`) – jen modely, které ho podporují */
  languageCode?: string
  voiceSettings?: VoiceSettings
  /** Text před / za namlouvaným úsekem – pro plynulou intonaci při namlouvání po částech */
  previousText?: string
  nextText?: string
  /** Timeout požadavku v ms */
  timeoutMs?: number
}

export interface SpeechResult {
  audio: Buffer
  /** MIME typ zvuku (`audio/mpeg`) */
  contentType: string
  /** Id požadavku u ElevenLabs (hlavička `request-id`) – pro navázání dalších úseků; null = neposlal ho */
  requestId: string | null
}

/** Formát výstupu: MP3 44,1 kHz / 128 kb/s (dostupný ve všech tarifech) */
const OUTPUT_FORMAT = 'mp3_44100_128'

const headers = (apiKey: string, accept: string) => ({ 'xi-api-key': apiKey, accept })

/** Chybová odpověď ElevenLabs: `{ detail: { message } }`, `{ detail: "…" }` nebo validační `{ detail: [{ msg }] }` */
export function describeElevenLabsError(text: string): string {
  try {
    const data = JSON.parse(text) as { detail?: unknown; message?: unknown }
    const detail = data.detail
    if (typeof detail === 'string') return detail
    if (Array.isArray(detail)) return detail.map(d => (d && typeof d === 'object' && 'msg' in d ? String((d as { msg: unknown }).msg) : JSON.stringify(d))).join('; ')
    if (detail && typeof detail === 'object' && 'message' in detail) return String((detail as { message: unknown }).message)
    if (typeof data.message === 'string') return data.message
  } catch {
    // tělo není JSON
  }
  return text
}

async function send(url: string, init: RequestInit, what: string): Promise<Response> {
  let response: Response
  try {
    response = await fetch(url, init)
  } catch (error) {
    throw new AiError(502, `${label()}: ${what} selhal: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (!response.ok) {
    const text = await response.text().catch(() => '')
    throw new AiError(502, `${label()} odpověděl na ${what} HTTP ${response.status}: ${describeElevenLabsError(text).slice(0, 500)}`, { responseText: text, ...httpErrorInfo(response) })
  }
  return response
}

/** Namluví text zvoleným hlasem; vrací zvuk MP3 */
export async function elevenLabsTextToSpeech(options: TextToSpeechOptions): Promise<SpeechResult> {
  const s = options.voiceSettings
  const voiceSettings = s && {
    stability: s.stability,
    similarity_boost: s.similarityBoost,
    style: s.style,
    speed: s.speed,
    use_speaker_boost: s.useSpeakerBoost,
  }
  const response = await send(
    `${baseUrl()}/v1/text-to-speech/${encodeURIComponent(options.voiceId)}?output_format=${OUTPUT_FORMAT}`,
    {
      method: 'POST',
      headers: { ...headers(options.apiKey, 'audio/mpeg'), 'content-type': 'application/json' },
      body: JSON.stringify({
        text: options.text,
        model_id: options.model,
        language_code: options.languageCode,
        voice_settings: voiceSettings,
        previous_text: options.previousText,
        next_text: options.nextText,
      }),
      signal: AbortSignal.timeout(options.timeoutMs ?? 180_000),
    },
    'požadavek na převod textu na řeč',
  )
  const audio = Buffer.from(await response.arrayBuffer())
  if (audio.length === 0) throw new AiError(502, `${label()} vrátil prázdný zvuk.`)
  return { audio, contentType: response.headers.get('content-type')?.split(';')[0]?.trim() || 'audio/mpeg', requestId: response.headers.get('request-id') }
}

interface RawModel {
  model_id?: unknown
  name?: unknown
  can_do_text_to_speech?: unknown
}

/** Modely pro převod textu na řeč (bez modelů jen pro převod hlasu na hlas apod.), seřazené podle id */
export function parseElevenLabsModels(payload: unknown): AiModelInfo[] {
  if (!Array.isArray(payload)) return []
  const byId = new Map<string, AiModelInfo>()
  for (const raw of payload as RawModel[]) {
    if (!raw || typeof raw.model_id !== 'string' || !raw.model_id.trim()) continue
    if (raw.can_do_text_to_speech === false) continue
    byId.set(raw.model_id, { id: raw.model_id, name: typeof raw.name === 'string' && raw.name.trim() ? raw.name : raw.model_id, contextLength: null })
  }
  return [...byId.values()].sort((a, b) => a.id.localeCompare(b.id))
}

export async function listElevenLabsModels(apiKey: string): Promise<AiModelInfo[]> {
  const response = await send(`${baseUrl()}/v1/models`, { headers: headers(apiKey, 'application/json'), signal: AbortSignal.timeout(20_000) }, 'dotaz na seznam modelů')
  const models = parseElevenLabsModels(await response.json().catch(() => null))
  if (models.length === 0) throw new AiError(502, `${label()} vrátil prázdný seznam modelů.`)
  return models
}

interface RawVoice {
  voice_id?: unknown
  name?: unknown
  category?: unknown
  description?: unknown
  labels?: unknown
  preview_url?: unknown
}

const str = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value : null)

export function parseElevenLabsVoices(voices: unknown): AiVoiceInfo[] {
  if (!Array.isArray(voices)) return []
  return (voices as RawVoice[]).flatMap(raw => {
    const id = str(raw?.voice_id)
    if (!id) return []
    const labels = raw.labels && typeof raw.labels === 'object' ? Object.fromEntries(Object.entries(raw.labels).filter((e): e is [string, string] => typeof e[1] === 'string' && e[1].trim() !== '')) : {}
    return [{ id, name: str(raw.name) ?? id, category: str(raw.category), description: str(raw.description), labels, previewUrl: str(raw.preview_url) }]
  })
}

/** Nejvýš tolik stránek hlasů po 100 – pojistka proti zacyklení stránkování */
const MAX_VOICE_PAGES = 10

/** Hlasy účtu (vlastní, přidané z knihovny a výchozí), seřazené podle jména */
export async function listElevenLabsVoices(apiKey: string): Promise<AiVoiceInfo[]> {
  const voices: AiVoiceInfo[] = []
  let token: string | null = null
  for (let page = 0; page < MAX_VOICE_PAGES; page++) {
    const query = new URLSearchParams({ page_size: '100' })
    if (token) query.set('next_page_token', token)
    const response = await send(`${baseUrl()}/v2/voices?${query}`, { headers: headers(apiKey, 'application/json'), signal: AbortSignal.timeout(20_000) }, 'dotaz na seznam hlasů')
    const data = (await response.json().catch(() => null)) as { voices?: unknown; has_more?: unknown; next_page_token?: unknown } | null
    voices.push(...parseElevenLabsVoices(data?.voices))
    token = data?.has_more === true ? str(data.next_page_token) : null
    if (!token) break
  }
  return voices.sort((a, b) => a.name.localeCompare(b.name, 'cs'))
}
