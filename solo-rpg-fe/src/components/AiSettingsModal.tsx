import { useEffect, useRef, useState } from 'react'
import { AI_USAGES, aiKindOf, usagesOfAi, type AiProviderInfo, type AiUsage, type GameAi, type GameAiConfig } from '@solo-rpg/shared'
import { moduleAiUsageId } from '@solo-rpg/module-sdk'
import * as api from '../utils/api'
import { useEnabledModuleManifests } from '../moduleHost/context'
import { MODULE_MANIFESTS, manifestById, moduleAiLabel } from '../moduleHost/registry'
import { useBackdropClose } from '../utils/backdropClose'
import { inputClass } from '../utils/forms'
import AiEditModal from './AiEditModal'
import AiRequestHistory from './AiRequestHistory'
import { ContextPreviewModal } from '../moduleHost/ContextPreviewModal'

interface AiSettingsModalProps {
  /** Kampaň, jejíž AI se nastavují */
  game: string
  /** Aktuální scéna editoru – pro náhled kontextu (null = žádná) */
  scene?: { id: string; title: string } | null
  onClose: () => void
}

type Tab = 'usage' | 'ais' | 'providers' | 'history'

const TABS: readonly (readonly [Tab, string])[] = [
  ['usage', '🎯 Použití'],
  ['ais', '🤖 AI'],
  ['providers', '🔌 Provideři'],
  ['history', '📊 Historie a spotřeba'],
]

/** Sekce pro generátory se ukazují, jen když je registr modulů nabízí (docs/ARCHITECTURE_AI_GENERATION.md §5.2, §5a) */
const HAS_GENERATORS = MODULE_MANIFESTS.some(m => (m.generators?.length ?? 0) > 0)
const HAS_CONTEXT_BUILDERS = MODULE_MANIFESTS.some(m => m.contextBuilder)
const GENERATION_BRIEF_MAX = 20000

/** Zadání kampaně pro generátory – ukládá se chvíli po psaní, při opuštění pole a při zavření dialogu */
function GenerationBriefField({ value, onSave }: { value: string; onSave: (value: string) => void }) {
  const [draft, setDraft] = useState(value)
  const pending = useRef<{ draft: string; value: string; onSave: (value: string) => void }>({ draft, value, onSave })
  useEffect(() => { pending.current = { draft, value, onSave } })
  const flush = () => {
    const { draft: text, value: saved, onSave: save } = pending.current
    if (text !== saved) save(text)
  }
  useEffect(() => {
    if (draft === value) return
    const timer = window.setTimeout(flush, 1500)
    return () => window.clearTimeout(timer)
  }, [draft, value])
  // Zavření dialogu (Esc, klik mimo) nemusí vyvolat blur – rozepsaný text uložit i při odpojení
  useEffect(() => flush, [])
  return (
    <label className="rounded-lg border border-[var(--accent)]/30 px-3 py-2 flex flex-col gap-2">
      <div>
        <div className="font-semibold text-[var(--accent)]">Zadání pro generátory</div>
        <div className="text-xs opacity-70">
          Co platí po celou kampaň: jaká hra a edice se hraje, svět a jeho fakta, jazyk a forma psaní, co AI nemá dělat nikdy.
          Atmosféra a typ scény sem nepatří – ty se zadávají u scény. Přikládá se ke každému generování.
        </div>
      </div>
      <textarea
        rows={6}
        value={draft}
        maxLength={GENERATION_BRIEF_MAX}
        onChange={e => setDraft(e.target.value)}
        onBlur={flush}
        placeholder="Např. „Hrajeme Vampire: the Masquerade 5. edice, současná Praha. Piš česky, v minulém čase, ve 3. osobě.“"
        className={`${inputClass} text-sm resize-y whitespace-pre-wrap`}
      />
    </label>
  )
}

