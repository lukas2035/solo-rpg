import type { ClientModule } from '@solo-rpg/module-sdk/client'
import { ModuleScopeContext } from '@solo-rpg/module-sdk/client'
import { Component, useMemo, useSyncExternalStore, type ComponentType, type ErrorInfo, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { panelKey, type PanelElements, type SlotStore } from './context'

interface ModuleErrorBoundaryProps {
  /** Název modulu do hlášky */
  label: string
  /** `inline` = na místě komponenty malé ⚠, `none` = nic (jen `onError`) */
  fallback?: 'inline' | 'none'
  onError?: (message: string) => void
  children: ReactNode
}

/** Pád komponenty modulu nesmí shodit editor – zachytí ho a ukáže ⚠ (do vypnutí a zapnutí modulu) */
export class ModuleErrorBoundary extends Component<ModuleErrorBoundaryProps, { error: Error | null }> {
  state: { error: Error | null } = { error: null }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[moduly] ${this.props.label}: komponenta modulu spadla`, error, info.componentStack)
    this.props.onError?.(`Modul „${this.props.label}“ spadl: ${error.message}`)
  }

  render() {
    const { error } = this.state
    if (!error) return this.props.children
    if (this.props.fallback === 'none') return null
    return (
      <span className="inline-flex items-center text-xs text-red-300" title={`Modul „${this.props.label}“ spadl: ${error.message}`}>
        ⚠ {this.props.label}
      </span>
    )
  }
}

interface ModuleRootProps {
  module: ClientModule
  settings: unknown
  slots: SlotStore
  elements: PanelElements
  /** Otevřený dialog generátoru tohoto modulu (null = žádný) */
  generator: { generatorId: string; sceneId: string; close(): void } | null
  onError: (message: string) => void
}

/**
 * Kořen zapnutého modulu: kontext modulu, jeho `Provider` a portály do slotů a panelů. Obsah modulu se tak připojuje
 * a odpojuje se zapnutím / vypnutím modulu, aniž by se znovu připojoval strom editoru.
 */
export function ModuleRoot({ module, settings, slots, elements, generator, onError }: ModuleRootProps) {
  const { id, name } = module.manifest
  const scope = useMemo(() => ({ id, settings }), [id, settings])
  const Provider = module.Provider
  const Generator = generator ? module.generators?.[generator.generatorId] : undefined
  const content = (
    <>
      <SlotPortals module={module} store={slots} />
      <PanelPortals module={module} elements={elements} />
      {generator && Generator && (
        <ModuleErrorBoundary key={`${generator.generatorId}:${generator.sceneId}`} label={name} fallback="none" onError={onError}>
          <Generator sceneId={generator.sceneId} close={generator.close} />
        </ModuleErrorBoundary>
      )}
    </>
  )
  return (
    <ModuleScopeContext.Provider value={scope}>
      <ModuleErrorBoundary label={name} fallback="none" onError={onError}>
        {Provider ? <Provider>{content}</Provider> : content}
      </ModuleErrorBoundary>
    </ModuleScopeContext.Provider>
  )
}

function SlotPortals({ module, store }: { module: ClientModule; store: SlotStore }) {
  const entries = useSyncExternalStore(store.subscribe, store.getSnapshot)
  const { id, name } = module.manifest
  return (
    <>
      {entries.filter(entry => entry.moduleId === id).map(entry => {
        const Slot = module.slots?.[entry.name] as ComponentType<Record<string, unknown>> | undefined
        if (!Slot) return null
        return createPortal(
          <ModuleErrorBoundary label={name}>
            <Slot {...entry.props} />
          </ModuleErrorBoundary>,
          entry.element,
          entry.key,
        )
      })}
    </>
  )
}

function PanelPortals({ module, elements }: { module: ClientModule; elements: PanelElements }) {
  const { id, name } = module.manifest
  return (
    <>
      {(module.panels ?? []).map(panel => {
        const key = panelKey(id, panel.id)
        const Panel = panel.component
        return createPortal(
          <ModuleErrorBoundary label={name}>
            <Panel />
          </ModuleErrorBoundary>,
          elements.get(key),
          key,
        )
      })}
    </>
  )
}
