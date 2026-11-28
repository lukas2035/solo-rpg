import { useCallback, useEffect, useState } from 'react'
import type { AiModelInfo, AiProviderId, AiProviderInfo, GameAi } from '@solo-rpg/shared'
import * as api from '../utils/api'
import { inputClass } from '../utils/forms'

type ModelList = { status: 'loading' } | { status: 'ready'; models: AiModelInfo[] } | { status: 'error'; message: string }

interface AiEditModalProps {
  providers: AiProviderInfo[]
  /** Upravovaná AI; null = vytvoření nové */
  ai: GameAi | null
  /** Jména ostatních AI kampaně (jméno musí být unikátní) */
  takenNames: string[]
  /** Uloží AI do nastavení kampaně; při chybě vyhodí výjimku s hláškou pro uživatele */
  onSave: (ai: GameAi) => Promise<void>
  onClose: () => void
}

const formatContext = (tokens: number) => `${Math.round(tokens / 1000)}k tokenů`

/**
 * Dialog jedné AI kampaně: jméno, označení „zvládne necenzurovaný obsah“ a výběr providera s modelem.
 * Provideři jsou dané natvrdo v aplikaci; u vybraného se volí model z jeho katalogu (nebo ručně zadané id).
 */
export default function AiEditModal({ providers, ai, takenNames, onSave, onClose }: AiEditModalProps) {
  const [name, setName] = useState(ai?.name ?? '')
  const [uncensored, setUncensored] = useState(ai?.uncensored ?? false)
  const [provider, setProvider] = useState<AiProviderId>(ai?.provider ?? providers[0]?.id ?? 'openrouter')
  // Model se pamatuje pro každého providera zvlášť – přepnutí tam a zpět nic nesmaže
  const [models, setModels] = useState<Partial<Record<AiProviderId, string>>>(() => ({
    ...Object.fromEntries(providers.map(p => [p.id, p.defaultModel])),
    ...(ai ? { [ai.provider]: ai.model } : {}),
  }))
  const [lists, setLists] = useState<Partial<Record<AiProviderId, ModelList>>>({})
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Esc zavře jen tento dialog, ne i Nastavení AI pod ním
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      onClose()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])

  const loadModels = useCallback((id: AiProviderId) => {
    setLists(prev => ({ ...prev, [id]: { status: 'loading' } }))
    api.listAiModels(id)
      .then(found => setLists(prev => ({ ...prev, [id]: { status: 'ready', models: found } })))
      .catch((err: unknown) => setLists(prev => ({ ...prev, [id]: { status: 'error', message: err instanceof Error ? err.message : 'Seznam modelů se nepodařilo načíst.' } })))
  }, [])

  // Katalog modelů vybraného providera
  useEffect(() => {
    if (!lists[provider]) loadModels(provider)
  }, [provider, lists, loadModels])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    e.stopPropagation()
    if (saving) return
    const trimmedName = name.trim()
    const model = (models[provider] ?? '').trim()
    if (!trimmedName) { setError('Zadej jméno AI.'); return }
    if (takenNames.some(n => n.trim().toLocaleLowerCase('cs') === trimmedName.toLocaleLowerCase('cs'))) { setError(`AI se jménem „${trimmedName}“ už v kampani je. Zvol jiné jméno.`); return }
    if (!model) { setError('Zadej model, který má AI používat.'); return }
    setSaving(true)
    setError(null)
    try {
      await onSave({ id: ai?.id ?? `ai-${Date.now().toString(36)}`, name: trimmedName, uncensored, provider, model })
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Uložení AI selhalo.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-[60] bg-black/80 flex items-center justify-center p-4" onClick={(e) => { e.stopPropagation(); onClose() }}>
      <form
        onSubmit={handleSubmit}
        className="bg-[#111] border-2 border-cyan-500/60 rounded-xl p-6 w-[720px] max-w-full max-h-full overflow-y-auto flex flex-col gap-4 text-left text-sm text-[var(--text)]"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="text-xl font-bold text-cyan-300">{ai ? `Upravit AI – ${ai.name}` : 'Nová AI'}</h2>

        <label className="flex flex-col gap-1">
          Jméno AI
          <input
            type="text"
            autoFocus
            value={name}
            onChange={e => setName(e.target.value)}
            maxLength={60}
            placeholder="např. Necenzurovaná AI"
            className={inputClass}
          />
        </label>

        <div className="flex flex-col gap-1">
          <label className="flex items-center gap-2 cursor-pointer select-none">
            <input type="checkbox" checked={uncensored} onChange={e => setUncensored(e.target.checked)} className="w-4 h-4 accent-cyan-400 cursor-pointer" />
            <span>🔞 Zvládne necenzurovaný obsah</span>
          </label>
          {uncensored && (
            <span className="text-xs text-amber-200/90 pl-6">
              Aplikace to nekontroluje – níže musíš vybrat providera a model, který necenzurovaný obsah opravdu umožňuje.
            </span>
          )}
        </div>

        <div className="flex flex-col gap-2">
          <div>Provider a model</div>
          {providers.map(p => {
            const selected = provider === p.id
            const model = models[p.id] ?? ''
            const list = lists[p.id]
            const known = list?.status === 'ready' ? list.models.find(m => m.id === model.trim()) : undefined
            return (
              <section key={p.id} className={`rounded-lg border transition-colors ${selected ? 'border-cyan-400/80 bg-cyan-500/5' : 'border-[var(--accent)]/30'}`}>
                <label className="flex items-center gap-3 px-3 py-2 cursor-pointer select-none">
                  <input type="radio" name="ai-provider" checked={selected} onChange={() => setProvider(p.id)} className="w-4 h-4 accent-cyan-400 cursor-pointer" />
                  <span className="font-semibold text-base text-[var(--accent)]">{p.label}</span>
                  <span
                    className={`text-xs ${p.hasApiKey ? 'text-emerald-300' : 'text-amber-300'}`}
                    title={p.hasApiKey ? `Klíč ${p.apiKeyEnv} je vyplněný v solo-rpg-be/.env` : `Doplň ${p.apiKeyEnv} do solo-rpg-be/.env a restartuj server`}
                  >
                    {p.hasApiKey ? '🔑 klíč nastaven' : '⚠️ chybí API klíč'}
                  </span>
                  {!selected && <code className="ml-auto truncate max-w-[260px] opacity-60">{model.trim() || p.defaultModel}</code>}
                </label>

                {selected && (
                  <div className="flex flex-col gap-3 px-3 pb-3 pt-1 border-t border-[var(--accent)]/20">
                    <p className="opacity-80">{p.description}</p>
                    {!p.hasApiKey && (
                      <p className="text-amber-300">
                        Bez klíče tato AI nepoběží – doplň <code>{p.apiKeyEnv}</code> do <code>solo-rpg-be/.env</code> a restartuj server.
                      </p>
                    )}
                    <label className="flex flex-col gap-1">
                      <span className="flex items-center gap-2 flex-wrap">
                        Model
                        {list?.status === 'loading' && <span className="text-xs opacity-60">načítám katalog…</span>}
                        {list?.status === 'ready' && <span className="text-xs opacity-60">{list.models.length} modelů v katalogu – piš a vybírej z nápovědy</span>}
                        <button
                          type="button"
                          onClick={() => loadModels(p.id)}
                          disabled={list?.status === 'loading'}
                          title="Načíst znovu katalog modelů od providera"
                          className="text-xs px-2 py-0.5 rounded-md border border-[var(--accent)]/40 hover:border-[var(--accent)] transition-colors disabled:opacity-50 cursor-pointer"
                        >
                          ↻ Katalog
                        </button>
                        <a href={p.modelsUrl} target="_blank" rel="noreferrer" className="text-xs text-cyan-300 hover:underline">katalog na webu ↗</a>
                      </span>
                      <input
                        type="text"
                        list={`ai-edit-models-${p.id}`}
                        value={model}
                        onChange={e => setModels(prev => ({ ...prev, [p.id]: e.target.value }))}
                        placeholder={p.defaultModel}
                        spellCheck={false}
                        className={`${inputClass} font-mono text-sm`}
                      />
                      <datalist id={`ai-edit-models-${p.id}`}>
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
                  </div>
                )}
              </section>
            )
          })}
        </div>

        {error && <p className="text-red-300">{error}</p>}

        <div className="flex gap-3 justify-end">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg border border-[var(--accent)]/40 hover:border-[var(--accent)] transition-colors">
            Zrušit
          </button>
          <button type="submit" disabled={saving} className="px-4 py-2 rounded-lg bg-[var(--accent)] text-white font-semibold hover:opacity-80 transition-opacity disabled:opacity-50">
            {saving ? 'Ukládám…' : ai ? 'Uložit AI' : 'Vytvořit AI'}
          </button>
        </div>
      </form>
    </div>
  )
}
