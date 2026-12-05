import { defineManifest } from '@solo-rpg/module-sdk'
import { DEFAULT_SETTINGS, MODULE_ID, NarratorSettingsSchema, SceneDataSchema, type NarratorSettings } from './shared/index.js'

export const manifest = defineManifest<NarratorSettings>({
  id: MODULE_ID,
  name: 'Experimentální AI vypravěč',
  description:
    'AI vede kampaň jako režisér: puls a napětí kampaně, režijní zadání, události a zvraty, automatický kontext kampaně. Experimentální – výsledky jsou nespolehlivé.',
  icon: '🎬',
  experimental: true,
  settings: { schema: NarratorSettingsSchema, defaults: DEFAULT_SETTINGS },
  data: {
    scene: { scope: 'entity', entityKinds: ['scene'], schema: SceneDataSchema, version: 1 },
  },
  aiUsages: [
    {
      key: 'context-scenes',
      label: 'Výběr kontextových scén',
      hint: 'Vybírá předchozí scény, jejichž shrnutí dostane vypravěč jako kontext.',
      fallback: 'narrator',
    },
  ],
})
