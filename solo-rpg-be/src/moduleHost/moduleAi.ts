import { moduleAiPurpose, moduleAiUsageId, type ModuleManifest } from '@solo-rpg/module-sdk'
import type { ModuleAi } from '@solo-rpg/module-sdk/server'
import type { Config } from '../config.js'
import { requireModuleAi } from '../ai/gameAi.js'
import { chatCompletionWith } from '../ai/provider.js'
import type { StorageProvider } from '../vault/StorageProvider.js'

/** AI pro modul (docs/ARCHITECTURE_MODULES.md §7) – přiřazení z `GameAiConfig.moduleUsage`, jinak fallback jádra */
export function createModuleAi(manifest: ModuleManifest, storage: StorageProvider, config: Config): ModuleAi {
  const usageOf = (usage: string) => {
    const def = manifest.aiUsages?.find(u => u.key === usage)
    // Nedeklarované použití je chyba v kódu modulu, ne vstup hráče
    if (!def) throw new Error(`Modul ${manifest.id} nemá v manifestu použití AI „${usage}“.`)
    return def
  }
  return {
    async chatWith(game, usage, messages, process, options = {}) {
      const def = usageOf(usage)
      const ai = requireModuleAi(config, await storage.getGameAi(game), moduleAiUsageId(manifest.id, def.key), def.fallback)
      return chatCompletionWith(
        ai.provider,
        messages,
        {
          apiKey: ai.apiKey,
          model: ai.model,
          maxTokens: options.maxTokens ?? config.ai.maxTokens,
          temperature: options.temperature ?? config.ai.temperature,
          meta: { purpose: moduleAiPurpose(manifest.id, def.key), game, scene: options.scene },
        },
        process,
      )
    },
    chat(game, usage, messages, options) {
      return this.chatWith(game, usage, messages, result => result.content, options)
    },
  }
}
