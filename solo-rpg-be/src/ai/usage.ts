/**
 * Spotřeba požadavku z odpovědi providera (formát OpenAI `usage`) a zápis požadavků do historie.
 * Cenu posílá OpenRouter jako `usage.cost` a Venice AI jako `cost.usd` na nejvyšší úrovni; Mistral AI ji neposílá.
 */
import type { AiProvider, ChatMeta, ChatUsage } from './types.js'

export const NO_USAGE: ChatUsage = { promptTokens: null, completionTokens: null, reasoningTokens: null, costUsd: null }

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null)

interface RawResponse {
  usage?: {
    prompt_tokens?: unknown
    completion_tokens?: unknown
    cost?: unknown
    completion_tokens_details?: { reasoning_tokens?: unknown } | null
  } | null
  cost?: { usd?: unknown } | null
}

export function parseUsage(data: unknown): ChatUsage {
  if (!data || typeof data !== 'object') return NO_USAGE
  const { usage, cost } = data as RawResponse
  return {
    promptTokens: num(usage?.prompt_tokens),
    completionTokens: num(usage?.completion_tokens),
    reasoningTokens: num(usage?.completion_tokens_details?.reasoning_tokens),
    costUsd: num(usage?.cost) ?? num(cost?.usd),
  }
}

/** Jeden požadavek na AI k zápisu do historie */
export interface AiRequestRecord {
  provider: AiProvider
  model: string
  meta: ChatMeta | undefined
  /** `error` = požadavek selhal (síť, chyba providera); `rejected` = odpověď přišla, ale nešla použít (odmítnutí, nečekaná podoba) */
  status: 'ok' | 'error' | 'rejected'
  error: string | null
  durationMs: number
  usage: ChatUsage
  maxTokens: number
  promptChars: number
  responseChars: number
  /** Celá odpověď providera / modelu u neúspěšného požadavku; u úspěšného null (text se neukládá) */
  responseText: string | null
}

type Recorder = (record: AiRequestRecord) => void

let recorder: Recorder | null = null

/** Nastaví, kam se požadavky zapisují (server: tabulka `ai_requests`); null = nezapisovat */
export function setAiRequestRecorder(next: Recorder | null): void {
  recorder = next
}

/** Zápis do historie nesmí nikdy shodit samotný požadavek */
export function recordAiRequest(record: AiRequestRecord): void {
  try {
    recorder?.(record)
  } catch {
    // historie je jen doplněk
  }
}
