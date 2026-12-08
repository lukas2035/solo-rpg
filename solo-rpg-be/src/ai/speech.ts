/**
 * Vstupní bod hlasových AI (převod textu na řeč): podle providera zvolené hlasové AI volá jeho klienta a požadavek
 * (i neúspěšný) zapíše do historie AI požadavků. Ostatní části serveru importují jen odsud.
 */
import { AI_PROVIDER_KINDS } from '@solo-rpg/shared'
import { elevenLabsTextToSpeech, type SpeechResult, type VoiceSettings } from './elevenLabs.js'
import { AI_PROVIDER_DEFS } from './registry.js'
import { AiError, type AiProvider, type ChatMeta } from './types.js'
import { NO_USAGE, recordAiRequest } from './usage.js'

export type { SpeechResult, VoiceSettings } from './elevenLabs.js'

export interface SpeechOptions {
  apiKey: string
  model: string
  voiceId: string
  text: string
  languageCode?: string
  voiceSettings?: VoiceSettings
  previousText?: string
  nextText?: string
  timeoutMs?: number
  /** Popis požadavku do historie AI požadavků */
  meta?: ChatMeta
}

/** Namluví text hlasovou AI; v historii je počet znaků textu (podle nich se u hlasových AI účtuje) */
export async function synthesizeSpeech(provider: AiProvider, options: SpeechOptions): Promise<SpeechResult> {
  const started = Date.now()
  const base = { provider, model: options.model, meta: options.meta, maxTokens: 0, promptChars: options.text.length, usage: NO_USAGE }
  try {
    const result = await callSpeechProvider(provider, options)
    recordAiRequest({ ...base, status: 'ok', error: null, durationMs: Date.now() - started, responseChars: 0, responseText: null })
    return result
  } catch (error) {
    recordAiRequest({
      ...base,
      status: 'error',
      error: (error instanceof Error ? error.message : String(error)).slice(0, 1000),
      durationMs: Date.now() - started,
      responseChars: 0,
      responseText: (error instanceof AiError ? error.responseText : undefined) ?? null,
    })
    throw error
  }
}

function callSpeechProvider(provider: AiProvider, options: SpeechOptions): Promise<SpeechResult> {
  if (AI_PROVIDER_KINDS[provider] !== 'speech') {
    return Promise.reject(new AiError(400, `${AI_PROVIDER_DEFS[provider].label} je textová AI – text na řeč nepřevádí.`))
  }
  switch (provider) {
    case 'elevenlabs':
      return elevenLabsTextToSpeech(options)
    default:
      return Promise.reject(new AiError(500, `Provider ${provider} nemá klienta pro převod textu na řeč.`))
  }
}
