/**
 * Katalog modelů providera (`GET <baseUrl>/models`, formát kompatibilní s OpenAI: `{ data: [{ id, … }] }`).
 * Slouží jen jako nápověda při výběru modelu v dialogu „AI provideři“ – model lze zadat i ručně.
 */
import type { AiModelInfo } from '@solo-rpg/shared'
import type { AiProviderDef } from './registry.js'
import { listElevenLabsModels } from './elevenLabs.js'
import { AiError } from './types.js'

interface RawModel {
  id?: unknown
  name?: unknown
  /** Venice AI: `text` / `image` / `tts`… (do chatu patří jen `text`) */
  type?: unknown
  /** OpenRouter, Venice AI */
  context_length?: unknown
  /** Mistral AI */
  max_context_length?: unknown
  capabilities?: { completion_chat?: unknown }
  /** Venice AI: lidský název modelu */
  model_spec?: { name?: unknown }
}

/** Převede odpověď providera na seznam modelů použitelných pro chat (bez duplicit, seřazený podle id) */
export function parseModelList(payload: unknown): AiModelInfo[] {
  const data = Array.isArray(payload) ? payload : (payload as { data?: unknown } | null)?.data
  if (!Array.isArray(data)) return []
  const byId = new Map<string, AiModelInfo>()
  for (const raw of data as RawModel[]) {
    if (!raw || typeof raw.id !== 'string' || !raw.id.trim()) continue
    // Mistral vrací i modely bez chatu (embeddingy, OCR, moderace)
    if (raw.capabilities && raw.capabilities.completion_chat === false) continue
    if (raw.capabilities && raw.capabilities.completion_chat === false) continue
    if (typeof raw.type === 'string' && raw.type !== 'text') continue
    const context = typeof raw.context_length === 'number' ? raw.context_length : typeof raw.max_context_length === 'number' ? raw.max_context_length : null
    const name = [raw.name, raw.model_spec?.name].find((n): n is string => typeof n === 'string' && n.trim() !== '') ?? raw.id
    byId.set(raw.id, { id: raw.id, name, contextLength: context })
  }
  return [...byId.values()].sort((a, b) => a.id.localeCompare(b.id))
}

export async function listProviderModels(def: AiProviderDef, apiKey: string | null): Promise<AiModelInfo[]> {
  if (!apiKey && !def.publicModelList) {
    throw new AiError(503, `Seznam modelů providera ${def.label} nejde načíst bez API klíče – doplň ${def.apiKeyEnv} do solo-rpg-be/.env a restartuj server. Model můžeš zadat i ručně.`)
  }
  if (def.id === 'elevenlabs' && apiKey) return listElevenLabsModels(apiKey)
  let response: Response
  try {
    response = await fetch(`${def.baseUrl}/models`, {
      headers: { accept: 'application/json', ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
      signal: AbortSignal.timeout(20_000),
    })
  } catch (error) {
    throw new AiError(502, `Seznam modelů providera ${def.label} se nepodařilo načíst: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (!response.ok) throw new AiError(502, `${def.label} odpověděl na dotaz na seznam modelů HTTP ${response.status}.`)
  const models = parseModelList(await response.json().catch(() => null))
  if (models.length === 0) throw new AiError(502, `${def.label} vrátil prázdný seznam modelů.`)
  return models
}
