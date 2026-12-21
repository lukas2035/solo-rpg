import { defineClientModule } from '@solo-rpg/module-sdk/client'
import { manifest } from '../manifest.js'
import { CharacterSheetSection } from './CharacterSheetSection.js'
import { EncounterPanel } from './EncounterPanel.js'
import { PartyProvider } from './party.js'
import { PartyPanel } from './PartyPanel.js'
import { DndSettingsForm } from './Settings.js'
import { SheetsPanel } from './SheetsPanel.js'
import { SuppliesPanel } from './SuppliesPanel.js'

const dndClient = defineClientModule({
  manifest,
  Provider: PartyProvider,
  slots: {
    'entity.form': CharacterSheetSection,
  },
  panels: [
    { id: 'party', title: 'Družina', icon: '🛡️', component: PartyPanel },
    { id: 'encounter', title: 'Encounter', icon: '⚔️', component: EncounterPanel },
    { id: 'supplies', title: 'Zásoby', icon: '🎒', component: SuppliesPanel },
    { id: 'sheets', title: 'Sheety', icon: '📜', component: SheetsPanel },
  ],
  Settings: DndSettingsForm,
})

export default dndClient
