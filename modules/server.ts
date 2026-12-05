import type { ServerModule } from '@solo-rpg/module-sdk/server'
import experimentalNarrator from './experimental-narrator/server/index.js'

/** Serverové části modulů – stejné pořadí jako `manifests.ts` */
export const SERVER_MODULES: ServerModule[] = [experimentalNarrator]
