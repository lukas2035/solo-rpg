import { defineManifest } from '@solo-rpg/module-sdk'
import { CLOSE_GENERATOR_ID, DEFAULT_SETTINGS, GENERATOR_ID, GraphUpdateSettingsSchema, JobDataSchema, MODULE_ID, SceneUpdateDataSchema, type GraphUpdateSettings } from './shared/index.js'

export const manifest = defineManifest<GraphUpdateSettings>({
  id: MODULE_ID,
  name: 'Aktualizace grafu',
  description:
    'Po shrnutí scény (nebo na tlačítko) AI zapíše do grafu kampaně, co se ve scéně stalo: nové postavy a místa, jejich stav a tajemství, vazby k dějové lince. Zapisuje rovnou – každá změna je v historii a jde vrátit.',
  icon: '🕸️',
  settings: { schema: GraphUpdateSettingsSchema, defaults: DEFAULT_SETTINGS },
  data: {
    scene: { scope: 'entity', entityKinds: ['scene'], schema: SceneUpdateDataSchema, version: 1 },
    job: { scope: 'campaign', schema: JobDataSchema, version: 1 },
  },
  // Jediné použití i pro 🔞 scény (rozhodl Lukáš 25. 12. 2026): zpracovává hotový text, takže necenzurovanou AI nepotřebuje
  aiUsages: [
    { key: 'update', label: 'Aktualizace grafu', hint: 'Ze scény zapisuje do grafu entity, stavy, tajemství a vazby. Stejná AI pro běžné i 🔞 scény – je to náročný úkol nad hotovým textem, dej sem tu nejlepší.', fallback: 'summary' },
  ],
  generators: [
    {
      id: GENERATOR_ID,
      label: 'Aktualizace grafu',
      icon: '🕸️',
      hint: 'Zapíše do grafu kampaně, co se ve scéně stalo.',
      sceneModes: ['play', 'prose'],
      aiUsage: 'update',
    },
    {
      id: CLOSE_GENERATOR_ID,
      label: 'Uzavření dějové linky',
      icon: '🏁',
      hint: 'Ze shrnutí scén linky napíše její celkové shrnutí a linku uzavře.',
      sceneModes: ['play', 'prose'],
      aiUsage: 'update',
    },
  ],
})
