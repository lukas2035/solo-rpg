import { defineClientModule } from '@solo-rpg/module-sdk/client'
import { manifest } from '../manifest.js'
import { BulkDock, EntryActions, EntryBadges, VoiceToolbar } from './slots.js'
import { VoiceProvider } from './VoiceProvider.js'

const entryVoiceClient = defineClientModule({
  manifest,
  Provider: VoiceProvider,
  slots: {
    'scene.inputToolbar': VoiceToolbar,
    'scene.dock': BulkDock,
    'scene.entryActions': EntryActions,
    'scene.entryBadges': EntryBadges,
  },
})

export default entryVoiceClient
