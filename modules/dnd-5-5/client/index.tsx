import { defineClientModule } from '@solo-rpg/module-sdk/client'
import { manifest } from '../manifest.js'
import { CharacterSheetSection } from './CharacterSheetSection.js'
import { PartyProvider } from './party.js'
import { PartyPanel } from './PartyPanel.js'

const dndClient = defineClientModule({
  manifest,
  Provider: PartyProvider,
  slots: {
    'entity.form': CharacterSheetSection,
  },
  panels: [{ id: 'party', title: 'Družina', icon: '🛡️', component: PartyPanel }],
})

export default dndClient
