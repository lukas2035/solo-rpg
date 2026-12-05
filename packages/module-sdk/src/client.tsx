/** Klientská část kontraktu modulů (docs/ARCHITECTURE_MODULES.md §8) */
import type { ModuleManifest } from './index.js'

/**
 * Sloty = pojmenovaná místa v UI jádra (§8.3, §8.7). Uzavřený seznam; každé jméno musí být v katalogu
 * v docs/ARCHITECTURE_MODULES.md §8.3 – hlídá `scripts/check-module-boundaries.mjs`.
 */
export type SlotId =
  /** `CharacterBar` – pás tlačítek kampaně; rychlá akce modulu. Props: žádné */
  | 'campaign.toolbar'
  /** `InputArea` – tlačítka u psaní hrané scény; akce nad aktuální scénou. Props: `{ sceneId }` */
  | 'scene.inputToolbar'
  /** `StoryEditor` – nad vstupem hrané scény; panel ukotvený ke scéně. Props: `{ sceneId }` */
  | 'scene.dock'
  /** `AiSceneModal` – dialog nastavení AI scény; přepínače modulu. Props: `{ sceneId }` + `form` */
  | 'scene.aiSettings'
  /** `SceneModal` – formulář scény; pole modulu u scény. Props: `{ sceneId | null }` + `form` */
  | 'scene.form'

export interface ClientModule {
  manifest: ModuleManifest
}

export const defineClientModule = (module: ClientModule) => module
