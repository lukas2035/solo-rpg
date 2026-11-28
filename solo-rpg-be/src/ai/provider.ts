/**
 * Vstupní bod AI vrstvy: podle aktivního providera (config.ai.provider) volá OpenRouter, Mistral AI nebo Venice AI.
 * Ostatní moduly importují jen odsud, aby na konkrétním providerovi nezávisely.
 */
import type { Config } from '../config.js'
import { mistralChatCompletion } from './mistral.js'
import { openRouterChatCompletion } from './openRouter.js'
import { AI_PROVIDER_DEFS } from './registry.js'
import { veniceChatCompletion } from './venice.js'
import { AiError, type AiProvider, type ChatMessage, type ChatOptions, type ChatResult } from './types.js'
import { NO_USAGE, recordAiRequest } from './usage.js'

export { AiError, type AiProvider, type ChatMessage, type ChatOptions, type ChatResult } from './types.js'

/** Lidský název providera do chybových hlášek a logů */
export const PROVIDER_LABEL: Record<AiProvider, string> = {
  openrouter: AI_PROVIDER_DEFS.openrouter.label,
  mistral: AI_PROVIDER_DEFS.mistral.label,
  venice: AI_PROVIDER_DEFS.venice.label,
}

/** Název env proměnné s API klíčem daného providera */
export const PROVIDER_API_KEY_ENV: Record<AiProvider, string> = {
  openrouter: AI_PROVIDER_DEFS.openrouter.apiKeyEnv,
  mistral: AI_PROVIDER_DEFS.mistral.apiKeyEnv,
  venice: AI_PROVIDER_DEFS.venice.apiKeyEnv,
}

/** Vyhodí 503, pokud pro zvoleného providera chybí API klíč; jinak vrátí klíč. */
export function requireApiKey(config: Config): string {
  if (!config.ai.apiKey) {
    throw new AiError(503, `AI není nakonfigurovaná – aktivní provider je ${PROVIDER_LABEL[config.ai.provider]}, ale chybí jeho klíč. Doplň ${PROVIDER_API_KEY_ENV[config.ai.provider]} do solo-rpg-be/.env a restartuj server, nebo v dialogu „Nastavení AI“ (🧠) zvol jiného providera.`)
  }
  return config.ai.apiKey
}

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
    default: {
      const unknown: never = provider
      throw new AiError(500, `Neznámý AI provider: ${String(unknown)}`)
    }
  }
}
