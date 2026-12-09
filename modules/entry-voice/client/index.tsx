import { defineClientModule } from '@solo-rpg/module-sdk/client'
import { manifest } from '../manifest.js'
import { CharacterVoiceSection } from './CharacterVoiceSection.js'
import { EntryActions, EntryBadges, ProseBlockBadges, ProseDock, ProseToolbar, VoiceDock, VoiceOptions, VoiceToolbar } from './slots.js'
import { VoiceProvider } from './VoiceProvider.js'

const entryVoiceClient = defineClientModule({
  manifest,
  Provider: VoiceProvider,
  slots: {
    'scene.inputToolbar': VoiceToolbar,
    'scene.inputOptions': VoiceOptions,
    'scene.dock': VoiceDock,
    'scene.entryActions': EntryActions,
    'scene.entryBadges': EntryBadges,
    'scene.proseToolbar': ProseToolbar,
    'scene.proseDock': ProseDock,
    'scene.proseBlockBadges': ProseBlockBadges,
    'entity.form': CharacterVoiceSection,
  },
})

export default entryVoiceClient
