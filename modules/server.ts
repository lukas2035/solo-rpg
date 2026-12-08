import type { ServerModule } from '@solo-rpg/module-sdk/server'
import dnd55 from './dnd-5-5/server/index.js'
import entryVoice from './entry-voice/server/index.js'
import experimentalNarrator from './experimental-narrator/server/index.js'
import narratorTurn from './narrator-turn/server/index.js'
import randomTable from './random-table/server/index.js'
import sceneOpening from './scene-opening/server/index.js'

/** Serverové části modulů – stejné pořadí jako `manifests.ts` */
export const SERVER_MODULES: ServerModule[] = [experimentalNarrator, dnd55, sceneOpening, randomTable, narratorTurn, entryVoice]
