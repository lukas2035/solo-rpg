import { defineClientModule } from '@solo-rpg/module-sdk/client'
import { manifest } from '../manifest.js'
import { DirectorProvider } from './DirectorProvider.js'
import { NarratorSettingsForm } from './Settings.js'
import { AiSettingsSection, ContextScenesField, DirectorDock, DirectorToolbarButton } from './slots.js'

const narratorClient = defineClientModule({
  manifest,
  Provider: DirectorProvider,
  slots: {
    'scene.dock': DirectorDock,
    'scene.inputToolbar': DirectorToolbarButton,
    'scene.aiSettings': AiSettingsSection,
    'scene.form': ContextScenesField,
  },
  Settings: NarratorSettingsForm,
})

export default narratorClient
