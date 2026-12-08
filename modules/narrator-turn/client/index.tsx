import { defineClientModule } from '@solo-rpg/module-sdk/client'
import { manifest } from '../manifest.js'
import { TURN_GENERATOR_ID } from '../shared/index.js'
import { TurnSettingsForm } from './Settings.js'
import { EntryActions, TurnDock, TurnToolbar } from './slots.js'
import { TurnDialog } from './TurnDialog.js'
import { TurnProvider } from './TurnProvider.js'

const narratorTurnClient = defineClientModule({
  manifest,
  Provider: TurnProvider,
  slots: {
    'scene.inputToolbar': TurnToolbar,
    'scene.dock': TurnDock,
    'scene.entryActions': EntryActions,
  },
  Settings: TurnSettingsForm,
  generators: { [TURN_GENERATOR_ID]: TurnDialog },
})

export default narratorTurnClient
