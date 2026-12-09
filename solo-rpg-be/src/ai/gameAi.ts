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
 * AI pro textové použití modulu (`moduleUsage['<moduleId>:<key>']`, docs/ARCHITECTURE_MODULES.md §7); nepřiřazené
 * použití (nebo přiřazení na neexistující či hlasovou AI) = AI přiřazená použití jádra `fallback`.
 */
export function resolveModuleAi(config: Config, aiConfig: GameAiConfig, usageId: string, fallback: AiUsage): ResolvedAi {
  const ai = aiConfig.ais.find(a => a.id === aiConfig.moduleUsage[usageId] && aiKindOf(a) === 'text')
  if (!ai) return resolveGameAi(config, aiConfig, fallback)
  return { name: ai.name, provider: ai.provider, model: ai.model, apiKey: config.ai.providers[ai.provider].apiKey }
}

/** Hlasová AI vybraná pro jedno použití, připravená k volání */
export interface ResolvedSpeechAi extends ResolvedAi {
  apiKey: string
  voiceId: string
}

/**
 * AI pro hlasové použití modulu: přiřazená hlasová AI, jinak první hlasová AI kampaně. Kampaň bez hlasové AI nebo
 * AI bez klíče providera → AiError 503 s hláškou pro hráče.
 */
export function requireModuleSpeechAi(config: Config, aiConfig: GameAiConfig, usageId: string, preferredAiId?: string): ResolvedSpeechAi {
  const speechAis = aiConfig.ais.filter(a => aiKindOf(a) === 'speech' && a.voice)
  const ai = (preferredAiId ? speechAis.find(a => a.id === preferredAiId) : undefined)
    ?? speechAis.find(a => a.id === aiConfig.moduleUsage[usageId]) ?? speechAis[0]
  if (!ai?.voice) throw new AiError(503, 'Kampaň nemá žádnou hlasovou AI. Přidej ji v dialogu „Nastavení AI“ (🧠) v záložce AI.')
  const resolved: ResolvedAi = { name: ai.name, provider: ai.provider, model: ai.model, apiKey: config.ai.providers[ai.provider].apiKey }
  if (!resolved.apiKey) throw new AiError(503, missingKeyMessage(resolved))
  return { ...resolved, apiKey: resolved.apiKey, voiceId: ai.voice.id }
}

/** Jako `resolveModuleAi`, ale bez klíče vyhodí 503 se stejnou hláškou jako jádro */
export function requireModuleAi(config: Config, aiConfig: GameAiConfig, usageId: string, fallback: AiUsage): ResolvedAi & { apiKey: string } {
  const ai = resolveModuleAi(config, aiConfig, usageId, fallback)
  if (!ai.apiKey) throw new AiError(503, missingKeyMessage(ai))
  return { ...ai, apiKey: ai.apiKey }
}

