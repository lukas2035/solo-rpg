import { defineClientModule } from '@solo-rpg/module-sdk/client'
import { manifest } from '../manifest.js'
import { LibraryProvider } from './LibraryProvider.js'
import { TablesPanel } from './TablesPanel.js'

const tableLibraryClient = defineClientModule({
  manifest,
  Provider: LibraryProvider,
  panels: [{ id: 'tables', title: 'Tabulky', icon: '📚', component: TablesPanel }],
})

export default tableLibraryClient
