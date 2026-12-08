import { defineClientModule } from '@solo-rpg/module-sdk/client'
import { manifest } from '../manifest.js'
import { TABLE_GENERATOR_ID } from '../shared/index.js'
import { TableDialog } from './TableDialog.js'

const randomTableClient = defineClientModule({
  manifest,
  generators: { [TABLE_GENERATOR_ID]: TableDialog },
})

export default randomTableClient
