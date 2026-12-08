import { defineManifest } from '@solo-rpg/module-sdk'
import { DEFAULT_SETTINGS, MODULE_ID, TURN_GENERATOR_ID, TurnSettingsSchema, TurnStateSchema, type TurnSettings } from './shared/index.js'

export const manifest = defineManifest<TurnSettings>({
  id: MODULE_ID,
  name: 'Tah vypravěče',
  description:
    'AI odehraje další krok hrané scény za vypravěče a postavy hrané AI – zná zadání kampaně i scény, kontext a skrytou paměť scény. Návrh hráč upraví, přijme nebo odmítne s důvodem.',
  icon: '🗣️',
  settings: { schema: TurnSettingsSchema, defaults: DEFAULT_SETTINGS },
  data: {
    turn: { scope: 'entity', entityKinds: ['scene'], schema: TurnStateSchema, version: 1 },
  },
  aiUsages: [
    { key: 'turn', label: 'Tah vypravěče', hint: 'Píše další krok hrané scény.', fallback: 'narrator' },
    { key: 'turn-adult', label: 'Tah vypravěče 🔞', hint: 'Tahy ve scénách označených 🔞 – sem patří necenzurovaný model.', fallback: 'narrator' },
  ],
  generators: [
    {
      id: TURN_GENERATOR_ID,
      label: 'Tah vypravěče',
      icon: '🗣️',
      hint: 'Další krok scény za vypravěče a postavy hrané AI – nastavení modulu a ruční spuštění s pokynem.',
      sceneModes: ['play'],
      aiUsage: 'turn',
      aiUsageAdult: 'turn-adult',
    },
  ],
})
