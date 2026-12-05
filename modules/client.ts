import type { ClientModule } from '@solo-rpg/module-sdk/client'
import experimentalNarrator from './experimental-narrator/client/index.js'

/** Klientské části modulů – stejné pořadí jako `manifests.ts` */
export const CLIENT_MODULES: ClientModule[] = [experimentalNarrator]
