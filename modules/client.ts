import type { ClientModule } from '@solo-rpg/module-sdk/client'
import dnd55 from './dnd-5-5/client/index.js'
import entryVoice from './entry-voice/client/index.js'
import experimentalNarrator from './experimental-narrator/client/index.js'
import narratorTurn from './narrator-turn/client/index.js'
import randomTable from './random-table/client/index.js'
import sceneOpening from './scene-opening/client/index.js'

/** Klientské části modulů – stejné pořadí jako `manifests.ts` */
export const CLIENT_MODULES: ClientModule[] = [experimentalNarrator, dnd55, sceneOpening, randomTable, narratorTurn, entryVoice]
