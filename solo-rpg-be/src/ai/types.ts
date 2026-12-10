/** Společné typy AI vrstvy nezávislé na konkrétním providerovi (OpenRouter / Mistral AI / Venice AI). */

import type { AiProviderId, AiRequestPurpose } from '@solo-rpg/shared'
import type { ChatUsage } from '@solo-rpg/module-sdk/server'

export { AiError, type ChatMessage, type ChatResult, type ChatUsage } from '@solo-rpg/module-sdk/server'

export type AiProvider = AiProviderId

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
  /** Běh generování, ze kterého požadavek vznikl – do historie AI požadavků */
  generationRunId?: string
}

/**
 * Hláška pro prázdnou odpověď. Useknutí limitem (`finish_reason: length`) bývá u uvažovacích modelů, které celý limit
 * `max_tokens` spotřebují na uvažování – to se hlásí zvlášť, ať je jasné, že pomůže vyšší limit nebo jiný model.
 */
export function emptyResponseMessage(providerLabel: string, finishReason: string | null | undefined, usage: ChatUsage, maxTokens: number): string {
  if (finishReason !== 'length') return `${providerLabel} vrátil prázdnou odpověď.`
  const reasoning = usage.reasoningTokens ? `, z toho ${usage.reasoningTokens} na uvažování` : ''
  return `${providerLabel} vrátil prázdnou odpověď: model vyčerpal limit ${maxTokens} tokenů${reasoning} dřív, než začal psát odpověď. Pomůže model bez uvažování (nebo s kratším uvažováním) či vyšší limit.`
}

/** HTTP status a Retry-After (sekundy nebo HTTP datum) chybové odpovědi providera – do `AiError` */
export function httpErrorInfo(response: Response): { httpStatus: number; retryAfterMs?: number } {
  const header = response.headers.get('retry-after')?.trim()
  if (!header) return { httpStatus: response.status }
  const seconds = Number(header)
  const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header) - Date.now()
  return { httpStatus: response.status, retryAfterMs: Number.isFinite(ms) ? Math.max(0, ms) : undefined }
}
