import { defineClientModule } from '@solo-rpg/module-sdk/client'
import { manifest } from '../manifest.js'
import { GamebookProvider } from './GamebookProvider.js'
import { NeutralSummaryField } from './NeutralSummaryField.js'
import { GamebookPanel } from './Panel.js'
import { GamebookSettingsForm } from './Settings.js'

const gamebookClient = defineClientModule({
  manifest,
  Provider: GamebookProvider,
  slots: { 'scene.proseEnd': GamebookPanel, 'scene.form': NeutralSummaryField },
  Settings: GamebookSettingsForm,
})

export default gamebookClient
