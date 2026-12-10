import { useCampaign, type SlotProps } from '@solo-rpg/module-sdk/client'
import { DockToggle, SceneDock } from './SceneDock.js'

// Sloty scény jen u aktuální scény (panel patří scéně, kterou hráč právě vidí)
const useIsCurrent = (sceneId: string) => useCampaign().currentScene?.id === sceneId

/** Slot `scene.inputOptions` */
export function InputOptions({ sceneId }: SlotProps['scene.inputOptions']) {
  return useIsCurrent(sceneId) ? <DockToggle sceneId={sceneId} /> : null
}

/** Slot `scene.proseToolbar` */
export function ProseToolbar({ sceneId }: SlotProps['scene.proseToolbar']) {
  return useIsCurrent(sceneId) ? <DockToggle sceneId={sceneId} /> : null
}

/** Slot `scene.dock` */
export function PlayDock({ sceneId }: SlotProps['scene.dock']) {
  return useIsCurrent(sceneId) ? <SceneDock sceneId={sceneId} /> : null
}

/** Slot `scene.proseDock` */
export function ProseDock({ sceneId }: SlotProps['scene.proseDock']) {
  return useIsCurrent(sceneId) ? <SceneDock sceneId={sceneId} /> : null
}
