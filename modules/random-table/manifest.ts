import { defineManifest } from '@solo-rpg/module-sdk'
import { DEFAULT_SETTINGS, INTERPRET_GENERATOR_ID, MODULE_ID, TABLE_GENERATOR_ID, TableSettingsSchema, type TableSettings } from './shared/index.js'

export const manifest = defineManifest<TableSettings>({
  id: MODULE_ID,
  name: 'Náhodná tabulka',
  description:
    'AI podle zadání vyrobí tabulku 6, 10 nebo 20 možností, aplikace hodí a AI výsledek vyloží. Skrytá tabulka ukáže jen vyprávění – výsledek zná jen vypravěč (skrytá paměť scény).',
  icon: '🎲',
  settings: { schema: TableSettingsSchema, defaults: DEFAULT_SETTINGS },
  aiUsages: [
    { key: 'text', label: 'Náhodná tabulka', hint: 'Vyrábí tabulky a vykládá hody.', fallback: 'narrator' },
    { key: 'text-adult', label: 'Náhodná tabulka 🔞', hint: 'Tabulky a výklad ve scénách označených 🔞 – sem patří necenzurovaný model.', fallback: 'narrator-adult' },
  ],
  generators: [
    {
      id: TABLE_GENERATOR_ID,
      label: 'Náhodná tabulka',
      icon: '🎲',
      hint: 'Tabulka 6 / 10 / 20 možností k zadání, hod a výklad – i skrytě, jen pro vypravěče.',
      sceneModes: ['play', 'prose'],
      aiUsage: 'text',
      aiUsageAdult: 'text-adult',
    },
    {
      id: INTERPRET_GENERATOR_ID,
      label: 'Výklad hodu',
      icon: '📜',
      hint: 'Vyprávění k výsledku hodu na tabulce (spouští se z dialogu tabulky).',
      sceneModes: ['play', 'prose'],
      aiUsage: 'text',
      aiUsageAdult: 'text-adult',
    },
  ],
})
