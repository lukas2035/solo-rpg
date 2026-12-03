/** Společné typy AI vrstvy nezávislé na konkrétním providerovi (OpenRouter / Mistral AI / Venice AI). */

import type { AiProviderId, AiRequestPurpose } from '@solo-rpg/shared'

export type AiProvider = AiProviderId

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface ChatOptions {
  apiKey: string
  model: string
  maxTokens: number
  temperature: number
  /** Timeout požadavku v ms */
  timeoutMs?: number
  /** Úroveň uvažování modelu (OpenRouter `reasoning.effort`); undefined = neposílá se, platí výchozí nastavení modelu */
  reasoningEffort?: string
  /** Popis požadavku do historie AI požadavků (k čemu sloužil, hra, scéna) */
  meta?: ChatMeta
}

export interface ChatMeta {
  purpose: AiRequestPurpose
  game?: string
  scene?: string
}

/** Spotřeba jednoho požadavku tak, jak ji nahlásil provider; null = hodnotu neuvedl */
export interface ChatUsage {
  promptTokens: number | null
  completionTokens: number | null
  /** Část výstupních tokenů spotřebovaná uvažováním modelu */
  reasoningTokens: number | null
  costUsd: number | null
}

export interface ChatResult {
  content: string
  usage: ChatUsage
  /** Důvod ukončení odpovědi podle providera (`stop`, `length` = useknuto limitem, `content_filter`…); null = neuvedl */
  finishReason: string | null
  /** Text odmítnutí, pokud ho model vrátil ve vyhrazeném poli (OpenAI `message.refusal`) */
  refusal: string | null
}

/** Chyba AI vrstvy s HTTP stavem pro klienta (502 = provider, 503 = AI nenakonfigurovaná, 400 = chybí vypravěč…) */
export class AiError extends Error {
  readonly status: number
  /** Spotřeba, pokud ji provider i přes chybu nahlásil (např. prázdná odpověď po vyčerpání limitu uvažováním) */
  readonly usage?: ChatUsage
  /** Celá odpověď providera / modelu, která k chybě vedla (tělo chybové odpovědi, odmítnutí, nezpracovatelný text) – do historie */
  readonly responseText?: string
  /** HTTP status chybové odpovědi providera (402 = došel kredit / rozpočet, 429 = limit požadavků…) */
  readonly httpStatus?: number
  /** Za jak dlouho jde požadavek zopakovat podle hlavičky Retry-After (ms) */
  readonly retryAfterMs?: number
  constructor(status: number, message: string, extra: { usage?: ChatUsage; responseText?: string; httpStatus?: number; retryAfterMs?: number } = {}) {
    super(message)
    this.status = status
    this.usage = extra.usage
    this.responseText = extra.responseText
    this.httpStatus = extra.httpStatus
    this.retryAfterMs = extra.retryAfterMs
  }
}

/** HTTP status a Retry-After (sekundy nebo HTTP datum) chybové odpovědi providera – do `AiError` */
export function httpErrorInfo(response: Response): { httpStatus: number; retryAfterMs?: number } {
  const header = response.headers.get('retry-after')?.trim()
  if (!header) return { httpStatus: response.status }
  const seconds = Number(header)
  const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header) - Date.now()
  return { httpStatus: response.status, retryAfterMs: Number.isFinite(ms) ? Math.max(0, ms) : undefined }
}
