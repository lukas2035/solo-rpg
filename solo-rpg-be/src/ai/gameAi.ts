/**
 * AI kampaně: každá kampaň má vlastní seznam pojmenovaných „AI“ (provider + model) a přiřazení, která AI se používá
 * k čemu (`GameAiConfig`, dialog „Nastavení AI“). Tady se z něj pro konkrétní použití vybere provider, model a klíč.
 */
import { aiKindOf, type AiUsage, type GameAi, type GameAiConfig } from '@solo-rpg/shared'
import type { Config } from '../config.js'
import { AI_PROVIDER_DEFS } from './registry.js'
import { AiError, type AiProvider } from './types.js'

/** AI vybraná pro jedno použití, připravená k volání */
export interface ResolvedAi {
  /** Jméno AI v kampani (do hlášek a logů) */
  name: string
  provider: AiProvider
  model: string
  /** Klíč providera z `.env`; null = chybí */
  apiKey: string | null
}

/** AI přiřazená danému použití; kdyby přiřazení mířilo na neexistující AI, vezme se první textová AI v seznamu */
export function resolveGameAi(config: Config, aiConfig: GameAiConfig, usage: AiUsage): ResolvedAi {
  const ai: GameAi = aiConfig.ais.find(a => a.id === aiConfig.usage[usage]) ?? aiConfig.ais.find(a => aiKindOf(a) === 'text') ?? aiConfig.ais[0]
  return { name: ai.name, provider: ai.provider, model: ai.model, apiKey: config.ai.providers[ai.provider].apiKey }
}

/** Hláška pro uživatele, když AI nemá klíč svého providera */
export function missingKeyMessage(ai: ResolvedAi): string {
  const def = AI_PROVIDER_DEFS[ai.provider]
  return `AI „${ai.name}“ používá providera ${def.label}, ale chybí jeho klíč. Doplň ${def.apiKeyEnv} do solo-rpg-be/.env a restartuj server, nebo v dialogu „Nastavení AI“ (🧠) zvol pro toto použití jinou AI.`
}

/** Jako `resolveGameAi`, ale bez klíče vyhodí 503 – pro použití, bez kterých požadavek nemá smysl */
export function requireGameAi(config: Config, aiConfig: GameAiConfig, usage: AiUsage): ResolvedAi & { apiKey: string } {
  const ai = resolveGameAi(config, aiConfig, usage)
  if (!ai.apiKey) throw new AiError(503, missingKeyMessage(ai))
  return { ...ai, apiKey: ai.apiKey }
}

/** Popis AI do logu: `Necenzurovaná AI (Venice AI / model)` */
export function describeAi(ai: ResolvedAi): string {
  return `${ai.name} (${AI_PROVIDER_DEFS[ai.provider].label} / ${ai.model})`
}

/**
 * AI pro použití modulu (`moduleUsage['<moduleId>:<key>']`, docs/ARCHITECTURE_MODULES.md §7); nepřiřazené použití
 * (nebo přiřazení na neexistující AI) = AI přiřazená použití jádra `fallback`.
 */
export function resolveModuleAi(config: Config, aiConfig: GameAiConfig, usageId: string, fallback: AiUsage): ResolvedAi {
  const ai = aiConfig.ais.find(a => a.id === aiConfig.moduleUsage[usageId])
  if (!ai) return resolveGameAi(config, aiConfig, fallback)
  return { name: ai.name, provider: ai.provider, model: ai.model, apiKey: config.ai.providers[ai.provider].apiKey }
}

/** Jako `resolveModuleAi`, ale bez klíče vyhodí 503 se stejnou hláškou jako jádro */
export function requireModuleAi(config: Config, aiConfig: GameAiConfig, usageId: string, fallback: AiUsage): ResolvedAi & { apiKey: string } {
  const ai = resolveModuleAi(config, aiConfig, usageId, fallback)
  if (!ai.apiKey) throw new AiError(503, missingKeyMessage(ai))
  return { ...ai, apiKey: ai.apiKey }
}

