/** Typy volání AI společné jádru a modulům; BE je re‑exportuje z `solo-rpg-be/src/ai/types.ts`. */

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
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
