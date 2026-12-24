import { defineManifest } from '@solo-rpg/module-sdk'
import { CHOICES_GENERATOR_ID, DEFAULT_SETTINGS, GamebookSettingsSchema, GamebookStateSchema, MODULE_ID, TURN_GENERATOR_ID, type GamebookSettings } from './shared/index.js'

export const manifest = defineManifest<GamebookSettings>({
  id: MODULE_ID,
  name: 'Gamebook',
  description: 'Příběh na pokračování ve scénách typu próza: AI napíše situaci a nabídne varianty, jak pokračovat. U riskantních hodí aplikace.',
  icon: '📖',
  settings: { schema: GamebookSettingsSchema, defaults: DEFAULT_SETTINGS },
  data: {
    state: { scope: 'entity', entityKinds: ['scene'], schema: GamebookStateSchema, version: 1 },
  },
  aiUsages: [
    { key: 'turn', label: 'Gamebook', hint: 'Píše příběh a varianty v běžných scénách.', fallback: 'prose' },
    { key: 'turn-adult', label: 'Gamebook 🔞', hint: 'Příběh a varianty ve scénách označených 🔞 – sem patří necenzurovaný model.', fallback: 'prose' },
  ],
  generators: [
    {
      id: TURN_GENERATOR_ID,
      label: 'Gamebook – pokračování',
      icon: '📖',
      hint: 'Další kus příběhu a varianty, jak pokračovat.',
      sceneModes: ['prose'],
      aiUsage: 'turn',
      aiUsageAdult: 'turn-adult',
    },
    {
      id: CHOICES_GENERATOR_ID,
      label: 'Gamebook – varianty',
      icon: '🎲',
      hint: 'Jen varianty k hotovému textu scény.',
      sceneModes: ['prose'],
      aiUsage: 'turn',
      aiUsageAdult: 'turn-adult',
    },
  ],
})
