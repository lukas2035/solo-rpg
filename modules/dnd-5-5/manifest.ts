import { defineManifest } from '@solo-rpg/module-sdk'
import {
  DEFAULT_SETTINGS,
  DndSettingsSchema,
  EncounterSchema,
  MODULE_ID,
  SheetCardSchema,
  SheetSchema,
  SuppliesSchema,
  XpLogEntrySchema,
  type DndSettings,
} from './shared/index.js'

export const manifest = defineManifest<DndSettings>({
  id: MODULE_ID,
  name: 'D&D 5.5',
  description: 'Družina, úrovně a XP, stavba encounteru z nestvůr a společné zásoby podle pravidel D&D 5.5 (2024).',
  icon: '🐉',
  settings: { schema: DndSettingsSchema, defaults: DEFAULT_SETTINGS },
  data: {
    sheet: { scope: 'entity', entityKinds: ['character'], schema: SheetSchema, version: 1, clientWritable: true },
    encounter: { scope: 'campaign', schema: EncounterSchema, version: 1, clientWritable: true },
    supplies: { scope: 'campaign', schema: SuppliesSchema, version: 1, clientWritable: true },
    'sheet-card': { scope: 'entity', entityKinds: ['character'], schema: SheetCardSchema, version: 1, clientWritable: true },
    'xp-log': { scope: 'campaign', collection: true, schema: XpLogEntrySchema, version: 1 },
  },
})
