import path from 'node:path'
import { AI_PROVIDER_DEFS, AI_PROVIDER_IDS, DEFAULT_CORRECTION } from './ai/registry.js'
import type { AiProvider } from './ai/types.js'

/** Připojení jednoho providera: klíč z `.env` a model (výchozí z `.env`, za běhu ho mění AiSettingsStore) */
export interface AiProviderConfig {
  apiKey: string | null
  model: string
  /** Model z `.env` (jinak vestavěný) – platí, dokud ho uživatel v dialogu providerů nepřepíše */
  defaultModel: string
}

export interface Config {
  /** Výchozí složka pro export/zálohu her ve formátu Obsidian vaultu (v1 zde byla primární data) */
  vaultPath: string
  port: number
  /** Připojení k Postgresu (docker-compose.yml v rootu monorepa) */
  databaseUrl: string
  /** Složka s lokálními daty mimo DB (assety) */
  dataDir: string
  /** Nastavení vzhledu FE čtená z `.env` (FE si je bere přes `GET /api/ui-config`) */
  ui: {
    /** Ukazovat v interaktivním pohledu při zvětšování obrázku procenta (UI_SHOW_ZOOM_PERCENT; výchozí false) */
    showZoomPercent: boolean
  }
  /** Nastavení AI vypravěče; `apiKey` null = AI vypnutá (endpoint vrací 503) */
  ai: {
    /**
     * Aktivní provider; `apiKey` a `model` jsou už vyřešené pro něj. Výchozí je AI_PROVIDER z `.env`,
     * za běhu tyto tři hodnoty přepisuje AiSettingsStore (dialog „AI provideři“).
     */
    provider: AiProvider
    apiKey: string | null
    model: string
    /** Všichni provideři (klíč + model) */
    providers: Record<AiProvider, AiProviderConfig>
    /** Jazyková korekce textů od AI (zapíná a nastavuje se v dialogu „Nastavení AI“; ukládá AiSettingsStore) */
    correction: { enabled: boolean; provider: AiProvider; model: string }
    /** Absolutní cesta k souboru se systémovým promptem pro korektora (AI_CORRECTION_PROMPT_PATH) */
    correctionPromptPath: string
    /** Absolutní cesta k souboru s výchozím promptem pro vedení scény */
    promptPath: string
    /** Absolutní cesta k souboru s promptem pro AI shrnutí děje scény */
    summaryPromptPath: string
    /** Absolutní cesta k souboru s promptem pro AI výběr relevantních předchozích scén (kontext vypravěče) */
    contextPromptPath: string
    /** Absolutní cesta k souboru s promptem o kostkách/orákulu a herních pravidlech pod příběhem */
    rulesPromptPath: string
    /** Absolutní cesta k souboru se systémovým promptem pro AI pokračování prózy (režim scény „próza“) */
    prosePromptPath: string
    /** Absolutní cesta k souboru se systémovým promptem pro AI přepracování označeného úseku prózy */
    proseRewritePromptPath: string
    /** Limit délky odpovědi modelu (tokeny) */
    maxTokens: number
    temperature: number
    /** Rozpočet tokenů pro kontext kampaně v promptu (nitě, questy, frakce, lokace, lore, shrnutí scén) – AI_CONTEXT_TOKENS */
    contextTokens: number
    /** Rozpočet tokenů pro přepis scény v promptu (ořezává se od nejstarších záznamů) – AI_TRANSCRIPT_TOKENS */
    transcriptTokens: number
    /** Logovat celý odeslaný prompt a surovou odpověď modelu (AI_DEBUG=1) */
    debug: boolean
  }
}

export function loadConfig(): Config {
  const vaultPath = path.resolve(process.cwd(), process.env.VAULT_PATH ?? '../vault')
  const databaseUrl = process.env.DATABASE_URL?.trim() || 'postgres://solo:solo@localhost:5432/solo_rpg'
  const dataDir = path.resolve(process.cwd(), process.env.DATA_DIR ?? '../data')
  const port = Number(process.env.PORT ?? 3001)
  if (!Number.isInteger(port) || port <= 0) {
    throw new Error(`Neplatný PORT: ${process.env.PORT}`)
  }
  const providerRaw = (process.env.AI_PROVIDER?.trim() || 'openrouter').toLowerCase()
  if (!(AI_PROVIDER_IDS as readonly string[]).includes(providerRaw)) {
    throw new Error(`Neplatný AI_PROVIDER: ${process.env.AI_PROVIDER} (povolené: ${AI_PROVIDER_IDS.join(', ')})`)
  }
  const provider = providerRaw as AiProvider
  const providers = Object.fromEntries(
    AI_PROVIDER_IDS.map(id => {
      const def = AI_PROVIDER_DEFS[id]
      const defaultModel = process.env[def.modelEnv]?.trim() || def.defaultModel
      return [id, { apiKey: process.env[def.apiKeyEnv]?.trim() || null, model: defaultModel, defaultModel }]
    }),
  ) as Record<AiProvider, AiProviderConfig>
  const { apiKey, model } = providers[provider]
  const promptPath = path.resolve(process.cwd(), process.env.AI_PROMPT_PATH ?? 'prompts/scene-prompt.md')
  const summaryPromptPath = path.resolve(process.cwd(), process.env.AI_SUMMARY_PROMPT_PATH ?? 'prompts/scene-summary-prompt.md')
  const contextPromptPath = path.resolve(process.cwd(), process.env.AI_CONTEXT_PROMPT_PATH ?? 'prompts/scene-context-prompt.md')
  const rulesPromptPath = path.resolve(process.cwd(), process.env.AI_RULES_PROMPT_PATH ?? 'prompts/rules-prompt.md')
  const prosePromptPath = path.resolve(process.cwd(), process.env.AI_PROSE_PROMPT_PATH ?? 'prompts/prose-prompt.md')
  const proseRewritePromptPath = path.resolve(process.cwd(), process.env.AI_PROSE_REWRITE_PROMPT_PATH ?? 'prompts/prose-rewrite-prompt.md')
  const correctionPromptPath = path.resolve(process.cwd(), process.env.AI_CORRECTION_PROMPT_PATH ?? 'prompts/correction-prompt.md')
  const correction = { enabled: false, ...DEFAULT_CORRECTION }
  const maxTokens = Number(process.env.AI_MAX_TOKENS ?? 10000)
  const temperature = Number(process.env.AI_TEMPERATURE ?? 0.9)
  const contextTokens = Number(process.env.AI_CONTEXT_TOKENS ?? 12000)
  const transcriptTokens = Number(process.env.AI_TRANSCRIPT_TOKENS ?? 8000)
  const debug = /^(1|true|yes)$/i.test(process.env.AI_DEBUG ?? '')
  const showZoomPercent = /^(1|true|yes)$/i.test(process.env.UI_SHOW_ZOOM_PERCENT?.trim() ?? '')
  return {
    ui: { showZoomPercent },
    vaultPath,
    port,
    databaseUrl,
    dataDir,
    ai: { provider, apiKey, model, providers, correction, correctionPromptPath, promptPath, summaryPromptPath, contextPromptPath, rulesPromptPath, prosePromptPath, proseRewritePromptPath, maxTokens, temperature, contextTokens, transcriptTokens, debug },
  }
}
