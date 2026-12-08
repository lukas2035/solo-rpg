import { useCallback, useEffect, useRef, useState } from 'react'
import { AI_PROVIDER_KINDS, SPEECH_TEST_MAX_CHARS, aiKindOf, type AiKind, type AiModelInfo, type AiProviderId, type AiProviderInfo, type AiVoiceInfo, type GameAi } from '@solo-rpg/shared'
import * as api from '../utils/api'
import { inputClass } from '../utils/forms'

type ModelList = { status: 'loading' } | { status: 'ready'; models: AiModelInfo[] } | { status: 'error'; message: string }
type VoiceList = { status: 'loading' } | { status: 'ready'; voices: AiVoiceInfo[] } | { status: 'error'; message: string }
type Voice = NonNullable<GameAi['voice']>

interface AiEditModalProps {
  providers: AiProviderInfo[]
  /** Upravovaná AI; null = vytvoření nové */
  ai: GameAi | null
  /** Jména ostatních AI kampaně (jméno musí být unikátní) */
  takenNames: string[]
  /** Kampaň – jen do historie AI požadavků při vyzkoušení hlasu */
  game?: string
  /** Uloží AI do nastavení kampaně; při chybě vyhodí výjimku s hláškou pro uživatele */
  onSave: (ai: GameAi) => Promise<void>
  onClose: () => void
}

const formatContext = (tokens: number) => `${Math.round(tokens / 1000)}k tokenů`

const KIND_OPTIONS: [AiKind, string, string][] = [
  ['text', '💬 Textová', 'Generuje text – vypravěč, shrnutí, próza, korekce…'],
  ['speech', '🎙️ Hlasová', 'Namlouvá text zvoleným hlasem (převod textu na řeč).'],
]

const DEFAULT_TEST_TEXT = 'Noc byla tichá a teplá. Zastavila se ve dveřích, usmála se a tiše řekla: „Pojď dál.“'

/**
 * Dialog jedné AI kampaně: jméno, druh (textová / hlasová), označení „zvládne necenzurovaný obsah“ a výběr providera
 * s modelem. Provideři jsou dané natvrdo v aplikaci; u vybraného se volí model z jeho katalogu (nebo ručně zadané id).
 * Hlasová AI má navíc hlas z katalogu providera a jde vyzkoušet na krátkém textu.
 */
