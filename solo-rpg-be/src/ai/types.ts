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
}

/** Chyba AI vrstvy s HTTP stavem pro klienta (502 = provider, 503 = AI nenakonfigurovaná, 400 = chybí vypravěč…) */
export class AiError extends Error {
  readonly status: number
  /** Spotřeba, pokud ji provider i přes chybu nahlásil (např. prázdná odpověď po vyčerpání limitu uvažováním) */
  readonly usage?: ChatUsage
  constructor(status: number, message: string, usage?: ChatUsage) {
    super(message)
    this.status = status
    this.usage = usage
  }
}
