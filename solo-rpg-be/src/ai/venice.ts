/**
 * Minimální klient Venice AI Chat Completions API (https://api.venice.ai/api/v1, kompatibilní s OpenAI); bez streamování.
 * Venice navíc přijímá `venice_parameters` – vypínáme jeho vlastní systémový prompt (vypravěče řídí jen prompty aplikace)
 * a u modelů s uvažováním necháváme odstranit bloky `<think>`, aby se nedostaly do textu příběhu.
 */
import { AI_PROVIDER_DEFS } from './registry.js'
import { AiError, emptyResponseMessage, httpErrorInfo, type ChatMessage, type ChatOptions, type ChatResult } from './types.js'
import { parseUsage } from './usage.js'

interface VeniceChatResponse {
  choices?: { message?: { content?: string | null; refusal?: string | null }; finish_reason?: string | null }[]
  /** Venice vrací chybu jako řetězec, nebo zabalenou v objektu; podrobnosti validace bývají v `details` */
  error?: { message?: string } | string
  message?: string
  details?: unknown
}

function describeError(data: VeniceChatResponse | null, fallback: string): string {
  if (!data) return fallback
  const message = typeof data.error === 'string' ? data.error : (data.error?.message ?? data.message)
  if (!message) return fallback
  return data.details !== undefined ? `${message}: ${typeof data.details === 'string' ? data.details : JSON.stringify(data.details)}` : message
}

export async function veniceChatCompletion(messages: ChatMessage[], options: ChatOptions): Promise<ChatResult> {
  const response = await fetch(`${AI_PROVIDER_DEFS.venice.baseUrl}/chat/completions`, {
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
      venice_parameters: { include_venice_system_prompt: false, strip_thinking_response: true },
    }),
    signal: AbortSignal.timeout(options.timeoutMs ?? 120_000),
  })

  const text = await response.text()
  let data: VeniceChatResponse | null = null
  try {
    data = JSON.parse(text) as VeniceChatResponse
  } catch {
    // tělo není JSON – ošetří se níže
  }
  if (!response.ok) {
    const detail = data ? describeError(data, text) : text
    throw new AiError(502, `Venice AI odpověděl HTTP ${response.status}: ${detail.slice(0, 500)}`, { responseText: text, ...httpErrorInfo(response) })
  }
  const usage = parseUsage(data)
  const choice = data?.choices?.[0]
  const content = choice?.message?.content
  if (typeof content !== 'string' || !content.trim()) {
    throw new AiError(502, describeError(data, emptyResponseMessage('Venice AI', choice?.finish_reason, usage, options.maxTokens)), { usage, responseText: text })
  }
  return { content, usage, finishReason: choice?.finish_reason ?? null, refusal: choice?.message?.refusal?.trim() || null }
}
