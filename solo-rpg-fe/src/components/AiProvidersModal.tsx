import { useCallback, useEffect, useState } from 'react'
import type { AiCorrectionSettings, AiProviderId, AiSettings } from '@solo-rpg/shared'
import * as api from '../utils/api'
import { inputClass } from '../utils/forms'
import AiCorrectionTab, { type AiModelList } from './AiCorrectionTab'
import AiRequestHistory from './AiRequestHistory'

interface AiProvidersModalProps {
  onClose: () => void
}

type ModelList = AiModelList

const formatContext = (tokens: number) => `${Math.round(tokens / 1000)}k tokenů`

/**
AI„AI provideři“: seznam providerů daných natvrdo v aplikaci. U každého je vidět připojení (adresa API,
 * stav klíče z `.env`) a dá se u něj zvolit model; jeden provider je aktivní a používají ho všechny AI funkce.
 * Nastavení je společné pro všechny hry.
 */
export default function AiProvidersModal({ onClose }: AiProvidersModalProps) {
  const [settings, setSettings] = useState<AiSettings | null>(null)
  const [active, setActive] = useState<AiProviderId | null>(null)
  const [models, setModels] = useState<Partial<Record<AiProviderId, string>>>({})
  const [expanded, setExpanded] = useState<AiProviderId | null>(null)
  const [lists, setLists] = useState<Partial<Record<AiProviderId, ModelList>>>({})
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [tab, setTab] = useState<'providers' | 'correction' | 'history'>('providers')
  const [correction, setCorrection] = useState<AiCorrectionSettings | null>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const loadModels = useCallback((id: AiProviderId) => {
    setLists(prev => ({ ...prev, [id]: { status: 'loading' } }))
    api.listAiModels(id)
      .then(found => setLists(prev => ({ ...prev, [id]: { status: 'ready', models: found } })))
      .catch((err: unknown) => setLists(prev => ({ ...prev, [id]: { status: 'error', message: err instanceof Error ? err.message : 'Seznam modelů se nepodařilo načíst.' } })))
  }, [])

  useEffect(() => {
    let cancelled = false
    api.getAiSettings()
      .then(loaded => {
        if (cancelled) return
        setSettings(loaded)
        setActive(loaded.activeProvider)
        setModels(Object.fromEntries(loaded.providers.map(p => [p.id, p.model])))
        setExpanded(loaded.activeProvider)
        setCorrection(loaded.correction)
        loadModels(loaded.activeProvider)
      })
      .catch((err: unknown) => { if (!cancelled) setError(err instanceof Error ? err.message : 'Nastavení AI se nepodařilo načíst.') })
    return () => { cancelled = true }
  }, [loadModels])

  const toggle = (id: AiProviderId) => {
    const next = expanded === id ? null : id
    setExpanded(next)
    if (next && !lists[next]) loadModels(next)
  }

  const correctionDirty = settings !== null && correction !== null && (correction.enabled !== settings.correction.enabled || correction.provider !== settings.correction.provider || correction.model.trim() !== settings.correction.model)
  const dirty = settings !== null && (active !== settings.activeProvider || settings.providers.some(p => (models[p.id] ?? '').trim() !== p.model) || correctionDirty)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (saving || !settings || !active) return
    setSaving(true)
    setError(null)
    try {
      await api.saveAiSettings({ activeProvider: active, models, correction: correction ?? undefined })
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Uložení nastavení AI selhalo.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4" onClick={onClose}>
      <form
        onSubmit={handleSubmit}
        className={`bg-[#111] border-2 border-[var(--accent)]/60 rounded-xl p-6 max-w-full max-h-full overflow-y-auto flex flex-col gap-4 text-left ${tab === 'history' ? 'w-[1100px]' : 'w-[720px]'}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-4 flex-wrap">
          <h2 className="text-xl font-bold text-[var(--accent)]">🧠 Nastavení AI</h2>
          <div className="flex gap-1 text-sm">
            {([['providers', 'Provideři'], ['correction', `✍️ Korekce${settings?.correction.enabled ? ' ●' : ''}`], ['history', '📊 Historie a spotřeba']] as const).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => setTab(value)}
                className={`px-3 py-1 rounded-lg border cursor-pointer transition-colors ${
                  tab === value ? 'border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--accent)]' : 'border-[var(--accent)]/30 text-[var(--text)] opacity-70 hover:opacity-100'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {tab === 'history' && <AiRequestHistory />}

        {tab === 'correction' && settings && correction && (
          <AiCorrectionTab settings={settings} value={correction} onChange={setCorrection} lists={lists} onLoadModels={loadModels} />
        )}
        {tab === 'correction' && !settings && !error && <p className="text-sm text-[var(--text)] opacity-70">Načítám…</p>}

        {tab === 'providers' && (
        <p className="text-sm text-[var(--text)] opacity-80">
          Přes koho aplikace volá AI a jaký model u něj používá. Aktivního providera používají všechny AI funkce
          (vypravěč, shrnutí scén, výběr kontextu, próza). Nastavení je společné pro všechny hry; API klíče zůstávají
          v souboru <code>solo-rpg-be/.env</code>.
        </p>
        )}

        {tab === 'providers' && !settings && !error && <p className="text-sm text-[var(--text)] opacity-70">Načítám…</p>}

        {tab === 'providers' && settings?.providers.map(provider => {
          const isActive = active === provider.id
          const isOpen = expanded === provider.id
          const model = models[provider.id] ?? ''
          const list = lists[provider.id]
          const known = list?.status === 'ready' ? list.models.find(m => m.id === model.trim()) : undefined
          return (
            <section
              key={provider.id}
              className={`rounded-lg border transition-colors ${isActive ? 'border-cyan-400/80 bg-cyan-500/5' : 'border-[var(--accent)]/30'}`}
            >
              <div className="flex items-center gap-3 px-3 py-2">
                <label className="flex items-center gap-2 cursor-pointer select-none text-sm text-[var(--text)]" title="Používat tohoto providera pro všechny AI funkce">
                  <input
                    type="radio"
                    name="ai-provider"
                    checked={isActive}
                    onChange={() => setActive(provider.id)}
                    className="w-4 h-4 accent-cyan-400 cursor-pointer"
                  />
                  <span className="font-semibold text-base text-[var(--accent)]">{provider.label}</span>
                </label>
                {isActive && <span className="text-xs px-2 py-0.5 rounded-full bg-cyan-500/20 text-cyan-200">aktivní</span>}
                <span
                  className={`text-xs ${provider.hasApiKey ? 'text-emerald-300' : 'text-amber-300'}`}
                  title={provider.hasApiKey ? `Klíč ${provider.apiKeyEnv} je vyplněný v solo-rpg-be/.env` : `Doplň ${provider.apiKeyEnv} do solo-rpg-be/.env a restartuj server`}
                >
                  {provider.hasApiKey ? '🔑 klíč nastaven' : '⚠️ chybí API klíč'}
                </span>
                <button
                  type="button"
                  onClick={() => toggle(provider.id)}
                  title={isOpen ? 'Skrýt nastavení providera' : 'Zobrazit nastavení providera'}
                  className="ml-auto flex items-center gap-2 min-w-0 text-sm text-[var(--text)] opacity-80 hover:opacity-100 transition-opacity cursor-pointer"
                >
                  <code className="truncate max-w-[260px]">{model.trim() || provider.defaultModel}</code>
                  <span className="text-[var(--accent)]">{isOpen ? '▲' : '▼'}</span>
                </button>
              </div>

              {isOpen && (
                <div className="flex flex-col gap-3 px-3 pb-3 pt-1 border-t border-[var(--accent)]/20 text-sm text-[var(--text)]">
                  <p className="opacity-80">{provider.description}</p>
                  {isActive && !provider.hasApiKey && (
                    <p className="text-amber-300">
                      Bez klíče AI nepoběží – doplň <code>{provider.apiKeyEnv}</code> do <code>solo-rpg-be/.env</code> a restartuj server.
                    </p>
                  )}

                  <label className="flex flex-col gap-1">
                    <span className="flex items-center gap-2 flex-wrap">
                      Model
                      {list?.status === 'loading' && <span className="text-xs opacity-60">načítám katalog…</span>}
                      {list?.status === 'ready' && <span className="text-xs opacity-60">{list.models.length} modelů v katalogu – piš a vybírej z nápovědy</span>}
                      <button
                        type="button"
                        onClick={() => loadModels(provider.id)}
                        disabled={list?.status === 'loading'}
                        title="Načíst znovu katalog modelů od providera"
                        className="text-xs px-2 py-0.5 rounded-md border border-[var(--accent)]/40 hover:border-[var(--accent)] transition-colors disabled:opacity-50 cursor-pointer"
                      >
                        ↻ Katalog
                      </button>
                      {model.trim() !== provider.defaultModel && (
                        <button
                          type="button"
                          onClick={() => setModels(prev => ({ ...prev, [provider.id]: provider.defaultModel }))}
                          title={`Vrátit výchozí model (${provider.defaultModel})`}
                          className="text-xs px-2 py-0.5 rounded-md border border-[var(--accent)]/40 hover:border-[var(--accent)] transition-colors cursor-pointer"
                        >
                          ↩ Výchozí
                        </button>
                      )}
                    </span>
                    <input
                      type="text"
                      list={`ai-models-${provider.id}`}
                      value={model}
                      onChange={(e) => setModels(prev => ({ ...prev, [provider.id]: e.target.value }))}
                      placeholder={provider.defaultModel}
                      spellCheck={false}
                      className={`${inputClass} font-mono text-sm`}
                    />
                    <datalist id={`ai-models-${provider.id}`}>
                      {list?.status === 'ready' && list.models.map(m => (
                        <option key={m.id} value={m.id}>
                          {m.name !== m.id ? m.name : ''}{m.contextLength ? ` · ${formatContext(m.contextLength)}` : ''}
                        </option>
                      ))}
                    </datalist>
                    {list?.status === 'error' && <span className="text-xs text-amber-300">{list.message}</span>}
                    {known && (
                      <span className="text-xs text-emerald-300">
                        ✓ {known.name}{known.contextLength ? ` · kontext ${formatContext(known.contextLength)}` : ''}
                      </span>
                    )}
                    {list?.status === 'ready' && !known && model.trim() && (
                      <span className="text-xs text-amber-300">Model „{model.trim()}“ v katalogu providera není – zkontroluj id (uložit ho přesto můžeš).</span>
                    )}
                  </label>

                  <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs opacity-80">
                    <dt>Adresa API</dt>
                    <dd><code>{provider.baseUrl}</code></dd>
                    <dt>API klíč</dt>
                    <dd><code>{provider.apiKeyEnv}</code> v <code>solo-rpg-be/.env</code> – {provider.hasApiKey ? 'vyplněný' : 'chybí'}</dd>
                    <dt>Výchozí model</dt>
                    <dd><code>{provider.defaultModel}</code></dd>
                    <dt>Katalog</dt>
                    <dd>
                      <a href={provider.modelsUrl} target="_blank" rel="noreferrer" className="text-cyan-300 hover:underline">{provider.modelsUrl}</a>
                    </dd>
                  </dl>
                </div>
              )}
            </section>
          )
        })}

        {error && <p className="text-sm text-red-300">{error}</p>}

        <div className="flex gap-3 justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-[var(--accent)]/40 text-[var(--text)] hover:border-[var(--accent)] transition-colors"
          >
            {dirty ? 'Zrušit' : 'Zavřít'}
          </button>
          <button
            type="submit"
            disabled={saving || !dirty}
            className={`px-4 py-2 rounded-lg bg-[var(--accent)] text-white font-semibold hover:opacity-80 transition-opacity disabled:opacity-50 ${tab === 'history' && !dirty ? 'hidden' : ''}`}
          >
            {saving ? 'Ukládám…' : 'Uložit'}
          </button>
        </div>
      </form>
    </div>
  )
}
