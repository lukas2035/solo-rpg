import { defineClientModule } from '@solo-rpg/module-sdk/client'
import { manifest } from '../manifest.js'
import { CatchUpButton } from './CatchUp.js'
import { UpdateSettingsForm } from './Settings.js'
import { InputOptions, PlayDock, ProseDock, ProseToolbar } from './slots.js'
import { UpdateProvider } from './UpdateProvider.js'

const graphUpdateClient = defineClientModule({
  manifest,
  Provider: UpdateProvider,
  slots: {
    'campaign.toolbar': CatchUpButton,
    'scene.inputOptions': InputOptions,
    'scene.dock': PlayDock,
    'scene.proseToolbar': ProseToolbar,
    'scene.proseDock': ProseDock,
  },
  Settings: UpdateSettingsForm,
})

export default graphUpdateClient
