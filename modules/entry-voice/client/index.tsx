import { defineClientModule } from '@solo-rpg/module-sdk/client'
import { manifest } from '../manifest.js'
import { BulkDock, EntryActions, EntryBadges, VoiceOptions, VoiceToolbar } from './slots.js'
import { VoiceProvider } from './VoiceProvider.js'

const entryVoiceClient = defineClientModule({
  manifest,
  Provider: VoiceProvider,
  slots: {
    'scene.inputToolbar': VoiceToolbar,
    'scene.inputOptions': VoiceOptions,
    'scene.dock': BulkDock,
    'scene.entryActions': EntryActions,
    'scene.entryBadges': EntryBadges,
  },
})

export default entryVoiceClient