const USAGE_LABELS: Record<AiUsage, { label: string; hint: string }> = {
  narrator: { label: '🧩 Výchozí AI pro moduly – běžné scény', hint: 'Výchozí AI pro moduly, které nemají vlastní (např. Tah vypravěče, Začátek scény, Náhodná tabulka) – použije se, dokud jim v sekci modulů nepřiřadíš jinou.' },
  'narrator-adult': { label: '🧩 Výchozí AI pro moduly – scény s obsahem pro dospělé 🔞', hint: 'Totéž pro scény označené 🔞. Přepne se sama podle scény – sem patří necenzurovaná AI.' },
  summary: { label: '📚 Shrnutí běžných scén', hint: 'Shrnuje děj scén bez obsahu pro dospělé.' },
  'summary-adult': { label: '📚 Shrnutí scén s obsahem pro dospělé 🔞', hint: 'Shrnuje scény označené 🔞 (erotický a pornografický text) – i při hromadném doplňování shrnutí.' },
  prose: { label: '✍️ Próza – běžné scény', hint: 'Pokračování textu a přepis označeného úseku ve scénách typu próza bez obsahu pro dospělé.' },
  'prose-adult': { label: '✍️ Próza – scény s obsahem pro dospělé 🔞', hint: 'Pokračování textu a přepis označeného úseku ve scénách typu próza označených 🔞 – sem patří necenzurovaná AI.' },
  correction: { label: '🩹 Korekce textů od AI', hint: 'Opravuje gramatiku, skloňování, neexistující a nesmyslná slova – automaticky v textu od AI (pokud je zapnutá) a při ruční korekci celé scény 🩹 (její druh, např. i s narativní konzistencí, nastavíš v ⚙️ Nastavení kampaně). Stejná AI pro běžné i 🔞 scény.' },
  'image-prompt': { label: '🎨 Prompty obrázků', hint: 'Připravuje anglický prompt pro Midjourney podle zadání a shrnutí scén (tlačítko 🎨 v liště scény).' },
}

/**
 * Dialog „Nastavení AI“ kampaně. Záložky:
 * - Použití: která AI se v kampani používá k čemu (vypravěč, shrnutí, próza, korekce + její zapnutí),
 *   pod tím skupiny použití AI zapnutých modulů (nepřiřazené = AI jejich `fallback` použití jádra)
 * - AI: seznam AI kampaně (jméno, provider + model, označení „necenzurovaná“) – vytvoření, úprava, smazání nepoužité
 * - Provideři: informativní přehled providerů daných natvrdo v aplikaci
 * - Historie a spotřeba: všechny požadavky na AI
 * Každá změna se ukládá hned.
 */
