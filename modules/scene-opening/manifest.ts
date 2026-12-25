import { defineManifest } from '@solo-rpg/module-sdk'
import { DEFAULT_SETTINGS, GENERATOR_ID, MODULE_ID, OpeningSettingsSchema, type OpeningSettings } from './shared/index.js'

export const manifest = defineManifest<OpeningSettings>({
  id: MODULE_ID,
  name: 'Začátek scény',
  description:
    'AI napíše úvod nové scény (kde jsme, co je vidět a slyšet, nálada) a v hrané scéně i tajné pozadí, které zná jen vypravěč. Volitelně připraví prompt obrázku pro Midjourney.',
  icon: '🌅',
  settings: { schema: OpeningSettingsSchema, defaults: DEFAULT_SETTINGS },
  aiUsages: [
    { key: 'text', label: 'Začátek scény', hint: 'Píše úvod scény a tajné pozadí.', fallback: 'narrator' },
    { key: 'text-adult', label: 'Začátek scény 🔞', hint: 'Píše úvod scén označených 🔞 – sem patří necenzurovaný model.', fallback: 'narrator-adult' },
    { key: 'image-prompt', label: 'Začátek scény – prompt obrázku', hint: 'Z hotového úvodu scény připraví prompt pro Midjourney.', fallback: 'image-prompt' },
  ],
  generators: [
    {
      id: GENERATOR_ID,
      label: 'Začátek scény',
      icon: '🌅',
      hint: 'Úvodní popis scény, v hrané scéně i s tajným pozadím pro vypravěče.',
      sceneModes: ['play', 'prose'],
      aiUsage: 'text',
      aiUsageAdult: 'text-adult',
    },
  ],
})