export default function AiEditModal({ providers, ai, takenNames, game, onSave, onClose }: AiEditModalProps) {
  const [name, setName] = useState(ai?.name ?? '')
  const [kind, setKind] = useState<AiKind>(ai ? aiKindOf(ai) : 'text')
  const [uncensored, setUncensored] = useState(ai?.uncensored ?? false)
  const firstOfKind = (k: AiKind) => providers.find(p => p.kind === k)?.id
  const [provider, setProvider] = useState<AiProviderId>(ai?.provider ?? firstOfKind('text') ?? 'openrouter')
  // Model se pamatuje pro každého providera zvlášť – přepnutí tam a zpět nic nesmaže
  const [models, setModels] = useState<Partial<Record<AiProviderId, string>>>(() => ({
    ...Object.fromEntries(providers.map(p => [p.id, p.defaultModel])),
    ...(ai ? { [ai.provider]: ai.model } : {}),
  }))
  const [lists, setLists] = useState<Partial<Record<AiProviderId, ModelList>>>({})
  const [voice, setVoice] = useState<Voice | null>(ai?.voice ?? null)
  const [voiceLists, setVoiceLists] = useState<Partial<Record<AiProviderId, VoiceList>>>({})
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

  const loadVoices = useCallback((id: AiProviderId) => {
    setVoiceLists(prev => ({ ...prev, [id]: { status: 'loading' } }))
    api.listAiVoices(id)
      .then(found => setVoiceLists(prev => ({ ...prev, [id]: { status: 'ready', voices: found } })))
      .catch((err: unknown) => setVoiceLists(prev => ({ ...prev, [id]: { status: 'error', message: err instanceof Error ? err.message : 'Seznam hlasů se nepodařilo načíst.' } })))
  }, [])

  // Katalog modelů (a u hlasové AI i hlasů) vybraného providera
  useEffect(() => {
    if (!lists[provider]) loadModels(provider)
  }, [provider, lists, loadModels])
  useEffect(() => {
    if (kind === 'speech' && AI_PROVIDER_KINDS[provider] === 'speech' && !voiceLists[provider]) loadVoices(provider)
  }, [kind, provider, voiceLists, loadVoices])

  const changeKind = (next: AiKind) => {
    setKind(next)
    if (AI_PROVIDER_KINDS[provider] !== next) {
      const first = firstOfKind(next)
      if (first) setProvider(first)
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    e.stopPropagation()
    if (saving) return
    const trimmedName = name.trim()
    const model = (models[provider] ?? '').trim()
    if (!trimmedName) { setError('Zadej jméno AI.'); return }
    if (takenNames.some(n => n.trim().toLocaleLowerCase('cs') === trimmedName.toLocaleLowerCase('cs'))) { setError(`AI se jménem „${trimmedName}“ už v kampani je. Zvol jiné jméno.`); return }
    if (!model) { setError('Zadej model, který má AI používat.'); return }
    if (kind === 'speech' && !voice) { setError('Vyber hlas, kterým má AI mluvit.'); return }
    setSaving(true)
    setError(null)
    try {
      const base = { id: ai?.id ?? `ai-${Date.now().toString(36)}`, name: trimmedName, kind, uncensored, provider, model }
      await onSave(kind === 'speech' && voice ? { ...base, voice } : base)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Uložení AI selhalo.')
    } finally {
      setSaving(false)
    }
  }

  const kindProviders = providers.filter(p => p.kind === kind)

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
            placeholder={kind === 'speech' ? 'např. Vypravěčka (hlas)' : 'např. Necenzurovaná AI'}
            className={inputClass}
          />
        </label>

        <div className="flex flex-col gap-1">
          <div>Druh AI</div>
          <div className="flex gap-2 flex-wrap">
            {KIND_OPTIONS.map(([value, label, hint]) => (
              <button
                key={value}
                type="button"
                onClick={() => changeKind(value)}
                disabled={!providers.some(p => p.kind === value)}
                title={hint}
                className={`px-3 py-1.5 rounded-lg border cursor-pointer transition-colors disabled:opacity-30 disabled:cursor-not-allowed ${
                  kind === value ? 'border-cyan-400 bg-cyan-500/15 text-cyan-200' : 'border-[var(--accent)]/30 opacity-70 hover:opacity-100'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <span className="text-xs opacity-70">{KIND_OPTIONS.find(([value]) => value === kind)?.[2]}{kind === 'speech' ? ' Hlasovou AI nejde přiřadit použitím, která generují text.' : ''}</span>
        </div>

        <div className="flex flex-col gap-1">
          <label className="flex items-center gap-2 cursor-pointer select-none">
            <input type="checkbox" checked={uncensored} onChange={e => setUncensored(e.target.checked)} className="w-4 h-4 accent-cyan-400 cursor-pointer" />
            <span>🔞 Zvládne necenzurovaný obsah</span>
          </label>
          {uncensored && (
            <span className="text-xs text-amber-200/90 pl-6">
              {kind === 'speech'
                ? 'Aplikace to nekontroluje – zkontroluj sám, že pravidla providera namlouvání takového textu povolují.'
                : 'Aplikace to nekontroluje – níže musíš vybrat providera a model, který necenzurovaný obsah opravdu umožňuje.'}
            </span>
          )}
        </div>

        <div className="flex flex-col gap-2">
          <div>Provider a model</div>
          {kindProviders.map(p => {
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
                    {kind === 'speech' && (
                      <SpeechFields
                        provider={p.id}
                        model={model.trim()}
                        voice={voice}
                        onVoiceChange={setVoice}
                        list={voiceLists[p.id]}
                        onReload={() => loadVoices(p.id)}
                        game={game}
                      />
                    )}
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

interface SpeechFieldsProps {
  provider: AiProviderId
  model: string
  voice: Voice | null
  onVoiceChange: (voice: Voice | null) => void
  list: VoiceList | undefined
  onReload: () => void
  game?: string
}

const voiceLabels = (v: AiVoiceInfo) => Object.values(v.labels).join(', ')

/** Hlas hlasové AI (z katalogu providera, s ukázkou) a vyzkoušení na krátkém textu – zkouška nic neukládá */
function SpeechFields({ provider, model, voice, onVoiceChange, list, onReload, game }: SpeechFieldsProps) {
  const [testText, setTestText] = useState(DEFAULT_TEST_TEXT)
  const [testing, setTesting] = useState(false)
  const [testError, setTestError] = useState<string | null>(null)
  const [playing, setPlaying] = useState<'preview' | 'test' | null>(null)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const urlRef = useRef<string | null>(null)

  const stop = useCallback(() => {
    audioRef.current?.pause()
    audioRef.current = null
    if (urlRef.current) URL.revokeObjectURL(urlRef.current)
    urlRef.current = null
    setPlaying(null)
  }, [])
  useEffect(() => stop, [stop])

  const play = (src: string, what: 'preview' | 'test', objectUrl = false) => {
    stop()
    if (objectUrl) urlRef.current = src
    const audio = new Audio(src)
    audioRef.current = audio
    audio.onended = () => { if (audioRef.current === audio) stop() }
    setPlaying(what)
    audio.play().catch((err: unknown) => {
      if (audioRef.current === audio) stop()
      setTestError(`Zvuk nejde přehrát: ${err instanceof Error ? err.message : String(err)}`)
    })
  }

  const runTest = async () => {
    if (!voice || !model || !testText.trim() || testing) return
    setTesting(true)
    setTestError(null)
    try {
      const audio = await api.testSpeech({ provider, model, voiceId: voice.id, text: testText.trim(), game })
      play(URL.createObjectURL(audio), 'test', true)
    } catch (err) {
      setTestError(err instanceof Error ? err.message : 'Vyzkoušení hlasu selhalo.')
    } finally {
      setTesting(false)
    }
  }

  const voices = list?.status === 'ready' ? list.voices : []
  const selected = voice ? voices.find(v => v.id === voice.id) : undefined
  const buttonClass = 'text-xs px-2 py-0.5 rounded-md border border-[var(--accent)]/40 hover:border-[var(--accent)] transition-colors disabled:opacity-50 cursor-pointer'

  return (
    <>
      <div className="flex flex-col gap-1">
        <span className="flex items-center gap-2 flex-wrap">
          Hlas
          {list?.status === 'loading' && <span className="text-xs opacity-60">načítám hlasy…</span>}
          {list?.status === 'ready' && <span className="text-xs opacity-60">{voices.length} hlasů ve tvém účtu</span>}
          <button type="button" onClick={onReload} disabled={list?.status === 'loading'} title="Načíst znovu hlasy od providera" className={buttonClass}>
            ↻ Hlasy
          </button>
        </span>
        {list?.status === 'error' ? (
          <>
            <span className="text-xs text-amber-300">{list.message}</span>
            <input
              type="text"
              value={voice?.id ?? ''}
              onChange={e => onVoiceChange(e.target.value.trim() ? { id: e.target.value.trim(), name: e.target.value.trim() } : null)}
              placeholder="id hlasu (voice_id)"
              spellCheck={false}
              className={`${inputClass} font-mono text-sm`}
            />
          </>
        ) : (
          <div className="flex items-center gap-2">
            <select
              value={voice?.id ?? ''}
              onChange={e => {
                const found = voices.find(v => v.id === e.target.value)
                onVoiceChange(found ? { id: found.id, name: found.name } : null)
              }}
              disabled={list?.status !== 'ready' && !voice}
              className={`${inputClass} flex-1 min-w-0`}
            >
              <option value="">— vyber hlas —</option>
              {voices.map(v => (
                <option key={v.id} value={v.id}>{v.name}{voiceLabels(v) ? ` · ${voiceLabels(v)}` : ''}</option>
              ))}
              {voice && !selected && <option value={voice.id}>{list?.status === 'ready' ? '⚠️ ' : ''}{voice.name}</option>}
            </select>
            <button
              type="button"
              onClick={() => (playing === 'preview' ? stop() : selected?.previewUrl && play(selected.previewUrl, 'preview'))}
              disabled={!selected?.previewUrl}
              title={selected?.previewUrl ? 'Přehrát ukázku hlasu od providera (nic nestojí)' : 'Hlas nemá ukázku'}
              className="px-3 py-2 rounded-lg border border-[var(--accent)]/40 hover:border-[var(--accent)] transition-colors disabled:opacity-30 cursor-pointer"
            >
              {playing === 'preview' ? '⏹' : '🔈'} Ukázka
            </button>
          </div>
        )}
        {selected?.description && <span className="text-xs opacity-70">{selected.description}</span>}
        {list?.status === 'ready' && voice && !selected && (
          <span className="text-xs text-amber-300">Hlas „{voice.name}“ v tvém účtu u providera není – vyber jiný.</span>
        )}
      </div>

      <div className="flex flex-col gap-1">
        <span>Vyzkoušet <span className="text-xs opacity-60">– namluví text vybraným modelem a hlasem; nic se neukládá, ale znaky se u providera účtují</span></span>
        <textarea
          value={testText}
          onChange={e => setTestText(e.target.value)}
          maxLength={SPEECH_TEST_MAX_CHARS}
          rows={3}
          className={`${inputClass} text-sm resize-y`}
        />
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => (playing === 'test' ? stop() : void runTest())}
            disabled={testing || (playing !== 'test' && (!voice || !model || !testText.trim()))}
            title={!voice ? 'Nejdřív vyber hlas' : 'Namluvit text a přehrát'}
            className="px-3 py-1.5 rounded-lg border border-cyan-400/60 text-cyan-200 hover:bg-cyan-500/10 transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
          >
            {testing ? '⏳ Namlouvám…' : playing === 'test' ? '⏹ Zastavit' : '▶ Vyzkoušet'}
          </button>
          <span className="text-xs opacity-60">{testText.trim().length} / {SPEECH_TEST_MAX_CHARS} znaků</span>
        </div>
        {testError && <span className="text-xs text-red-300">{testError}</span>}
      </div>
    </>
  )
}
