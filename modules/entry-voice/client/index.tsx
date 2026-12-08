import { defineClientModule } from '@solo-rpg/module-sdk/client'
import { manifest } from '../manifest.js'
import { BadgesToggle, EntryActions, EntryBadges } from './slots.js'
import { VoiceProvider } from './VoiceProvider.js'

const entryVoiceClient = defineClientModule({
  manifest,
  Provider: VoiceProvider,
  slots: {
    'scene.inputToolbar': BadgesToggle,
    'scene.entryActions': EntryActions,
    'scene.entryBadges': EntryBadges,
  },
})

export default entryVoiceClient
