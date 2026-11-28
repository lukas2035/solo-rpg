/**
 * Seznam AI providerů daný natvrdo: připojení (adresa API, env proměnné) a výchozí model.
 * Za běhu se mění jen model a aktivní provider (viz settings.ts); nový provider = nový záznam zde + klient.
 */
import { AiProviderIdSchema } from '@solo-rpg/shared'
import type { AiProvider } from './types.js'

export interface AiProviderDef {
  id: AiProvider
  label: string
  description: string
  /** Kořen API kompatibilního s OpenAI (`/chat/completions`, `/models`) */
  baseUrl: string
  /** Env proměnná s API klíčem */
  apiKeyEnv: string
  /** Env proměnná s výchozím modelem */
  modelEnv: string
  /** Vestavěný výchozí model (id v katalogu providera), když není v `.env` */
  defaultModel: string
  /** Stránka s katalogem modelů */
  modelsUrl: string
  /** Seznam modelů (`GET /models`) jde načíst i bez API klíče */
  publicModelList: boolean
}

export const AI_PROVIDER_IDS: readonly AiProvider[] = AiProviderIdSchema.options

/** Výchozí korektor textů od AI: GPT přes OpenRouter (pro čistou jazykovou úpravu se osvědčil i u explicitního obsahu) */
export const DEFAULT_CORRECTION: { provider: AiProvider; model: string } = { provider: 'openrouter', model: 'openai/gpt-6.2-sol' }

export const AI_PROVIDER_DEFS: Record<AiProvider, AiProviderDef> = {
  openrouter: {
    id: 'openrouter',
    label: 'OpenRouter',
    description: 'Brána k modelům mnoha výrobců přes jedno API a jeden klíč – včetně necenzurovaných modelů.',
    baseUrl: 'https://openrouter.ai/api/v1',
    apiKeyEnv: 'OPENROUTER_API_KEY',
    modelEnv: 'OPENROUTER_MODEL',
    defaultModel: 'mistralai/mistral-medium-3-5',
    modelsUrl: 'https://openrouter.ai/models',
    publicModelList: true,
  },
  mistral: {
    id: 'mistral',
    label: 'Mistral AI',
    description: 'Přímé API Mistral AI (La Plateforme) – modely Mistral bez prostředníka.',
    baseUrl: 'https://api.mistral.ai/v1',
    apiKeyEnv: 'MISTRAL_API_KEY',
    modelEnv: 'MISTRAL_MODEL',
    defaultModel: 'mistral-medium-latest',
    modelsUrl: 'https://docs.mistral.ai/getting-started/models/models_overview/',
    publicModelList: false,
  },
  venice: {
    id: 'venice',
    label: 'Venice AI',
    description: 'Venice AI – soukromé API s necenzurovanými modely (Venice Uncensored a další); primární zdroj pro obsah pro dospělé.',
    baseUrl: 'https://api.venice.ai/api/v1',
    apiKeyEnv: 'VENICE_API_KEY',
    modelEnv: 'VENICE_MODEL',
    defaultModel: 'venice-uncensored-1-2',
    modelsUrl: 'https://venice.ai/settings/api/models',
    publicModelList: true,
  },
}
