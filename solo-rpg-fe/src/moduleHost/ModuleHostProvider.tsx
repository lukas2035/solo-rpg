import {
  CampaignSnapshotContext,
  ModuleHostBridgeContext,
  type CampaignActions,
  type CampaignSnapshot,
  type EntryPicker,
  type ModuleHostBridge,
  type ProseBlockPicker,
} from '@solo-rpg/module-sdk/client'
import type { GameModulesState } from '@solo-rpg/shared'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import * as api from '../utils/api'
import { ModuleHostInternalContext, PanelElements, SlotStore, panelKey, type ModuleHostInternal, type OpenGenerator, type PanelRef } from './context'
import { GenerationRunModal, GenerationRunsModal } from './GenerationRunModal'
import { ModuleRoot } from './ModuleRoot'
import ModulesModal from './ModulesModal'
import { MAIN_WINDOW, detachedDefaultBox, loadPanelLayout, savePanelLayout, type PanelLayout } from './panelLayout'
import PanelWindows, { type PinnedPanel } from './PanelWindows'
import { openPipWindow } from './pipWindow'
import { enabledClientModules, enabledManifests, moduleSettings } from './registry'
import type { ModuleRuntime } from './runtime'

/** Zvýraznění (replik nebo bloků prózy) podle modulů; `focus` = naposledy zvýrazněné */
interface HighlightState {
  byModule: Readonly<Record<string, string>>
  focus: string | null
}
const NO_HIGHLIGHT_STATE: HighlightState = { byModule: {}, focus: null }

function updateHighlight(prev: HighlightState, moduleId: string, id: string | null): HighlightState {
  if ((prev.byModule[moduleId] ?? null) === id) return prev
  const byModule = { ...prev.byModule }
  if (id) byModule[moduleId] = id
  else delete byModule[moduleId]
  return { byModule, focus: id ?? (prev.focus && Object.values(byModule).includes(prev.focus) ? prev.focus : null) }
}

interface ModuleHostProviderProps {
  gameName: string
  /** Stav modulů kampaně (`setup.modules`) */
  modules: GameModulesState
  onModulesChange: (modules: GameModulesState) => void
  snapshot: CampaignSnapshot
  actions: Omit<CampaignActions, 'openPanel' | 'closePanel' | 'showGenerationRun'>
  runtime: ModuleRuntime
  children: ReactNode
}

/**
 * Host modulů v editoru kampaně (docs/ARCHITECTURE_MODULES.md §8): drží kontexty pro hooky modulů, kořeny zapnutých
 * modulů (portály do slotů a panelů), okna panelů a dialog „Moduly“.
 */
