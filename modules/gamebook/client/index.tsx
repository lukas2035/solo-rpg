import { defineClientModule } from '@solo-rpg/module-sdk/client'
import { manifest } from '../manifest.js'
import { GamebookProvider } from './GamebookProvider.js'
import { GamebookPanel } from './Panel.js'

const gamebookClient = defineClientModule({
  manifest,
  Provider: GamebookProvider,
  slots: { 'scene.proseEnd': GamebookPanel },
})

export default gamebookClient
