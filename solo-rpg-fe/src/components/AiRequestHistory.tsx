import { Fragment, useEffect, useState } from 'react'
import { AI_PROVIDER_KINDS, type AiProviderId, type AiRequest, type AiRequestsResponse, type AiUsageTotals } from '@solo-rpg/shared'
import * as api from '../utils/api'
import { moduleAiLabel } from '../moduleHost/registry'
import { GenerationRunModal } from '../moduleHost/GenerationRunModal'
import { czkRateOf, formatCost, formatRateDate, refreshUsdCzkRate, setShowCzk, useCurrencySettings } from '../utils/currency'

const PAGE_SIZE = 100

const PURPOSE_LABELS: Record<string, string> = {
  narrator: '🎭 Vypravěč',
  summary: '📚 Shrnutí scény',
  // Jen pro staré záznamy historie – výběr kontextových scén se z jádra přesunul do modulu
  context: '🧩 Výběr kontextu',
  prose: '✍️ Próza – pokračování',
  'prose-rewrite': '✍️ Próza – přepis',
  correction: '🩹 Korekce textu',
  'image-prompt': '🎨 Prompt obrázku',
  'speech-test': '🎙️ Zkouška hlasu',
}

const formatTokens = (value: number | null) => (value === null ? '—' : value.toLocaleString('cs-CZ'))
const formatTime = (ms: number) => new Date(ms).toLocaleString('cs-CZ', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' })

function totalsCost(totals: AiUsageTotals, czkRate: number | null): string {
  if (totals.pricedRequests === 0) return totals.requests === 0 ? '—' : 'cena neznámá'
  const partial = totals.pricedRequests < totals.requests - totals.errors
  return `${formatCost(totals.costUsd, czkRate)}${partial ? ' +' : ''}`
}

function TotalsCard({ label, totals, czkRate }: { label: string; totals: AiUsageTotals; czkRate: number | null }) {
  return (
    <div className="flex-1 min-w-[200px] rounded-lg border border-[var(--accent)]/30 px-3 py-2">
      <div className="text-xs opacity-70">{label}</div>
      <div
        className="text-lg font-semibold text-[var(--accent)]"
        title={`Součet cen, které provider nahlásil${czkRate === null ? '' : ' (v USD, přepočteno uloženým kurzem)'}; „+“ = část požadavků cenu nemá`}
      >
        {totalsCost(totals, czkRate)}
      </div>
      <div className="text-xs opacity-80">
        {totals.requests.toLocaleString('cs-CZ')} požadavků{totals.errors > 0 ? ` (${totals.errors} chyb)` : ''} · {formatTokens(totals.promptTokens)} vstup · {formatTokens(totals.completionTokens)} výstup
      </div>
    </div>
  )
}

/** Přepínač cen $ / Kč a kurz ČNB – nastavení celé aplikace, ne kampaně */
function CurrencyControls() {
  const settings = useCurrencySettings()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const run = (action: () => Promise<void>, fallback: string) => {
    setBusy(true)
    setError(null)
    action()
      .catch((err: unknown) => setError(err instanceof Error ? err.message : fallback))
      .finally(() => setBusy(false))
  }

  if (!settings) return null
  const rate = settings.usdCzk
  return (
    <div className="flex items-center gap-3 flex-wrap text-xs">
      <label className="flex items-center gap-2 cursor-pointer text-sm" title="Platí pro celou aplikaci, ne jen pro tuto kampaň">
        <input
          type="checkbox"
          checked={settings.showCzk}
          disabled={busy}
          onChange={e => {
            const showCzk = e.target.checked
            run(() => setShowCzk(showCzk), 'Nastavení cen se nepodařilo uložit.')
          }}
          className="accent-[var(--accent)] cursor-pointer"
        />
        Ceny v Kč
      </label>
      <span className="opacity-70">
        {rate
          ? `Kurz ČNB ${rate.rate.toLocaleString('cs-CZ', { maximumFractionDigits: 4 })} Kč/$ k ${formatRateDate(rate.date)}`
          : 'Kurz zatím není stažený'}
      </span>
      <button
        type="button"
        onClick={() => run(refreshUsdCzkRate, 'Kurz se nepodařilo aktualizovat.')}
        disabled={busy}
        title="Stáhnout aktuální kurz USD z denního kurzovního lístku ČNB"
        className="px-2 py-0.5 rounded-md border border-[var(--accent)]/40 hover:border-[var(--accent)] transition-colors disabled:opacity-50 cursor-pointer"
      >
        ↻ Aktualizovat kurz
      </button>
      {busy && <span className="opacity-60">…</span>}
      {error && <span className="text-red-300">{error}</span>}
    </div>
  )
}

/** Záložka „Historie“ dialogu AI providerů: každý požadavek na AI s tokeny, cenou a dobou + souhrny spotřeby */
export default function AiRequestHistory() {
  const [data, setData] = useState<AiRequestsResponse | null>(null)
  const [items, setItems] = useState<AiRequest[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  /** Rozbalený neúspěšný požadavek (chyba + celá odpověď AI) */
  const [expandedId, setExpandedId] = useState<number | null>(null)
  /** Otevřená stopa běhu generování, ke kterému požadavek patří */
  const [run, setRun] = useState<{ game: string; runId: string } | null>(null)
  const czkRate = czkRateOf(useCurrencySettings())

  const load = (before?: number) => {
    setLoading(true)
    setError(null)
    api.listAiRequests({ limit: PAGE_SIZE, before })
      .then(page => {
        setData(page)
        setItems(prev => (before ? [...prev, ...page.items] : page.items))
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Historii požadavků se nepodařilo načíst.'))
      .finally(() => setLoading(false))
  }

  useEffect(() => {
    let cancelled = false
    api.listAiRequests({ limit: PAGE_SIZE })
      .then(page => {
        if (cancelled) return
        setData(page)
        setItems(page.items)
      })
      .catch((err: unknown) => { if (!cancelled) setError(err instanceof Error ? err.message : 'Historii požadavků se nepodařilo načíst.') })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [])

  return (
    <div className="flex flex-col gap-4 text-sm text-[var(--text)]">
      <p className="opacity-80">
        Každý požadavek, který aplikace poslala na AI – včetně neúspěšných. Tokeny a cenu hlásí provider (OpenRouter a Venice AI
        posílají i cenu, Mistral AI jen tokeny). Texty promptů a úspěšných odpovědí se neukládají; u neúspěšného požadavku
        (chyba, odmítnutí, odpověď v nepoužitelné podobě) se uloží celá odpověď AI – zobrazíš ji klikem na řádek.
      </p>

      <CurrencyControls />

      {error && <p className="text-red-300">{error}</p>}

      {data && (
        <>
          <div className="flex gap-3 flex-wrap">
            <TotalsCard label="Dnes" totals={data.today} czkRate={czkRate} />
            <TotalsCard label="Celkem" totals={data.total} czkRate={czkRate} />
          </div>

          {data.byModel.length > 0 && (
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left opacity-70 border-b border-[var(--accent)]/30">
                  <th className="py-1 pr-3 font-normal">Model</th>
                  <th className="py-1 px-2 font-normal text-right">Požadavků</th>
                  <th className="py-1 px-2 font-normal text-right">Vstup</th>
                  <th className="py-1 px-2 font-normal text-right">Výstup</th>
                  <th className="py-1 pl-2 font-normal text-right">Cena</th>
                </tr>
              </thead>
              <tbody>
                {data.byModel.map(m => (
                  <tr key={`${m.provider}/${m.model}`} className="border-b border-[var(--accent)]/10">
                    <td className="py-1 pr-3"><span className="opacity-60">{m.provider} /</span> <code>{m.model}</code></td>
                    <td className="py-1 px-2 text-right">{m.requests.toLocaleString('cs-CZ')}{m.errors > 0 ? <span className="text-amber-300"> ({m.errors} chyb)</span> : null}</td>
                    <td className="py-1 px-2 text-right">{formatTokens(m.promptTokens)}</td>
                    <td className="py-1 px-2 text-right">{formatTokens(m.completionTokens)}</td>
                    <td className="py-1 pl-2 text-right">{totalsCost(m, czkRate)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}

      <div className="flex items-center gap-3">
        <h3 className="font-semibold text-[var(--accent)]">Požadavky</h3>
        <button
          type="button"
          onClick={() => load()}
          disabled={loading}
          title="Načíst historii znovu"
          className="text-xs px-2 py-0.5 rounded-md border border-[var(--accent)]/40 hover:border-[var(--accent)] transition-colors disabled:opacity-50 cursor-pointer"
        >
          ↻ Obnovit
        </button>
        {loading && <span className="text-xs opacity-60">načítám…</span>}
      </div>

      {data && items.length === 0 && <p className="opacity-70">Zatím žádný požadavek – historie se plní od chvíle, kdy se začala zaznamenávat.</p>}

      {items.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-xs whitespace-nowrap">
            <thead>
              <tr className="text-left opacity-70 border-b border-[var(--accent)]/30">
                <th className="py-1 pr-3 font-normal">Čas</th>
                <th className="py-1 px-2 font-normal">Účel</th>
                <th className="py-1 px-2 font-normal">Hra / scéna</th>
                <th className="py-1 px-2 font-normal">Model</th>
                <th className="py-1 px-2 font-normal text-right">Vstup</th>
                <th className="py-1 px-2 font-normal text-right" title="Výstupní tokeny; v závorce část spotřebovaná uvažováním modelu">Výstup</th>
                <th className="py-1 px-2 font-normal text-right">Cena</th>
                <th className="py-1 pl-2 font-normal text-right">Doba</th>
              </tr>
            </thead>
            <tbody>
              {items.map(r => {
                const failed = r.status !== 'ok'
                const open = failed && expandedId === r.id
                return (
                <Fragment key={r.id}>
                <tr
                  className={`border-b border-[var(--accent)]/10 ${r.status === 'error' ? 'text-red-300' : r.status === 'rejected' ? 'text-amber-300' : ''} ${failed ? 'cursor-pointer hover:bg-white/5' : ''}`}
                  title={failed ? 'Klikni pro zobrazení chyby a celé odpovědi AI' : undefined}
                  onClick={failed ? () => setExpandedId(open ? null : r.id) : undefined}
                >
                  <td className="py-1 pr-3">{failed ? (open ? '▼ ' : '▶ ') : ''}{formatTime(r.createdAt)}</td>
                  <td className="py-1 px-2">
                    {PURPOSE_LABELS[r.purpose] ?? moduleAiLabel(r.purpose) ?? r.purpose}{r.status === 'error' ? ' ⚠️ chyba' : r.status === 'rejected' ? ' ⚠️ nepoužito' : ''}
                    {r.generationRunId && r.game && (
                      <button
                        type="button"
                        onClick={e => {
                          e.stopPropagation()
                          setRun({ game: r.game!, runId: r.generationRunId! })
                        }}
                        title="Zobrazit stopu běhu generování (co odešlo AI a co přišlo zpět)"
                        className="ml-1 px-1 rounded border border-[var(--accent)]/40 hover:border-[var(--accent)] transition-colors cursor-pointer"
                      >
                        🔍
                      </button>
                    )}
                  </td>
                  <td className="py-1 px-2 max-w-[220px] truncate" title={[r.game, r.scene].filter(Boolean).join(' / ')}>
                    {r.game ?? '—'}{r.scene ? <span className="opacity-70"> / {r.scene}</span> : null}
                  </td>
                  <td className="py-1 px-2 max-w-[240px] truncate" title={`${r.provider} / ${r.model}`}>
                    <span className="opacity-60">{r.provider} /</span> {r.model}
                  </td>
                  <td className="py-1 px-2 text-right" title={`${r.promptChars.toLocaleString('cs-CZ')} znaků promptu`}>
                    {/* Hlasové AI se účtují podle znaků, tokeny nemají */}
                    {AI_PROVIDER_KINDS[r.provider as AiProviderId] === 'speech' ? `${r.promptChars.toLocaleString('cs-CZ')} zn.` : formatTokens(r.promptTokens)}
                  </td>
                  <td className="py-1 px-2 text-right" title={`${r.responseChars.toLocaleString('cs-CZ')} znaků odpovědi, limit ${r.maxTokens.toLocaleString('cs-CZ')} tokenů`}>
                    {formatTokens(r.completionTokens)}
                    {r.reasoningTokens ? <span className="opacity-60"> ({formatTokens(r.reasoningTokens)} 💭)</span> : null}
                  </td>
                  <td className="py-1 px-2 text-right">{r.costUsd === null ? '—' : formatCost(r.costUsd, czkRate)}</td>
                  <td className="py-1 pl-2 text-right">{(r.durationMs / 1000).toFixed(1)} s</td>
                </tr>
                {open && (
                  <tr className="border-b border-[var(--accent)]/10 bg-black/40">
                    <td colSpan={8} className="p-3 whitespace-normal text-[var(--text)]">
                      <div className="font-semibold mb-1">{r.status === 'rejected' ? 'Odpověď přišla, ale nešla použít:' : 'Požadavek selhal:'}</div>
                      <div className="mb-2">{r.error ?? 'bez popisu chyby'}</div>
                      <div className="font-semibold mb-1">Celá odpověď AI:</div>
                      {r.responseText ? (
                        <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-md border border-white/15 bg-black/60 p-2 font-mono text-xs select-text">{r.responseText}</pre>
                      ) : (
                        <div className="opacity-70">Žádná odpověď nepřišla (požadavek se neodeslal, vypršel čas nebo jde o starší záznam).</div>
                      )}
                    </td>
                  </tr>
                )}
                </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {data?.hasMore && items.length > 0 && (
        <button
          type="button"
          onClick={() => load(items[items.length - 1].id)}
          disabled={loading}
          className="self-center px-3 py-1 rounded-lg border border-[var(--accent)]/40 hover:border-[var(--accent)] transition-colors disabled:opacity-50 cursor-pointer"
        >
          Načíst starší
        </button>
      )}
      {run && <GenerationRunModal key={`${run.game}:${run.runId}`} game={run.game} runId={run.runId} onClose={() => setRun(null)} />}
    </div>
  )
}
