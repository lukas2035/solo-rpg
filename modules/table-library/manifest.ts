import { defineManifest } from '@solo-rpg/module-sdk'
import { COMBOS_KEY, ComboSchema, DEFAULT_SETTINGS, LibrarySettingsSchema, LibraryTableSchema, MODULE_ID, TABLES_KEY, type LibrarySettings } from './shared/index.js'

export const manifest = defineManifest<LibrarySettings>({
  id: MODULE_ID,
  name: 'Knihovna tabulek',
  description:
    'Tvoje vlastní náhodné tabulky (místa, nálady, komplikace…) společné pro všechny kampaně. Naimportuješ je z textu, hodíš na jedné i na celé kombinaci a výsledek předáš do scény. Bez AI.',
  icon: '📚',
  settings: { schema: LibrarySettingsSchema, defaults: DEFAULT_SETTINGS },
  data: {
    [TABLES_KEY]: { scope: 'app', collection: true, schema: LibraryTableSchema, version: 1, clientWritable: true },
    [COMBOS_KEY]: { scope: 'app', collection: true, schema: ComboSchema, version: 1, clientWritable: true },
  },
})
