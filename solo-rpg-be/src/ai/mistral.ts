/**
 * Minimální klient Mistral AI Chat Completions API (https://api.mistral.ai/v1/chat/completions).
 * Formát požadavku i odpovědi je kompatibilní s OpenAI; bez streamování.
 */
import { AI_PROVIDER_DEFS } from './registry.js'
import { AiError, emptyResponseMessage, httpErrorInfo, type ChatMessage, type ChatOptions, type ChatResult } from './types.js'
import { parseUsage } from './usage.js'

interface MistralChatResponse {
  choices?: { message?: { content?: string | null; refusal?: string | null }; finish_reason?: string | null }[]
  /** Mistral vrací chybu buď jako `message` na nejvyšší úrovni, zabalenou v `error`, nebo (422) jako `detail` */
  message?: string
  error?: { message?: string } | string
  detail?: unknown
}

function describeError(data: MistralChatResponse | null, fallback: string): string {
  if (!data) return fallback
  if (typeof data.error === 'string') return data.error
  const message = data.error?.message ?? data.message
  if (message) return message
  if (data.detail !== undefined) return typeof data.detail === 'string' ? data.detail : JSON.stringify(data.detail)
  return fallback
}

export async function mistralChatCompletion(messages: ChatMessage[], options: ChatOptions): Promise<ChatResult> {
  const response = await fetch(`${AI_PROVIDER_DEFS.mistral.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${options.apiKey}`,
      'content-type': 'application/json',
      accept: 'application/json',
    },
    body: JSON.stringify({
      model: options.model,
      messages,
      max_tokens: options.maxTokens,
      temperature: options.temperature,
    }),
    signal: AbortSignal.timeout(options.timeoutMs ?? 120_000),
  })

  const text = await response.text()
  let data: MistralChatResponse | null = null
  try {
    data = JSON.parse(text) as MistralChatResponse
  } catch {
    // tělo není JSON – ošetří se níže
  }
  if (!response.ok) {
    const detail = data ? describeError(data, text) : text
    throw new AiError(502, `Mistral AI odpověděl HTTP ${response.status}: ${detail.slice(0, 500)}`, { responseText: text, ...httpErrorInfo(response) })
  }
  const usage = parseUsage(data)
  const choice = data?.choices?.[0]
  const content = choice?.message?.content
  if (typeof content !== 'string' || !content.trim()) {
    throw new AiError(502, describeError(data, emptyResponseMessage('Mistral AI', choice?.finish_reason, usage, options.maxTokens)), { usage, responseText: text })
  }
  return { content, usage, finishReason: choice?.finish_reason ?? null, refusal: choice?.message?.refusal?.trim() || null }
}
