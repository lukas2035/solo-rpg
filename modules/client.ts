import type { ClientModule } from '@solo-rpg/module-sdk/client'
import dnd55 from './dnd-5-5/client/index.js'
import entryVoice from './entry-voice/client/index.js'
import gamebook from './gamebook/client/index.js'
import graphUpdate from './graph-update/client/index.js'
import contextGraph from './context-graph/client/index.js'
import narratorTurn from './narrator-turn/client/index.js'
import randomTable from './random-table/client/index.js'
import sceneOpening from './scene-opening/client/index.js'
import tableLibrary from './table-library/client/index.js'

/** Klientské části modulů – stejné pořadí jako `manifests.ts` */
export const CLIENT_MODULES: ClientModule[] = [dnd55, sceneOpening, randomTable, tableLibrary, narratorTurn, entryVoice, graphUpdate, contextGraph, gamebook]