export default function ModuleHostProvider({ gameName, modules, onModulesChange, snapshot, actions, runtime, children }: ModuleHostProviderProps) {
  const [slots] = useState(() => new SlotStore())
  const [elements] = useState(() => new PanelElements())
  const [modalOpen, setModalOpen] = useState(false)
  const [focused, setFocused] = useState<string | null>(null)
  const [generator, setGenerator] = useState<OpenGenerator | null>(null)
  const [generationVersion, setGenerationVersion] = useState(0)
  const [runModal, setRunModal] = useState<{ game: string; runId: string } | null>(null)
  const [runsModal, setRunsModal] = useState<{ game: string; sceneId: string } | null>(null)
  /** Zapnutý režim výběru replik (`useEntryPicker`) a modul, kterému patří */
  const [picker, setPicker] = useState<{ moduleId: string; picker: EntryPicker } | null>(null)
  /** Zvýrazněné repliky (`useEntryHighlight`) podle modulů; `focus` = naposledy zvýrazněná (na ni se scéna posune) */
  const [highlight, setHighlight] = useState<HighlightState>(NO_HIGHLIGHT_STATE)
  /** Moduly, které chtějí id textových bloků prózy (`useProseBlockIds`) */
  const [blockIdModules, setBlockIdModules] = useState<ReadonlySet<string>>(() => new Set())
  const [blockPicker, setBlockPicker] = useState<{ moduleId: string; picker: ProseBlockPicker } | null>(null)
  const [blockHighlight, setBlockHighlight] = useState<HighlightState>(NO_HIGHLIGHT_STATE)
  const currentSceneId = snapshot.currentScene?.id ?? null
  // Přepnutí scény (nebo kampaně) zavře dialog generátoru – generoval by do jiné scény, než pro kterou byl otevřen
  if (generator && generator.sceneId !== currentSceneId) {
    setGenerator(null)
    setGenerationVersion(v => v + 1)
  }
  const [layoutState, setLayoutState] = useState(() => ({ game: gameName, layout: loadPanelLayout(gameName) }))
  if (layoutState.game !== gameName) setLayoutState({ game: gameName, layout: loadPanelLayout(gameName) })
  const layout = layoutState.layout
  /** Panel připnutý do okna navrchu (Document PiP, §8.4) – nejvýš jeden, prohlížeč víc oken navrchu nedovolí */
  const [pinned, setPinned] = useState<PinnedPanel | null>(null)

  const latest = useRef({ actions, onModulesChange, layout, pinned })
  useEffect(() => { latest.current = { actions, onModulesChange, layout, pinned } })

  // Zavření okna navrchu (✕, nebo ho prohlížeč zavřel kvůli novému) vrátí panel na jeho místo
  useEffect(() => {
    if (!pinned) return
    const onClose = () => setPinned(p => (p?.win === pinned.win ? null : p))
    pinned.win.addEventListener('pagehide', onClose)
    return () => pinned.win.removeEventListener('pagehide', onClose)
  }, [pinned])

  // Odchod z editoru kampaně okno navrchu zavře – panel bez hostu nemá co ukazovat
  useEffect(() => () => latest.current.pinned?.win.close(), [])

  useEffect(() => { savePanelLayout(layoutState.game, layoutState.layout) }, [layoutState])

  const updateLayout = useCallback((change: (layout: PanelLayout) => PanelLayout) => {
    setLayoutState(state => ({ ...state, layout: change(state.layout) }))
  }, [])

  const enabled = useMemo(() => enabledClientModules(modules), [modules])
  const manifests = useMemo(() => enabledManifests(modules), [modules])
  const settingsById = useMemo(
    () => new Map(enabled.map(m => [m.manifest.id, moduleSettings(m.manifest, modules)])),
    [enabled, modules],
  )
  const panels = useMemo<PanelRef[]>(
    () => enabled.flatMap(m => (m.panels ?? []).map(panel => ({ key: panelKey(m.manifest.id, panel.id), moduleId: m.manifest.id, panel }))),
    [enabled],
  )

  // Panel, který už není (vypnutý modul, jiná kampaň), nemá v okně navrchu co dělat
  useEffect(() => {
    if (pinned && (pinned.game !== gameName || !panels.some(p => p.key === pinned.key))) pinned.win.close()
  }, [pinned, panels, gameName])

  const pinPanel = useCallback(async (key: string, from: Element) => {
    const ref = panels.find(p => p.key === key)
    if (!ref) return
    const box = latest.current.layout.boxes[key] ?? ref.panel.detachedBox ?? detachedDefaultBox(0)
    try {
      const win = await openPipWindow(from, { title: `${ref.panel.icon} ${ref.panel.title}`, width: box.width, height: box.height })
      if (win) setPinned({ key, game: gameName, win })
      else latest.current.actions.notify('Okno navrchu umí jen Chrome a Edge.', 'error')
    } catch (error) {
      latest.current.actions.notify(`Okno navrchu se nepodařilo otevřít: ${error instanceof Error ? error.message : String(error)}`, 'error')
    }
  }, [panels, gameName])

  // Nová verze obrázků (nahraný / vyměněný portrét) → nové URL v modulech
  const assetVersion = api.useAssetVersion()

  const bridge = useMemo<ModuleHostBridge>(() => ({
    gameName,
    actions: {
      reload: () => latest.current.actions.reload(),
      notify: (message, kind) => latest.current.actions.notify(message, kind),
      insertIntoScene: (content, options) => latest.current.actions.insertIntoScene(content, options),
      updateSceneEntry: (entryId, change) => latest.current.actions.updateSceneEntry(entryId, change),
      saveProse: () => latest.current.actions.saveProse(),
      clearProseBlockIds: () => latest.current.actions.clearProseBlockIds(),
      truncateProse: fromBlockId => latest.current.actions.truncateProse(fromBlockId),
      refreshGraph: () => latest.current.actions.refreshGraph(),
      revertGraphChange: changeId => latest.current.actions.revertGraphChange(changeId),
      revertGraphRun: runId => latest.current.actions.revertGraphRun(runId),
      openSceneEnd: () => latest.current.actions.openSceneEnd(),
      showGenerationRun: runId => setRunModal({ game: gameName, runId }),
    },
    openPanel(moduleId, panelId) {
      const key = panelKey(moduleId, panelId)
      const pin = latest.current.pinned
      if (pin?.key === key) {
        pin.win.focus()
        return
      }
      if (latest.current.layout.detached.includes(key)) {
        setFocused(key)
        return
      }
      updateLayout(l => ({ ...l, open: true, active: key }))
      setFocused(MAIN_WINDOW)
    },
    closePanel(moduleId, panelId) {
      const key = panelKey(moduleId, panelId)
      const pin = latest.current.pinned
      if (pin?.key === key) {
        pin.win.close()
        return
      }
      updateLayout(l => {
        if (l.detached.includes(key)) return { ...l, detached: l.detached.filter(k => k !== key) }
        return l.active === key ? { ...l, open: false } : l
      })
    },
    async saveSettings(moduleId, settings) {
      latest.current.onModulesChange(await api.updateModuleState(gameName, moduleId, { settings }))
    },
    request: (moduleId, method, path, body) => api.moduleRequest(gameName, moduleId, method, path, body),
    assetUrl: ref => api.assetUrl(gameName, ref, assetVersion),
    subscribe: (name, handler) => runtime.subscribe(name, handler),
    addEmptySubmitAction: (moduleId, action) => runtime.addEmptySubmitAction(moduleId, action),
    setEntryPicker: (moduleId, next) =>
      setPicker(prev => (next ? { moduleId, picker: next } : prev?.moduleId === moduleId ? null : prev)),
    setEntryHighlight: (moduleId, entryId) => setHighlight(prev => updateHighlight(prev, moduleId, entryId)),
    setProseBlockIds: (moduleId, on) =>
      setBlockIdModules(prev => {
        if (prev.has(moduleId) === on) return prev
        const next = new Set(prev)
        if (on) next.add(moduleId)
        else next.delete(moduleId)
        return next
      }),
    setProseBlockPicker: (moduleId, next) =>
      setBlockPicker(prev => (next ? { moduleId, picker: next } : prev?.moduleId === moduleId ? null : prev)),
    setProseBlockHighlight: (moduleId, blockId) => setBlockHighlight(prev => updateHighlight(prev, moduleId, blockId)),
  }), [gameName, runtime, updateLayout, assetVersion])
  const entryHighlight = useMemo(() => ({ ids: new Set(Object.values(highlight.byModule)), focus: highlight.focus }), [highlight])
  const proseBlocks = useMemo(() => ({
    ids: blockIdModules.size > 0,
    picker: blockPicker?.picker ?? null,
    highlight: { ids: new Set(Object.values(blockHighlight.byModule)), focus: blockHighlight.focus },
  }), [blockIdModules, blockPicker, blockHighlight])

  const closeGenerator = useCallback(() => {
    setGenerator(null)
    setGenerationVersion(v => v + 1)
  }, [])

  const panelsOpen = layout.open && panels.length > 0
  const internal = useMemo<ModuleHostInternal>(() => ({
    gameName,
    modules,
    enabled,
    enabledManifests: manifests,
    slots,
    panels,
    panelsOpen,
    togglePanels: () => {
      if (!panelsOpen) setFocused(MAIN_WINDOW)
      updateLayout(l => ({ ...l, open: !panelsOpen }))
    },
    modulesModalOpen: modalOpen,
    openModulesModal: () => setModalOpen(true),
    openGenerator: (moduleId, generatorId) => {
      if (currentSceneId) setGenerator({ moduleId, generatorId, sceneId: currentSceneId })
    },
    openGenerationRuns: () => {
      if (currentSceneId) setRunsModal({ game: gameName, sceneId: currentSceneId })
    },
    generationVersion,
    entryPicker: picker?.picker ?? null,
    entryHighlight,
    proseBlocks,
  }), [gameName, modules, enabled, manifests, slots, panels, panelsOpen, modalOpen, updateLayout, currentSceneId, generationVersion, picker, entryHighlight, proseBlocks])

  const reportError = useCallback((message: string) => latest.current.actions.notify(message, 'error'), [])

  return (
    <CampaignSnapshotContext.Provider value={snapshot}>
      <ModuleHostBridgeContext.Provider value={bridge}>
        <ModuleHostInternalContext.Provider value={internal}>
          {children}
          {enabled.map(module => (
            <ModuleRoot
              key={`${gameName}:${module.manifest.id}`}
              module={module}
              settings={settingsById.get(module.manifest.id)}
              slots={slots}
              elements={elements}
              generator={generator?.moduleId === module.manifest.id
                ? { generatorId: generator.generatorId, sceneId: generator.sceneId, close: closeGenerator }
                : null}
              onError={reportError}
            />
          ))}
          {panels.length > 0 && (
            <PanelWindows
              key={gameName}
              panels={panels}
              elements={elements}
              layout={layout}
              focused={focused}
              update={updateLayout}
              focus={setFocused}
              pinned={pinned}
              onPin={pinPanel}
            />
          )}
          {modalOpen && (
            <ModulesModal gameName={gameName} modules={modules} onModulesChange={onModulesChange} onClose={() => setModalOpen(false)} />
          )}
          {runsModal && (
            <GenerationRunsModal
              game={runsModal.game}
              sceneId={runsModal.sceneId}
              onOpenRun={runId => setRunModal({ game: runsModal.game, runId })}
              onClose={() => setRunsModal(null)}
            />
          )}
          {runModal && <GenerationRunModal key={`${runModal.game}:${runModal.runId}`} game={runModal.game} runId={runModal.runId} onClose={() => setRunModal(null)} />}
        </ModuleHostInternalContext.Provider>
      </ModuleHostBridgeContext.Provider>
    </CampaignSnapshotContext.Provider>
  )
}
