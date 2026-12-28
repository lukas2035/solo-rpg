import type { ModuleManifest } from '@solo-rpg/module-sdk'
import { manifest as dnd55 } from './dnd-5-5/manifest.js'
import { manifest as entryVoice } from './entry-voice/manifest.js'
import { manifest as gamebook } from './gamebook/manifest.js'
import { manifest as graphUpdate } from './graph-update/manifest.js'
import { manifest as contextGraph } from './context-graph/manifest.js'
import { manifest as narratorTurn } from './narrator-turn/manifest.js'
import { manifest as randomTable } from './random-table/manifest.js'
import { manifest as sceneOpening } from './scene-opening/manifest.js'
import { manifest as tableLibrary } from './table-library/manifest.js'

/** Manifesty všech modulů v pořadí registrace (viz modules/README.md) */
export const MODULE_MANIFESTS: ModuleManifest[] = [dnd55, sceneOpening, randomTable, tableLibrary, narratorTurn, entryVoice, graphUpdate, contextGraph, gamebook]
