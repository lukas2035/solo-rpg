/**
 * Minimální klient OpenRouter Chat Completions API (kompatibilní s OpenAI formátem).
 * Bez streamování – odpověď se vrací celá, FE zatím zobrazuje jen indikátor „AI píše…“.
 */
import { AI_PROVIDER_DEFS } from './registry.js'
import { AiError, emptyResponseMessage, httpErrorInfo, type ChatMessage, type ChatOptions, type ChatResult } from './types.js'
import { parseUsage } from './usage.js'

interface ChatCompletionResponse {
  choices?: { message?: { content?: string | null; refusal?: string | null }; finish_reason?: string | null }[]
  error?: { message?: string; metadata?: { raw?: string; provider_name?: string } }
}

/** OpenRouter u chyb providera vrací obecné "Provider returned error" – skutečný důvod je v metadata.raw. */
function describeError(data: ChatCompletionResponse | null, fallback: string): string {
  const err = data?.error
  if (!err) return fallback
  const message = err.message ?? fallback
  const raw = err.metadata?.raw?.trim()
  if (!raw) return message
  const provider = err.metadata?.provider_name
  return provider ? `${message} (${provider}): ${raw}` : `${message}: ${raw}`
}

export async function openRouterChatCompletion(messages: ChatMessage[], options: ChatOptions): Promise<ChatResult> {
  const response = await fetch(`${AI_PROVIDER_DEFS.openrouter.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${options.apiKey}`,
      'content-type': 'application/json',
      // Nepovinné hlavičky pro statistiky OpenRouteru
      'http-referer': 'http://localhost:5173',
      'x-title': 'Solo RPG',
    },
    body: JSON.stringify({
      model: options.model,
      messages,
      max_tokens: options.maxTokens,
      temperature: options.temperature,
      ...(options.reasoningEffort ? { reasoning: { effort: options.reasoningEffort } } : {}),
    }),
    signal: AbortSignal.timeout(options.timeoutMs ?? 120_000),
  })

  const text = await response.text()
  let data: ChatCompletionResponse | null = null
  try {
    data = JSON.parse(text) as ChatCompletionResponse
  } catch {
    // tělo není JSON – ošetří se níže
  }
  if (!response.ok) {
    throw new AiError(502, describeError(data, `OpenRouter odpověděl HTTP ${response.status}.`), { responseText: text, ...httpErrorInfo(response) })
  }
  const usage = parseUsage(data)
  const choice = data?.choices?.[0]
  const content = choice?.message?.content
  if (typeof content !== 'string' || !content.trim()) {
    throw new AiError(502, describeError(data, emptyResponseMessage('OpenRouter', choice?.finish_reason, usage, options.maxTokens)), { usage, responseText: text })
  }
  return { content, usage, finishReason: choice?.finish_reason ?? null, refusal: choice?.message?.refusal?.trim() || null }
}
