import { aiKindOf } from '@solo-rpg/shared'
import { moduleAiPurpose, moduleAiUsageId, type ModuleAiUsage, type ModuleManifest } from '@solo-rpg/module-sdk'
import type { ModuleAi } from '@solo-rpg/module-sdk/server'
import type { Config } from '../config.js'
import { requireModuleAi, requireModuleSpeechAi } from '../ai/gameAi.js'
import { chatCompletionWith } from '../ai/provider.js'
import { synthesizeSpeech } from '../ai/speech.js'
import type { StorageProvider } from '../vault/StorageProvider.js'

/** AI pro modul (docs/ARCHITECTURE_MODULES.md §7) – přiřazení z `GameAiConfig.moduleUsage`, jinak fallback jádra */
export function createModuleAi(manifest: ModuleManifest, storage: StorageProvider, config: Config): ModuleAi {
  // Nedeklarované použití nebo použití jiného druhu je chyba v kódu modulu, ne vstup hráče
  function usageOf(usage: string, kind: 'speech'): Extract<ModuleAiUsage, { kind: 'speech' }>
  function usageOf(usage: string, kind: 'text'): Exclude<ModuleAiUsage, { kind: 'speech' }>
  function usageOf(usage: string, kind: 'text' | 'speech'): ModuleAiUsage {
    const def = manifest.aiUsages?.find(u => u.key === usage)
    if (!def) throw new Error(`Modul ${manifest.id} nemá v manifestu použití AI „${usage}“.`)
    if ((def.kind ?? 'text') !== kind) throw new Error(`Použití AI „${usage}“ modulu ${manifest.id} není ${kind === 'speech' ? 'hlasové' : 'textové'}.`)
    return def
  }
  return {
    async chatWith(game, usage, messages, process, options = {}) {
      const def = usageOf(usage, 'text')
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
    async speech(game, usage, text, options = {}) {
      const def = usageOf(usage, 'speech')
      const ai = requireModuleSpeechAi(config, await storage.getGameAi(game), moduleAiUsageId(manifest.id, def.key), options.ai)
      const result = await synthesizeSpeech(ai.provider, {
        apiKey: ai.apiKey,
        model: ai.model,
        voiceId: ai.voiceId,
        text,
        meta: { purpose: moduleAiPurpose(manifest.id, def.key), game, scene: options.scene },
      })
      return { audio: result.audio, contentType: result.contentType }
    },
    async speechAis(game) {
      const aiConfig = await storage.getGameAi(game)
      return aiConfig.ais.flatMap(ai => (aiKindOf(ai) === 'speech' && ai.voice ? [{ id: ai.id, name: ai.name, voice: ai.voice.name }] : []))
    },
  }
}