export default function AiSettingsModal({ game, scene = null, onClose }: AiSettingsModalProps) {
  const moduleManifests = useEnabledModuleManifests()
  const [tab, setTab] = useState<Tab>('usage')
  const [config, setConfig] = useState<GameAiConfig | null>(null)
  const [providers, setProviders] = useState<AiProviderInfo[]>([])
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  /** Otevřený dialog AI: `new` = nová, jinak id upravované AI */
  const [editing, setEditing] = useState<string | null>(null)
  const [previewOpen, setPreviewOpen] = useState(false)
  const backdropProps = useBackdropClose(onClose)

  useEffect(() => {
    // Při otevřeném dialogu AI nebo náhledu kontextu si Esc odchytí ten
    if (editing !== null || previewOpen) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, editing, previewOpen])

  useEffect(() => {
    let cancelled = false
    Promise.all([api.getGameAi(game), api.getAiProviders()])
      .then(([loadedConfig, loadedProviders]) => {
        if (cancelled) return
        setConfig(loadedConfig)
        setProviders(loadedProviders)
      })
      .catch((err: unknown) => { if (!cancelled) setError(err instanceof Error ? err.message : 'Nastavení AI se nepodařilo načíst.') })
    return () => { cancelled = true }
  }, [game])

  /** Uloží celé nastavení AI kampaně; při chybě vyhodí výjimku (a ukáže hlášku) a stav zůstane beze změny */
  const persist = async (next: GameAiConfig) => {
    setSaving(true)
    setError(null)
    try {
      setConfig(await api.saveGameAi(game, next))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Uložení nastavení AI selhalo.')
      throw err
    } finally {
      setSaving(false)
    }
  }
  const persistQuietly = (next: GameAiConfig) => { persist(next).catch(() => { /* hláška je v `error` */ }) }

  const providerLabel = (ai: GameAi) => providers.find(p => p.id === ai.provider)?.label ?? ai.provider
  const hasKey = (ai: GameAi) => providers.find(p => p.id === ai.provider)?.hasApiKey ?? true
  /** AI, které jde přiřadit použitím – ta jsou zatím všechna textová */
  const textAis = config?.ais.filter(ai => aiKindOf(ai) === 'text') ?? []
  const speechAis = config?.ais.filter(ai => aiKindOf(ai) === 'speech') ?? []

  const saveAi = async (ai: GameAi) => {
    if (!config) return
    const exists = config.ais.some(a => a.id === ai.id)
    await persist({ ...config, ais: exists ? config.ais.map(a => (a.id === ai.id ? ai : a)) : [...config.ais, ai] })
  }

  const deleteAi = (ai: GameAi) => {
    if (!config) return
    if (!window.confirm(`Opravdu smazat AI „${ai.name}“?`)) return
    persistQuietly({ ...config, ais: config.ais.filter(a => a.id !== ai.id) })
  }

  const editingAi = editing && editing !== 'new' ? config?.ais.find(a => a.id === editing) ?? null : null

  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4" {...backdropProps}>
      <div
        className={`bg-[#111] border-2 border-[var(--accent)]/60 rounded-xl p-6 max-w-full max-h-full overflow-y-auto flex flex-col gap-4 text-left text-sm text-[var(--text)] ${tab === 'history' ? 'w-[1100px]' : 'w-[820px]'}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-4 flex-wrap">
          <h2 className="text-xl font-bold text-[var(--accent)]">🧠 Nastavení AI</h2>
          <div className="flex gap-1 flex-wrap">
            {TABS.map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => setTab(value)}
                className={`px-3 py-1 rounded-lg border cursor-pointer transition-colors ${
                  tab === value ? 'border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--accent)]' : 'border-[var(--accent)]/30 opacity-70 hover:opacity-100'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          {saving && <span className="text-xs opacity-60">ukládám…</span>}
        </div>

        {error && <p className="text-red-300">{error}</p>}
        {tab !== 'history' && !config && !error && <p className="opacity-70">Načítám…</p>}

        {/* ---------- Použití ---------- */}
        {tab === 'usage' && config && (
          <>
            <p className="opacity-80">
              Která AI se v kampani <strong>{game}</strong> používá k čemu. AI si vytváříš v záložce „AI“; změna se uloží hned
              a platí od dalšího požadavku.
            </p>
            <div className="flex flex-col gap-2">
              {AI_USAGES.map(usage => {
                const assigned = config.ais.find(a => a.id === config.usage[usage])
                const isCorrection = usage === 'correction'
                return (
                  <div key={usage} className="rounded-lg border border-[var(--accent)]/30 px-3 py-2 flex flex-col gap-2">
                    <div className="flex items-center gap-3 flex-wrap">
                      <div className="flex-1 min-w-[260px]">
                        <div className="font-semibold text-[var(--accent)]">{USAGE_LABELS[usage].label}</div>
                        <div className="text-xs opacity-70">{USAGE_LABELS[usage].hint}</div>
                      </div>
                      <select
                        value={config.usage[usage]}
                        disabled={saving}
                        onChange={e => persistQuietly({ ...config, usage: { ...config.usage, [usage]: e.target.value } })}
                        title="AI použitá pro toto použití"
                        className={`${inputClass} w-[300px] max-w-full`}
                      >
                        {textAis.map(ai => (
                          <option key={ai.id} value={ai.id}>{ai.uncensored ? '🔞 ' : ''}{ai.name}</option>
                        ))}
                      </select>
                    </div>
                    {isCorrection && (
                      <label className="flex items-center gap-2 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={config.correctionEnabled}
                          disabled={saving}
                          onChange={e => persistQuietly({ ...config, correctionEnabled: e.target.checked })}
                          className="w-4 h-4 accent-cyan-400 cursor-pointer"
                        />
                        <span>Automatická korekce <span className="opacity-70">– každý text od vypravěče a AI v próze se před zobrazením pošle ještě korektorovi (druhý požadavek na AI); ruční korekce 🩹 funguje vždy</span></span>
                      </label>
                    )}
                    {assigned && (
                      <div className="text-xs opacity-70">
                        {providerLabel(assigned)} / <code>{assigned.model}</code>
                        {!hasKey(assigned) && <span className="text-amber-300"> – ⚠️ chybí API klíč providera, toto použití teď nepoběží</span>}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
            {moduleManifests.filter(m => m.aiUsages?.length).map(manifest => (
              <div key={manifest.id} className="flex flex-col gap-2">
                <h3 className="font-bold text-[var(--accent)] mt-2">{manifest.icon} Modul {manifest.name}</h3>
                {manifest.aiUsages!.map(usage => {
                  const usageId = moduleAiUsageId(manifest.id, usage.key)
                  const speech = usage.kind === 'speech'
                  const choices = speech ? speechAis : textAis
                  // Přiřazení AI jiného druhu BE ignoruje (platí výchozí) – select ho ukáže jako výchozí
                  const assignedId = choices.some(a => a.id === config.moduleUsage[usageId]) ? config.moduleUsage[usageId] : undefined
                  const fallbackAi = speech ? speechAis[0] : config.ais.find(a => a.id === config.usage[usage.fallback])
                  const fallbackLabel = speech ? 'První hlasová AI' : USAGE_LABELS[usage.fallback].label
                  const assigned = assignedId ? config.ais.find(a => a.id === assignedId) : fallbackAi
                  return (
                    <div key={usageId} className="rounded-lg border border-[var(--accent)]/30 px-3 py-2 flex flex-col gap-2">
                      <div className="flex items-center gap-3 flex-wrap">
                        <div className="flex-1 min-w-[260px]">
                          <div className="font-semibold text-[var(--accent)]">{usage.label}</div>
                          <div className="text-xs opacity-70">{usage.hint}</div>
                        </div>
                        <select
                          value={assignedId ?? ''}
                          disabled={saving}
                          onChange={e => {
                            const { [usageId]: _removed, ...rest } = config.moduleUsage
                            persistQuietly({ ...config, moduleUsage: e.target.value ? { ...rest, [usageId]: e.target.value } : rest })
                          }}
                          title="AI použitá pro toto použití modulu"
                          className={`${inputClass} w-[300px] max-w-full`}
                        >
                          <option value="">{speech ? fallbackLabel : `Jako „${fallbackLabel}“`} ({fallbackAi?.name ?? (speech ? 'kampaň žádnou nemá' : '?')})</option>
                          {choices.map(ai => (
                            <option key={ai.id} value={ai.id}>{ai.uncensored ? '🔞 ' : ''}{ai.name}</option>
                          ))}
                        </select>
                      </div>
                      {assigned && (
                        <div className="text-xs opacity-70">
                          {providerLabel(assigned)} / <code>{assigned.model}</code>
                          {!hasKey(assigned) && <span className="text-amber-300"> – ⚠️ chybí API klíč providera, toto použití teď nepoběží</span>}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            ))}
            {(HAS_GENERATORS || HAS_CONTEXT_BUILDERS) && (
              <div className="flex flex-col gap-2">
                <h3 className="font-bold text-[var(--accent)] mt-2">✨ Generátory</h3>
                {HAS_CONTEXT_BUILDERS && (() => {
                  const builders = moduleManifests.filter(m => m.contextBuilder)
                  const selected = config.contextBuilder
                  const unavailable = selected !== null && !builders.some(m => m.id === selected)
                  return (
                    <div className="rounded-lg border border-[var(--accent)]/30 px-3 py-2 flex flex-col gap-2">
                      <div className="flex items-center gap-3 flex-wrap">
                        <div className="flex-1 min-w-[260px]">
                          <div className="font-semibold text-[var(--accent)]">Kontext pro generátory</div>
                          <div className="text-xs opacity-70">Modul, který generátorům sestavuje kontext kampaně (co se dosud stalo, postavy, místa…). Bez něj dostanou jen zadání a aktuální scénu. Nastaví se sám, když takový modul v kampani zapneš.</div>
                        </div>
                        <select
                          value={selected ?? ''}
                          disabled={saving}
                          onChange={e => persistQuietly({ ...config, contextBuilder: e.target.value || null })}
                          title="Sestavovač kontextu pro generátory"
                          className={`${inputClass} w-[300px] max-w-full`}
                        >
                          <option value="">Žádný</option>
                          {builders.map(m => (
                            <option key={m.id} value={m.id}>{m.icon} {m.contextBuilder!.label}</option>
                          ))}
                          {unavailable && <option value={selected}>⚠️ {manifestById(selected)?.name ?? selected} (nedostupný)</option>}
                        </select>
                      </div>
                      {unavailable ? (
                        <div className="text-xs text-amber-300">
                          ⚠️ Vybraný modul je v kampani vypnutý nebo neexistuje – generátory teď poběží bez kontextu. Zapni ho, nebo vyber jiný.
                        </div>
                      ) : selected && (
                        <div className="text-xs opacity-70">{builders.find(m => m.id === selected)?.contextBuilder?.hint}</div>
                      )}
                      {selected && !unavailable && scene && (
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => setPreviewOpen(true)}
                          title="Co by sestavovač teď dodal generátoru v aktuální scéně – bez volání AI"
                          className="self-start text-xs px-2 py-0.5 rounded-md border border-[var(--accent)]/40 hover:border-[var(--accent)] transition-colors cursor-pointer disabled:opacity-50"
                        >
                          🧭 Ukázat kontext pro tuto scénu
                        </button>
                      )}
                    </div>
                  )
                })()}
                {HAS_GENERATORS && (
                  <GenerationBriefField
                    value={config.generationBrief}
                    onSave={generationBrief => persistQuietly({ ...config, generationBrief })}
                  />
                )}
              </div>
            )}
          </>
        )}

        {/* ---------- AI ---------- */}
        {tab === 'ais' && config && (
          <>
            <p className="opacity-80">
              AI vytvořené pro kampaň <strong>{game}</strong>. Každá AI je pojmenovaná kombinace providera a modelu (hlasová AI
              navíc hlasu); k čemu se která používá, nastavíš v záložce „Použití“. Smazat jde jen AI, která se nikde nepoužívá.
            </p>
            <div className="flex flex-col gap-2">
              {config.ais.map(ai => {
                const usedBy = usagesOfAi(config, ai.id)
                const deletable = usedBy.length === 0 && config.ais.length > 1
                return (
                  <div key={ai.id} className="rounded-lg border border-[var(--accent)]/30 px-3 py-2 flex items-center gap-3">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-semibold text-base text-[var(--accent)]">{ai.name}</span>
                        {aiKindOf(ai) === 'speech' && (
                          <span className="text-xs px-2 py-0.5 rounded-full bg-cyan-500/20 text-cyan-200" title="Hlasová AI – namlouvá text, nejde přiřadit použitím, která generují text">
                            🎙️ hlasová
                          </span>
                        )}
                        <span
                          className={`text-xs px-2 py-0.5 rounded-full ${ai.uncensored ? 'bg-rose-500/20 text-rose-200' : 'bg-white/10 opacity-80'}`}
                          title={ai.uncensored ? 'Označená jako AI, která zvládne necenzurovaný obsah' : 'AI s restrikcemi – nehodí se pro generování explicitního obsahu'}
                        >
                          {ai.uncensored ? '🔞 necenzurovaná' : 's restrikcemi'}
                        </span>
                        {!hasKey(ai) && <span className="text-xs text-amber-300">⚠️ chybí API klíč</span>}
                      </div>
                      <div className="text-xs opacity-80 truncate">{providerLabel(ai)} / <code>{ai.model}</code>{ai.voice ? <> · hlas <strong>{ai.voice.name}</strong></> : null}</div>
                      <div className="text-xs opacity-60">
                        {usedBy.length > 0 ? `Používá se pro: ${usedBy.map(u => USAGE_LABELS[u as AiUsage]?.label ?? moduleAiLabel(u) ?? u).join(', ')}` : 'Nikde se nepoužívá'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setEditing(ai.id)}
                      title="Upravit AI (jméno, provider, model)"
                      className="w-8 h-8 rounded-md border border-[var(--accent)]/60 flex items-center justify-center cursor-pointer hover:border-[var(--accent)] hover:bg-white/5 transition-colors"
                    >
                      ✏️
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteAi(ai)}
                      disabled={!deletable || saving}
                      title={deletable ? 'Smazat AI' : usedBy.length > 0 ? 'AI se používá – nejdřív jí v záložce „Použití“ odeber všechna použití' : 'Kampaň musí mít aspoň jednu AI'}
                      className="w-8 h-8 rounded-md border border-[var(--accent)]/60 flex items-center justify-center cursor-pointer hover:border-red-400 hover:bg-red-500/10 transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
                    >
                      🗑️
                    </button>
                  </div>
                )
              })}
            </div>
            <button
              type="button"
              onClick={() => setEditing('new')}
              className="self-start px-4 py-2 rounded-lg border-2 border-dashed border-[var(--accent)]/60 text-[var(--accent)] font-semibold hover:border-solid hover:border-[var(--accent)] transition-all cursor-pointer"
            >
              + Vytvořit novou AI
            </button>
          </>
        )}

        {/* ---------- Provideři ---------- */}
        {tab === 'providers' && config && (
          <>
            <p className="opacity-80">
              Provideři, přes které aplikace umí AI volat. Jsou dané natvrdo v aplikaci a tady se nic nenastavuje – z providerů
              si v záložce „AI“ skládáš vlastní AI. API klíče se zadávají v souboru <code>solo-rpg-be/.env</code> (změna se projeví po restartu serveru).
            </p>
            {providers.map(p => (
              <section key={p.id} className="rounded-lg border border-[var(--accent)]/30 px-3 py-2 flex flex-col gap-2">
                <div className="flex items-center gap-3 flex-wrap">
                  <span className="font-semibold text-base text-[var(--accent)]">{p.label}</span>
                  {p.kind === 'speech' && <span className="text-xs px-2 py-0.5 rounded-full bg-cyan-500/20 text-cyan-200">🎙️ hlasová AI</span>}
                  <span className={`text-xs ${p.hasApiKey ? 'text-emerald-300' : 'text-amber-300'}`}>{p.hasApiKey ? '🔑 klíč nastaven' : '⚠️ chybí API klíč'}</span>
                  <span className="text-xs opacity-60 ml-auto">
                    {(() => {
                      const used = config.ais.filter(a => a.provider === p.id).map(a => a.name)
                      return used.length ? `Používají: ${used.join(', ')}` : 'V této kampani ho nepoužívá žádná AI'
                    })()}
                  </span>
                </div>
                <p className="opacity-80">{p.description}</p>
                <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs opacity-80">
                  <dt>Adresa API</dt>
                  <dd><code>{p.baseUrl}</code></dd>
                  <dt>API klíč</dt>
                  <dd><code>{p.apiKeyEnv}</code> v <code>solo-rpg-be/.env</code> – {p.hasApiKey ? 'vyplněný' : 'chybí'}</dd>
                  <dt>Předvyplněný model</dt>
                  <dd><code>{p.defaultModel}</code></dd>
                  <dt>Katalog modelů</dt>
                  <dd><a href={p.modelsUrl} target="_blank" rel="noreferrer" className="text-cyan-300 hover:underline">{p.modelsUrl}</a></dd>
                </dl>
              </section>
            ))}
          </>
        )}

        {tab === 'history' && <AiRequestHistory />}

        <div className="flex justify-end">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg border border-[var(--accent)]/40 hover:border-[var(--accent)] transition-colors">
            Zavřít
          </button>
        </div>
      </div>

      {previewOpen && scene && <ContextPreviewModal game={game} sceneId={scene.id} sceneTitle={scene.title} onClose={() => setPreviewOpen(false)} />}
      {editing !== null && config && (
        <AiEditModal
          providers={providers}
          ai={editingAi}
          takenNames={config.ais.filter(a => a.id !== editingAi?.id).map(a => a.name)}
          game={game}
          onSave={saveAi}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  )
}
