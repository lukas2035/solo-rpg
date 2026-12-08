/**
 * Vstupní bod AI vrstvy: podle providera zvolené AI kampaně (viz gameAi.ts) volá OpenRouter, Mistral AI nebo Venice AI.
 * Ostatní moduly importují jen odsud, aby na konkrétním providerovi nezávisely.
 */
import { mistralChatCompletion } from './mistral.js'
import { openRouterChatCompletion } from './openRouter.js'
import { veniceChatCompletion } from './venice.js'
import { AiError, type AiProvider, type ChatMessage, type ChatOptions, type ChatResult } from './types.js'
import { NO_USAGE, recordAiRequest } from './usage.js'

export { AiError, type AiProvider, type ChatMessage, type ChatOptions, type ChatResult } from './types.js'



/** Zavolá providera, vrátí text odpovědi a požadavek (i neúspěšný) zapíše do historie AI požadavků. */
export function chatCompletion(provider: AiProvider, messages: ChatMessage[], options: ChatOptions): Promise<string> {
  return chatCompletionWith(provider, messages, options, result => result.content)
}

/**
 * Jako `chatCompletion`, ale odpověď rovnou zpracuje funkcí `process` (parsování, kontrola) a do historie zapíše až
 * výsledek: když `process` vyhodí chybu, požadavek se uloží se stavem `rejected` a s celým textem odpovědi modelu,
 * aby šlo dohledat, co přesně model vrátil (odmítnutí, text v nečekané podobě…). Chyba se pak pošle dál.
 */
export async function chatCompletionWith<T>(provider: AiProvider, messages: ChatMessage[], options: ChatOptions, process: (result: ChatResult) => T | Promise<T>): Promise<T> {
  const started = Date.now()
  const base = {
    provider,
    model: options.model,
    meta: options.meta,
    maxTokens: options.maxTokens,
    promptChars: messages.reduce((sum, m) => sum + m.content.length, 0),
  }
  const describe = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 1000)
  let result: ChatResult
  try {
    result = await callProvider(provider, messages, options)
  } catch (error) {
    recordAiRequest({
      ...base,
      status: 'error',
      error: describe(error),
      durationMs: Date.now() - started,
      usage: (error instanceof AiError ? error.usage : undefined) ?? NO_USAGE,
      responseChars: 0,
      responseText: (error instanceof AiError ? error.responseText : undefined) ?? null,
    })
    throw error
  }
  const record = { ...base, durationMs: Date.now() - started, usage: result.usage, responseChars: result.content.length }
  try {
    const value = await process(result)
    recordAiRequest({ ...record, status: 'ok', error: null, responseText: null })
    return value
  } catch (error) {
    recordAiRequest({ ...record, status: 'rejected', error: describe(error), responseText: result.refusal ? `${result.content}\n\n[refusal] ${result.refusal}` : result.content })
    throw error
  }
}

function callProvider(provider: AiProvider, messages: ChatMessage[], options: ChatOptions): Promise<ChatResult> {
  switch (provider) {
    case 'mistral':
      return mistralChatCompletion(messages, options)
    case 'openrouter':
      return openRouterChatCompletion(messages, options)
    case 'venice':
      return veniceChatCompletion(messages, options)
    case 'elevenlabs':
      return Promise.reject(new AiError(400, 'ElevenLabs je hlasová AI – text negeneruje. V dialogu „Nastavení AI“ (🧠) přiřaď tomuto použití textovou AI.'))
    default: {
      const unknown: never = provider
      throw new AiError(500, `Neznámý AI provider: ${String(unknown)}`)
    }
  }
}
