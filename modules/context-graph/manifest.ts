import { defineManifest } from '@solo-rpg/module-sdk'
import { ContextGraphSettingsSchema, DEFAULT_SETTINGS, MODULE_ID, type ContextGraphSettings } from './shared/index.js'

export const manifest = defineManifest<ContextGraphSettings>({
  id: MODULE_ID,
  name: 'Kontext z grafu',
  description:
    'Generátorům (úvod scény, tah vypravěče…) dodá souvislosti z grafu kampaně: dějovou linku scény a její stav, co s ní souvisí, postavy a místo scény, shrnutí posledních scén linky a tajemství, která zná jen vypravěč. Nevolá AI a nic nezapisuje.',
  icon: '🧭',
  settings: { schema: ContextGraphSettingsSchema, defaults: DEFAULT_SETTINGS },
  contextBuilder: {
    label: 'Dějová linka a její okolí',
    hint: 'Linka scény se stavem, související postavy a místa, postavy a místo scény, poslední scény linky, nadřazené linky a tajemství z grafu kampaně.',
  },
})
