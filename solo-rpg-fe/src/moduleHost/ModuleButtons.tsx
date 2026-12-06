import { ToolbarButton } from '@solo-rpg/module-sdk/ui'
import { useModuleHostInternal } from './context'

/** 🧩 v pásu kampaně: dialog „Moduly“; odznak = počet zapnutých modulů */
export function ModulesButton() {
  const host = useModuleHostInternal()
  if (!host) return null
  return (
    <ToolbarButton
      icon="🧩"
      title="Moduly kampaně"
      onClick={host.openModulesModal}
      active={host.modulesModalOpen}
      badge={host.enabledManifests.length}
    />
  )
}

/** 🗂 v pásu kampaně: okno panelů modulů (jen když nějaký zapnutý modul panely má) */
export function ModulePanelsButton() {
  const host = useModuleHostInternal()
  if (!host || host.panels.length === 0) return null
  return <ToolbarButton icon="🗂️" title="Panely modulů" onClick={host.togglePanels} active={host.panelsOpen} />
}
