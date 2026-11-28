/**
 * Nastavení AI měnitelné za běhu (dialog „Nastavení AI“): aktivní provider, model každého providera a jazyková korekce.
 * Výchozí hodnoty jsou z `.env`; co uživatel změní, se ukládá do `DATA_DIR/ai-settings.json` a má přednost.
 * Platné hodnoty se propisují do `config.ai` (provider / apiKey / model), odkud je čtou všechny AI funkce.
 */
import path from 'node:path'
import { z } from 'zod'
import { AiProviderIdSchema, type AiSettings, type AiSettingsUpdate } from '@solo-rpg/shared'
import type { Config } from '../config.js'
import { ensureDir, readTextIfExists, writeFileAtomic } from '../vault/fsUtils.js'
import { AI_PROVIDER_DEFS, AI_PROVIDER_IDS, DEFAULT_CORRECTION } from './registry.js'
import type { AiProvider } from './types.js'

/** Obsah souboru – jen to, co se liší od výchozích hodnot z `.env` */
const OverridesSchema = z.object({
  activeProvider: AiProviderIdSchema.optional(),
  models: z.partialRecord(AiProviderIdSchema, z.string().trim().min(1)).optional(),
  /** Jazyková korekce – jen hodnoty odlišné od výchozích (vypnuto, výchozí korektor) */
  correction: z.object({ enabled: z.boolean(), provider: AiProviderIdSchema, model: z.string().trim().min(1) }).partial().optional(),
})
type Overrides = z.infer<typeof OverridesSchema>

export const AI_SETTINGS_FILE = 'ai-settings.json'

export class AiSettingsStore {
  private readonly envProvider: AiProvider
  private overrides: Overrides = {}

  private constructor(
    private readonly config: Config,
    private readonly filePath: string,
  ) {
    this.envProvider = config.ai.provider
  }

  /** Načte uložené nastavení a propíše ho do `config.ai`; poškozený soubor se ignoruje (platí `.env`) */
  static async load(config: Config, dataDir: string = config.dataDir): Promise<AiSettingsStore> {
    const store = new AiSettingsStore(config, path.join(dataDir, AI_SETTINGS_FILE))
    const text = await readTextIfExists(store.filePath)
    if (text) {
      try {
        store.overrides = OverridesSchema.parse(JSON.parse(text))
      } catch {
        store.overrides = {}
      }
    }
    store.apply()
    return store
  }

  get(): AiSettings {
    return {
      activeProvider: this.config.ai.provider,
      providers: AI_PROVIDER_IDS.map(id => {
        const def = AI_PROVIDER_DEFS[id]
        const current = this.config.ai.providers[id]
        return {
          id,
          label: def.label,
          description: def.description,
          baseUrl: def.baseUrl,
          apiKeyEnv: def.apiKeyEnv,
          hasApiKey: current.apiKey !== null,
          model: current.model,
          defaultModel: current.defaultModel,
          modelsUrl: def.modelsUrl,
        }
      }),
      correction: { ...this.config.ai.correction },
      defaultCorrection: { ...DEFAULT_CORRECTION },
    }
  }

  async update(patch: AiSettingsUpdate): Promise<AiSettings> {
    const models = { ...this.overrides.models }
    for (const id of AI_PROVIDER_IDS) {
      const value = patch.models?.[id]
      if (value === undefined) continue
      // Prázdný nebo výchozí model se neukládá – dál pak platí hodnota z `.env`
      if (!value.trim() || value.trim() === this.config.ai.providers[id].defaultModel) delete models[id]
      else models[id] = value.trim()
    }
    const activeProvider = patch.activeProvider ?? this.overrides.activeProvider
    // Korekce: sloučit s dosavadním stavem; prázdný model = výchozí; ukládají se jen odchylky od výchozích hodnot
    const merged = { ...this.config.ai.correction, ...patch.correction }
    if (!merged.model.trim()) merged.model = DEFAULT_CORRECTION.model
    const correction = {
      ...(merged.enabled ? { enabled: true } : {}),
      ...(merged.provider !== DEFAULT_CORRECTION.provider ? { provider: merged.provider } : {}),
      ...(merged.model.trim() !== DEFAULT_CORRECTION.model ? { model: merged.model.trim() } : {}),
    }
    this.overrides = {
      ...(activeProvider && activeProvider !== this.envProvider ? { activeProvider } : {}),
      ...(Object.keys(models).length ? { models } : {}),
      ...(Object.keys(correction).length ? { correction } : {}),
    }
    await ensureDir(path.dirname(this.filePath))
    await writeFileAtomic(this.filePath, `${JSON.stringify(this.overrides, null, 2)}\n`)
    this.apply()
    return this.get()
  }

  private apply(): void {
    const ai = this.config.ai
    for (const id of AI_PROVIDER_IDS) {
      ai.providers[id].model = this.overrides.models?.[id] ?? ai.providers[id].defaultModel
    }
    ai.provider = this.overrides.activeProvider ?? this.envProvider
    ai.apiKey = ai.providers[ai.provider].apiKey
    ai.model = ai.providers[ai.provider].model
    ai.correction = { enabled: false, ...DEFAULT_CORRECTION, ...this.overrides.correction }
  }
}
