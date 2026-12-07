import { defineClientModule } from '@solo-rpg/module-sdk/client'
import { manifest } from '../manifest.js'
import { GENERATOR_ID } from '../shared/index.js'
import { OpeningDialog } from './OpeningDialog.js'
import { OpeningSettingsForm } from './Settings.js'

const sceneOpeningClient = defineClientModule({
  manifest,
  Settings: OpeningSettingsForm,
  generators: { [GENERATOR_ID]: OpeningDialog },
})

export default sceneOpeningClient
