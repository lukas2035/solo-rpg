import { defineClientModule } from '@solo-rpg/module-sdk/client'
import { manifest } from '../manifest.js'
import { ContextGraphSettingsForm } from './Settings.js'

const contextGraphClient = defineClientModule({
  manifest,
  Settings: ContextGraphSettingsForm,
})

export default contextGraphClient
