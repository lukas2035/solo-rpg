import type { ModuleManifest } from '@solo-rpg/module-sdk'
import { ModuleScopeContext, type ClientModule } from '@solo-rpg/module-sdk/client'
import { useEscapeKey } from '@solo-rpg/module-sdk/ui'
import type { GameModulesState } from '@solo-rpg/shared'
import { useEffect, useMemo, useRef, useState } from 'react'
import * as api from '../utils/api'
import { ModuleErrorBoundary } from './ModuleRoot'
import { MODULE_MANIFESTS, clientModuleById, isEnabled, manifestById, moduleSettings } from './registry'

interface ModulesModalProps {
  gameName: string
  modules: GameModulesState
  onModulesChange: (modules: GameModulesState) => void
  onClose: () => void
}

const SETTINGS_DEBOUNCE_MS = 500

const errorMessage = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback)

/** Dialog „Moduly“ – zapnutí / vypnutí modulů kampaně, jejich nastavení a smazání dat (docs/ARCHITECTURE_MODULES.md §8.5) */
export default function ModulesModal({ gameName, modules, onModulesChange, onClose }: ModulesModalProps) {
  const [error, setError] = useState<string | null>(null)
  const [info, setInfo] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  /** Má modul v kampani uložená data (`undefined` = ještě nevíme) */
  const [hasData, setHasData] = useState<Record<string, boolean>>({})
  useEscapeKey(onClose)

  const loadDataInfo = (ids: string[]) => {
    for (const id of ids) {
      api.getModuleDataInfo(gameName, id)
        .then(result => setHasData(prev => ({ ...prev, [id]: result.hasData })))
        .catch(() => { /* bez informace se tlačítko smazání jen neukáže */ })
    }
  }

  useEffect(() => {
    loadDataInfo(MODULE_MANIFESTS.map(m => m.id))
    // jen při otevření dialogu
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameName])

  const toggle = async (manifest: ModuleManifest, enabled: boolean) => {
    setBusy(manifest.id)
    setError(null)
    setInfo(null)
    try {
      const next = await api.updateModuleState(gameName, manifest.id, { enabled })
      const alsoEnabled = enabled
        ? MODULE_MANIFESTS.filter(m => m.id !== manifest.id && isEnabled(next, m.id) && !isEnabled(modules, m.id))
        : []
      onModulesChange(next)
      if (alsoEnabled.length > 0) {
        setInfo(`S modulem „${manifest.name}“ se zapnul i ${alsoEnabled.map(m => `„${m.name}“`).join(', ')}, který vyžaduje.`)
      }
      if (!enabled) loadDataInfo([manifest.id])
    } catch (err) {
      setError(errorMessage(err, `Modul „${manifest.name}“ se nepodařilo ${enabled ? 'zapnout' : 'vypnout'}.`))
    } finally {
      setBusy(null)
    }
  }

  const deleteData = async (manifest: ModuleManifest) => {
    if (!window.confirm(`Smazat všechna data modulu „${manifest.name}“ v této kampani (včetně nastavení)? Nejde to vrátit.`)) return
    setBusy(manifest.id)
    setError(null)
    setInfo(null)
    try {
      await api.deleteModuleData(gameName, manifest.id)
      const next = { ...modules }
      delete next[manifest.id]
      onModulesChange(next)
      setHasData(prev => ({ ...prev, [manifest.id]: false }))
    } catch (err) {
      setError(errorMessage(err, `Data modulu „${manifest.name}“ se nepodařilo smazat.`))
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4" onClick={onClose}>
      <div
        className="bg-[#111] border-2 border-[var(--accent)]/60 rounded-xl p-6 w-[720px] max-w-full max-h-full overflow-y-auto flex flex-col gap-4 text-left text-sm text-[var(--text)]"
        onClick={e => e.stopPropagation()}
      >
        <h2 className="text-xl font-bold text-[var(--accent)]">🧩 Moduly</h2>
        <p className="opacity-70">Rozšíření aplikace zapínaná pro tuto kampaň. Změny se ukládají hned.</p>

        {error && <p className="px-3 py-2 rounded-lg border border-red-500/60 bg-red-500/10 text-red-300">{error}</p>}
        {info && <p className="px-3 py-2 rounded-lg border border-[var(--accent)]/40 bg-[var(--accent)]/10">{info}</p>}

        {MODULE_MANIFESTS.length === 0 && <p className="opacity-70">V aplikaci zatím nejsou žádné moduly.</p>}

        <ul className="flex flex-col gap-3">
          {MODULE_MANIFESTS.map(manifest => {
            const enabled = isEnabled(modules, manifest.id)
            const dependents = MODULE_MANIFESTS.filter(m => isEnabled(modules, m.id) && m.requires?.includes(manifest.id))
            const locked = enabled && dependents.length > 0
            const requires = (manifest.requires ?? []).map(id => manifestById(id)?.name ?? id)
            const client = clientModuleById(manifest.id)
            return (
              <li key={manifest.id} className="rounded-lg border border-[var(--accent)]/30 p-3 flex flex-col gap-2">
                <label className={`flex items-start gap-3 ${locked || busy === manifest.id ? '' : 'cursor-pointer'}`}>
                  <input
                    type="checkbox"
                    className="mt-1 accent-[var(--accent)]"
                    checked={enabled}
                    disabled={locked || busy !== null}
                    onChange={e => void toggle(manifest, e.target.checked)}
                    title={locked ? `Nejde vypnout – vyžaduje ho ${dependents.map(m => `„${m.name}“`).join(', ')}.` : undefined}
                  />
                  <span className="text-2xl leading-none">{manifest.icon}</span>
                  <span className="flex-1 min-w-0 flex flex-col gap-0.5">
                    <span className="font-semibold text-[var(--accent)]">
                      {manifest.name}
                      {manifest.experimental && (
                        <span className="ml-2 px-1.5 py-0.5 rounded border border-amber-400/60 text-amber-300 text-[10px] font-normal uppercase tracking-wide">
                          experimentální
                        </span>
                      )}
                    </span>
                    <span className="opacity-80">{manifest.description}</span>
                    {requires.length > 0 && <span className="text-xs opacity-60">Vyžaduje: {requires.join(', ')}</span>}
                    {locked && (
                      <span className="text-xs opacity-60">Nejde vypnout, dokud je zapnutý {dependents.map(m => `„${m.name}“`).join(', ')}.</span>
                    )}
                  </span>
                </label>

                {!enabled && hasData[manifest.id] && (
                  <div className="flex items-center gap-3 pl-7 text-xs">
                    <span className="opacity-70">Modul je vypnutý, data zůstávají uložená.</span>
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => void deleteData(manifest)}
                      className="px-2 py-1 rounded border border-red-500/50 text-red-300 hover:bg-red-500/20 disabled:opacity-50 cursor-pointer"
                    >
                      Smazat data modulu
                    </button>
                  </div>
                )}

                {enabled && manifest.settings && client?.Settings && (
                  <ModuleSettingsSection
                    gameName={gameName}
                    manifest={manifest}
                    module={client}
                    modules={modules}
                    onModulesChange={onModulesChange}
                  />
                )}
              </li>
            )
          })}
        </ul>

        <div className="flex justify-end">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg border border-[var(--accent)]/40 hover:border-[var(--accent)] transition-colors">
            Zavřít
          </button>
        </div>
      </div>
    </div>
  )
}

