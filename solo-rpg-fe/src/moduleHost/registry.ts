import type { ModuleManifest } from '@solo-rpg/module-sdk'
import type { ClientModule } from '@solo-rpg/module-sdk/client'
import { CLIENT_MODULES } from '@solo-rpg/modules/client'
import { MODULE_MANIFESTS } from '@solo-rpg/modules/manifests'
import type { GameModulesState } from '@solo-rpg/shared'

export { CLIENT_MODULES, MODULE_MANIFESTS }

export const manifestById = (id: string): ModuleManifest | undefined => MODULE_MANIFESTS.find(m => m.id === id)
export const clientModuleById = (id: string): ClientModule | undefined => CLIENT_MODULES.find(m => m.manifest.id === id)

export const isEnabled = (state: GameModulesState, id: string) => state[id]?.enabled === true
export const enabledManifests = (state: GameModulesState) => MODULE_MANIFESTS.filter(m => isEnabled(state, m.id))
export const enabledClientModules = (state: GameModulesState) => CLIENT_MODULES.filter(m => isEnabled(state, m.manifest.id))

/** Nastavení modulu v kampani – stejně jako host na BE: chybějící nebo neplatné = `defaults` */
export function moduleSettings(manifest: ModuleManifest, state: GameModulesState): unknown {
  if (!manifest.settings) return undefined
  const stored = state[manifest.id]?.settings
  if (stored === undefined) return manifest.settings.defaults
  const parsed = manifest.settings.schema.safeParse(stored)
  return parsed.success ? parsed.data : manifest.settings.defaults
}

/** `module:<id>:<key>` (účel požadavku AI) nebo `<id>:<key>` (použití AI) → popisek z manifestu; null = není modulu */
export function moduleAiLabel(value: string): string | null {
  const id = value.startsWith('module:') ? value.slice('module:'.length) : value
  const colon = id.indexOf(':')
  if (colon < 0) return null
  const manifest = manifestById(id.slice(0, colon))
  const usage = manifest?.aiUsages?.find(u => u.key === id.slice(colon + 1))
  return manifest && usage ? `${manifest.icon} ${usage.label}` : null
}

/** Běhy AI jádra v záznamech běhů generování (`module_id = 'core'`, viz `solo-rpg-be/src/ai/proseAi.ts`) */
const CORE_GENERATOR_LABELS: Record<string, string> = {
  'prose-continue': '✍️ Próza – pokračování',
  'prose-rewrite': '🔁 Próza – úprava textu',
}

/** Popisek generátoru z manifestu (běhy jádra z `CORE_GENERATOR_LABELS`); generátor nebo modul už v registru není → technické id */
export function generatorLabel(moduleId: string, generatorId: string): string {
  if (moduleId === 'core' && CORE_GENERATOR_LABELS[generatorId]) return CORE_GENERATOR_LABELS[generatorId]
  const spec = manifestById(moduleId)?.generators?.find(g => g.id === generatorId)
  return spec ? `${spec.icon} ${spec.label}` : `${moduleId}:${generatorId}`
}
