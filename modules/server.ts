import type { ServerModule } from '@solo-rpg/module-sdk/server'
import dnd55 from './dnd-5-5/server/index.js'
import entryVoice from './entry-voice/server/index.js'
import gamebook from './gamebook/server/index.js'
import graphUpdate from './graph-update/server/index.js'
import contextGraph from './context-graph/server/index.js'
import narratorTurn from './narrator-turn/server/index.js'
import randomTable from './random-table/server/index.js'
import sceneOpening from './scene-opening/server/index.js'
import tableLibrary from './table-library/server/index.js'

/** Serverové části modulů – stejné pořadí jako `manifests.ts` */
export const SERVER_MODULES: ServerModule[] = [dnd55, sceneOpening, randomTable, tableLibrary, narratorTurn, entryVoice, graphUpdate, contextGraph, gamebook]