interface ModuleSettingsSectionProps {
  gameName: string
  manifest: ModuleManifest
  module: ClientModule
  modules: GameModulesState
  onModulesChange: (modules: GameModulesState) => void
}

/** Rozbalitelný formulář nastavení modulu; změny se ukládají s prodlevou, neuložené se odešlou i při zavření */
function ModuleSettingsSection({ gameName, manifest, module, modules, onModulesChange }: ModuleSettingsSectionProps) {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState(() => moduleSettings(manifest, modules))
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const pending = useRef<{ value: unknown; timer: ReturnType<typeof setTimeout> } | null>(null)
  const latest = useRef({ gameName, onModulesChange })
  useEffect(() => { latest.current = { gameName, onModulesChange } })

  const save = async (value: unknown) => {
    setSaving(true)
    try {
      latest.current.onModulesChange(await api.updateModuleState(latest.current.gameName, manifest.id, { settings: value }))
      setError(null)
    } catch (err) {
      setError(errorMessage(err, 'Nastavení modulu se nepodařilo uložit.'))
    } finally {
      setSaving(false)
    }
  }

  useEffect(() => () => {
    // Zavření dialogu nesmí zahodit poslední změnu
    if (!pending.current) return
    clearTimeout(pending.current.timer)
    const value = pending.current.value
    api.updateModuleState(latest.current.gameName, manifest.id, { settings: value })
      .then(next => latest.current.onModulesChange(next))
      .catch((err: unknown) => console.error(`[moduly] nastavení modulu ${manifest.id} se neuložilo`, err))
  }, [manifest.id])

  const onChange = (value: unknown) => {
    setDraft(value)
    if (pending.current) clearTimeout(pending.current.timer)
    pending.current = null
    const parsed = manifest.settings?.schema.safeParse(value)
    if (parsed && !parsed.success) {
      setError(parsed.error.issues.map(issue => (issue.path.length ? `${issue.path.join('.')}: ${issue.message}` : issue.message)).join('; '))
      return
    }
    setError(null)
    const valid = parsed ? parsed.data : value
    const timer = setTimeout(() => {
      pending.current = null
      void save(valid)
    }, SETTINGS_DEBOUNCE_MS)
    pending.current = { value: valid, timer }
  }

  const scope = useMemo(() => ({ id: manifest.id, settings: draft }), [manifest.id, draft])
  const Settings = module.Settings
  if (!Settings) return null

  return (
    <div className="pl-7 flex flex-col gap-2">
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        className="self-start text-xs text-[var(--accent)] opacity-80 hover:opacity-100 cursor-pointer"
      >
        {open ? '▾' : '▸'} Nastavení {saving && <span className="opacity-60">(ukládám…)</span>}
      </button>
      {error && <p className="text-xs text-red-300">{error}</p>}
      {open && (
        <div className="rounded-lg border border-[var(--accent)]/20 p-3">
          <ModuleScopeContext.Provider value={scope}>
            <ModuleErrorBoundary label={manifest.name}>
              <Settings value={draft} onChange={onChange} />
            </ModuleErrorBoundary>
          </ModuleScopeContext.Provider>
        </div>
      )}
    </div>
  )
}
