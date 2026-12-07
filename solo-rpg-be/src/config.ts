import path from 'node:path'
import type { CorrectionMode } from '@solo-rpg/shared'
import { AI_PROVIDER_DEFS, AI_PROVIDER_IDS } from './ai/registry.js'
import type { AiProvider } from './ai/types.js'
import { DEFAULT_DATABASE_URL } from './databaseUrl.js'

/** Připojení jednoho providera: klíč z `.env` a model předvyplněný u nové AI s tímto providerem */
export interface AiProviderConfig {
  apiKey: string | null
  /** Model z `.env` (`<PROVIDER>_MODEL`), jinak vestavěný */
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
  /** Nastavení AI; který provider a model se k čemu použije, určují AI kampaně (`GameAiConfig`, dialog „Nastavení AI“) */
  ai: {
    /** Všichni provideři (klíč z `.env` + předvyplněný model); provider bez klíče nejde použít (503) */
    providers: Record<AiProvider, AiProviderConfig>
    /** Absolutní cesta k souboru se systémovým promptem pro korektora (AI_CORRECTION_PROMPT_PATH) */
    correctionPromptPath: string
    /**
     * Absolutní cesty k promptům ruční korekce celé scény podle druhu korekce kampaně (`CampaignPreferences.correctionMode`):
     * `language` = `correctionPromptPath`, `narrative` = AI_CORRECTION_NARRATIVE_PROMPT_PATH, `rewrite` = AI_CORRECTION_REWRITE_PROMPT_PATH
     */
    correctionModePromptPaths: Record<CorrectionMode, string>
    /** Úroveň uvažování korektora při literární revizi (`rewrite`) – AI_CORRECTION_REWRITE_REASONING_EFFORT; null = neposílá se */
    correctionRewriteReasoningEffort: string | null
    /** Absolutní cesta k souboru s výchozím promptem pro vedení scény */
    promptPath: string
    /** Absolutní cesta k souboru s promptem pro AI shrnutí děje scény */
    summaryPromptPath: string
    /** Absolutní cesta k souboru s promptem o kostkách/orákulu a herních pravidlech pod příběhem */
    rulesPromptPath: string
    /** Absolutní cesta k souboru se systémovým promptem pro AI pokračování prózy (režim scény „próza“) */
    prosePromptPath: string
    /** Absolutní cesta k souboru se systémovým promptem pro AI přepracování označeného úseku prózy */
    proseRewritePromptPath: string
    /** Absolutní cesta k souboru se systémovým promptem pro přípravu promptu obrázku (Midjourney) – AI_IMAGE_PROMPT_PATH */
    imagePromptPath: string
    /** Limit délky odpovědi modelu (tokeny) */
    maxTokens: number
    temperature: number
    /** Rozpočet tokenů pro kontext kampaně v promptu (nitě, questy, frakce, lokace, lore, shrnutí scén) – AI_CONTEXT_TOKENS */
    contextTokens: number
    /** Rozpočet tokenů pro přepis scény v promptu (ořezává se od nejstarších záznamů) – AI_TRANSCRIPT_TOKENS */
    transcriptTokens: number
    /** Kolik nejnovějších běhů generátorů se v kampani drží (starší se po každém běhu mažou) – AI_GENERATION_RUNS_KEPT */
    generationRunsKept: number
    /** Logovat celý odeslaný prompt a surovou odpověď modelu (AI_DEBUG=1) */
    debug: boolean
  }
}

export function loadConfig(): Config {
  const vaultPath = path.resolve(process.cwd(), process.env.VAULT_PATH ?? '../vault')
  const databaseUrl = process.env.DATABASE_URL?.trim() || DEFAULT_DATABASE_URL
  const dataDir = path.resolve(process.cwd(), process.env.DATA_DIR ?? '../data')
  const port = Number(process.env.PORT ?? 3001)
  if (!Number.isInteger(port) || port <= 0) {
    throw new Error(`Neplatný PORT: ${process.env.PORT}`)
  }
  const providers = Object.fromEntries(
    AI_PROVIDER_IDS.map(id => {
      const def = AI_PROVIDER_DEFS[id]
      return [id, { apiKey: process.env[def.apiKeyEnv]?.trim() || null, defaultModel: process.env[def.modelEnv]?.trim() || def.defaultModel }]
    }),
  ) as Record<AiProvider, AiProviderConfig>
  const promptPath = path.resolve(process.cwd(), process.env.AI_PROMPT_PATH ?? 'prompts/scene-prompt.md')
  const summaryPromptPath = path.resolve(process.cwd(), process.env.AI_SUMMARY_PROMPT_PATH ?? 'prompts/scene-summary-prompt.md')
  const rulesPromptPath = path.resolve(process.cwd(), process.env.AI_RULES_PROMPT_PATH ?? 'prompts/rules-prompt.md')
  const prosePromptPath = path.resolve(process.cwd(), process.env.AI_PROSE_PROMPT_PATH ?? 'prompts/prose-prompt.md')
  const proseRewritePromptPath = path.resolve(process.cwd(), process.env.AI_PROSE_REWRITE_PROMPT_PATH ?? 'prompts/prose-rewrite-prompt.md')
  const imagePromptPath = path.resolve(process.cwd(), process.env.AI_IMAGE_PROMPT_PATH ?? 'prompts/image-prompt.md')
  const correctionPromptPath = path.resolve(process.cwd(), process.env.AI_CORRECTION_PROMPT_PATH ?? 'prompts/correction-prompt.md')
  const correctionModePromptPaths: Record<CorrectionMode, string> = {
    language: correctionPromptPath,
    narrative: path.resolve(process.cwd(), process.env.AI_CORRECTION_NARRATIVE_PROMPT_PATH ?? 'prompts/correction-narrative-prompt.md'),
    rewrite: path.resolve(process.cwd(), process.env.AI_CORRECTION_REWRITE_PROMPT_PATH ?? 'prompts/correction-rewrite-prompt.md'),
  }
  const correctionRewriteReasoningEffort = process.env.AI_CORRECTION_REWRITE_REASONING_EFFORT?.trim().toLowerCase() || null
  const maxTokens = Number(process.env.AI_MAX_TOKENS ?? 10000)
  const temperature = Number(process.env.AI_TEMPERATURE ?? 0.9)
  const contextTokens = Number(process.env.AI_CONTEXT_TOKENS ?? 12000)
  const transcriptTokens = Number(process.env.AI_TRANSCRIPT_TOKENS ?? 8000)
  const generationRunsKept = Number(process.env.AI_GENERATION_RUNS_KEPT ?? 200)
  if (!Number.isInteger(generationRunsKept) || generationRunsKept < 1) {
    throw new Error(`Neplatný AI_GENERATION_RUNS_KEPT: ${process.env.AI_GENERATION_RUNS_KEPT}`)
  }
  const debug = /^(1|true|yes)$/i.test(process.env.AI_DEBUG ?? '')
  const showZoomPercent = /^(1|true|yes)$/i.test(process.env.UI_SHOW_ZOOM_PERCENT?.trim() ?? '')
  return {
    ui: { showZoomPercent },
    vaultPath,
    port,
    databaseUrl,
    dataDir,
    ai: { providers, correctionPromptPath, correctionModePromptPaths, correctionRewriteReasoningEffort, promptPath, summaryPromptPath, rulesPromptPath, prosePromptPath, proseRewritePromptPath, imagePromptPath, maxTokens, temperature, contextTokens, transcriptTokens, generationRunsKept, debug },
  }
}
