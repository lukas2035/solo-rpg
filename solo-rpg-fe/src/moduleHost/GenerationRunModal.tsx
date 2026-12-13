import { useEscapeKey } from '@solo-rpg/module-sdk/ui'
import type { ContextSection, ContextSource, GenerationRun, GenerationRunSummary, GenerationTrace } from '@solo-rpg/shared'
import { useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import * as api from '../utils/api'
import { czkRateOf, formatCost, useCurrencySettings } from '../utils/currency'
import { generatorLabel, manifestById } from './registry'

const formatTime = (ms: number) => new Date(ms).toLocaleString('cs-CZ', { day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' })
const formatTokens = (value: number | null) => (value === null ? '—' : value.toLocaleString('cs-CZ'))
const errorMessage = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback)

const STATUS_LABELS: Record<GenerationRunSummary['status'], string> = {
  ok: '✅ v pořádku',
  error: '⚠️ chyba',
  rejected: '⚠️ odpověď nešla použít',
}
const ROLE_LABELS: Record<GenerationTrace['messages'][number]['role'], string> = {
  system: 'Systém',
  user: 'Uživatel',
  assistant: 'AI',
}

/** Okno nad ostatními dialogy (i nad dialogem generátoru, odkud se stopa typicky otevírá) */
export function Overlay({ onClose, width, children }: { onClose: () => void; width: string; children: ReactNode }) {
  useEscapeKey(onClose)
  return createPortal(
    <div className="fixed inset-0 z-[70] bg-black/80 flex items-center justify-center p-4" onClick={onClose}>
      <div
        className={`bg-[#111] border-2 border-[var(--accent)]/60 rounded-xl p-6 ${width} max-w-full max-h-full overflow-y-auto flex flex-col gap-4 text-left text-sm text-[var(--text)]`}
        onClick={e => e.stopPropagation()}
        onSubmit={e => e.stopPropagation()}
      >
        {children}
      </div>
    </div>,
    document.body,
  )
}

export function Header({ title, onClose }: { title: string; onClose: () => void }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <h2 className="text-lg font-semibold text-[var(--accent)]">{title}</h2>
      <button type="button" onClick={onClose} title="Zavřít" className="text-lg opacity-70 hover:opacity-100 cursor-pointer">✕</button>
    </div>
  )
}

function Section({ title, children }: { title: ReactNode; children: ReactNode }) {
  return (
    <details className="rounded-lg border border-[var(--accent)]/30 px-3 py-2">
      <summary className="cursor-pointer select-none font-semibold text-[var(--accent)]">{title}</summary>
      <div className="mt-2 flex flex-col gap-2">{children}</div>
    </details>
  )
}

export function Pre({ children }: { children: string }) {
  return (
    <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-md border border-white/15 bg-black/60 p-2 font-mono text-xs select-text">
      {children}
    </pre>
  )
}

/** Kontext od sestavovače: varování, zdroje a sekce (stopa běhu i náhled kontextu) */
export function ContextView({ context, open = false }: { context: { sections: ContextSection[]; sources: ContextSource[]; warnings: string[] }; open?: boolean }) {
  return (
    <>
      {context.warnings.length > 0 && (
        <ul className="list-disc pl-5 text-amber-300">
          {context.warnings.map((w, i) => <li key={i}>{w}</li>)}
        </ul>
      )}
      {context.sources.length > 0 && (
        <details>
          <summary className="cursor-pointer select-none text-xs opacity-70">Zdroje ({context.sources.length})</summary>
          <ul className="list-disc pl-5 text-xs mt-1">
            {context.sources.map((s, i) => <li key={i}>{s.label} <span className="opacity-60">({s.kind})</span></li>)}
          </ul>
        </details>
      )}
      {context.sections.length === 0 && <p className="opacity-70">Žádný kontext.</p>}
      {context.sections.map(s => (
        <details key={s.id} className="pl-2" open={open}>
          <summary className="cursor-pointer select-none">{s.title}</summary>
          <Pre>{s.markdown}</Pre>
        </details>
      ))}
    </>
  )
}

const json = (value: unknown) => JSON.stringify(value, null, 2) ?? '—'

/**
 * Prohlížeč stopy běhu generování (docs/ARCHITECTURE_AI_GENERATION.md §8.3): co odešlo AI, z čeho vznikl kontext
 * a co přišlo zpět. Tajný běh ukáže obsah až po potvrzení hráče.
 */
export function GenerationRunModal({ game, runId, onClose }: { game: string; runId: string; onClose: () => void }) {
  const [run, setRun] = useState<GenerationRun | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [revealing, setRevealing] = useState(false)
  const [copied, setCopied] = useState(false)
  const czkRate = czkRateOf(useCurrencySettings())

  useEffect(() => {
    let cancelled = false
    api.getGenerationRun(game, runId)
      .then(r => { if (!cancelled) setRun(r) })
      .catch((err: unknown) => { if (!cancelled) setError(errorMessage(err, 'Běh se nepodařilo načíst.')) })
    return () => { cancelled = true }
  }, [game, runId])

  const reveal = () => {
    setRevealing(true)
    api.getGenerationRun(game, runId, true)
      .then(setRun)
      .catch((err: unknown) => setError(errorMessage(err, 'Běh se nepodařilo načíst.')))
      .finally(() => setRevealing(false))
  }

  const trace = run?.trace
  const copyMessages = () => {
    if (!trace) return
    const text = trace.messages.map(m => `### ${ROLE_LABELS[m.role]}\n\n${m.content}`).join('\n\n')
    navigator.clipboard.writeText(text)
      .then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) })
      .catch(() => setError('Zprávy se nepodařilo zkopírovat do schránky.'))
  }

  return (
    <Overlay onClose={onClose} width="w-[860px]">
      <Header title={run ? `🔍 ${generatorLabel(run.moduleId, run.generatorId)}` : '🔍 Běh generování'} onClose={onClose} />
      {error && <p className="text-red-300">{error}</p>}
      {!run && !error && <p className="opacity-70">načítám…</p>}
      {run && (
        <>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs opacity-90">
            <span>{formatTime(run.createdAt)}</span>
            <span>{(run.durationMs / 1000).toFixed(1)} s</span>
            <span className={run.status === 'ok' ? '' : run.status === 'error' ? 'text-red-300' : 'text-amber-300'}>{STATUS_LABELS[run.status]}</span>
            {run.secret && <span title="Běh obsahuje informace, které hráč nemá vidět">🔒 tajný</span>}
            {trace?.ai && (
              <span title={`Použití AI: ${trace.ai.usage}`}>
                {trace.ai.name} <span className="opacity-60">({trace.ai.provider} / {trace.ai.model})</span>
              </span>
            )}
            {trace && (
              <span title="Tokeny vstupu / výstupu a cena hlášená providerem (součet všech požadavků běhu)">
                {formatTokens(trace.tokens.prompt)} vstup · {formatTokens(trace.tokens.completion)} výstup · {trace.tokens.costUsd === null ? 'cena neznámá' : formatCost(trace.tokens.costUsd, czkRate)}
              </span>
            )}
          </div>
          {run.error && <p className={run.status === 'rejected' ? 'text-amber-300' : 'text-red-300'}>{run.error}</p>}

          {run.secret && !trace ? (
            <div className="flex flex-col gap-2 rounded-lg border border-amber-300/50 px-3 py-2">
              <p>Tento běh obsahuje informace, které jako hráč nemáš znát. Zobrazit?</p>
              <button
                type="button"
                onClick={reveal}
                disabled={revealing}
                className="self-start px-3 py-1 rounded-lg border border-amber-300/60 hover:border-amber-300 transition-colors disabled:opacity-50 cursor-pointer"
              >
                {revealing ? 'Načítám…' : 'Zobrazit'}
              </button>
            </div>
          ) : trace ? (
            <TraceSections run={run} trace={trace} copied={copied} onCopy={copyMessages} />
          ) : (
            <p className="opacity-70">Běh nemá stopu.</p>
          )}
        </>
      )}
    </Overlay>
  )
}

function TraceSections({ run, trace, copied, onCopy }: { run: GenerationRun; trace: GenerationTrace; copied: boolean; onCopy: () => void }) {
  const { context } = trace
  const builder = context.builderId
    ? (manifestById(context.builderId)?.contextBuilder?.label ?? context.builderId)
    : 'žádný'
  return (
    <div className="flex flex-col gap-2">
      <Section title={`Kontext – ${builder} (~${formatTokens(context.tokens)} tokenů)`}>
        <ContextView context={context} />
      </Section>

      <Section title={`Skrytá paměť scény (${trace.memory.length})`}>
        {trace.memory.length === 0
          ? <p className="opacity-70">K běhu nebyla přiložená žádná položka.</p>
          : <ul className="list-disc pl-5">{trace.memory.map(m => <li key={m.id}>{m.title}</li>)}</ul>}
      </Section>

      <Section title={`Zprávy pro AI (${trace.messages.length})`}>
        {trace.messages.length === 0 ? (
          <p className="opacity-70">Běh skončil dřív, než se zprávy sestavily.</p>
        ) : (
          <>
            <button
              type="button"
              onClick={onCopy}
              className="self-start text-xs px-2 py-0.5 rounded-md border border-[var(--accent)]/40 hover:border-[var(--accent)] transition-colors cursor-pointer"
            >
              {copied ? '✓ Zkopírováno' : '📋 Kopírovat'}
            </button>
            {trace.messages.map((m, i) => (
              <details key={i} className="pl-2">
                <summary className="cursor-pointer select-none">{ROLE_LABELS[m.role]} <span className="opacity-60">({m.content.length.toLocaleString('cs-CZ')} znaků)</span></summary>
                <Pre>{m.content}</Pre>
              </details>
            ))}
          </>
        )}
      </Section>

      <Section title="Odpověď AI">
        {trace.responseText === null ? <p className="opacity-70">Odpověď nepřišla.</p> : <Pre>{trace.responseText}</Pre>}
      </Section>

      <Section title="Vstup a výstup generátoru">
        <div className="text-xs opacity-70">Vstup z dialogu</div>
        <Pre>{json(run.input)}</Pre>
        <div className="text-xs opacity-70">Výstup po zpracování</div>
        <Pre>{json(run.output)}</Pre>
      </Section>
    </div>
  )
}

/** Seznam běhů generování scény (poslední položka spouštěče ✨) */
export function GenerationRunsModal({ game, sceneId, onOpenRun, onClose }: {
  game: string
  sceneId: string
  onOpenRun: (runId: string) => void
  onClose: () => void
}) {
  const [runs, setRuns] = useState<GenerationRunSummary[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    api.listGenerationRuns(game, { scene: sceneId, limit: 100 })
      .then(r => { if (!cancelled) setRuns(r) })
      .catch((err: unknown) => { if (!cancelled) setError(errorMessage(err, 'Historii generování se nepodařilo načíst.')) })
    return () => { cancelled = true }
  }, [game, sceneId])

  return (
    <Overlay onClose={onClose} width="w-[640px]">
      <Header title="🔍 Historie generování scény" onClose={onClose} />
      {error && <p className="text-red-300">{error}</p>}
      {!runs && !error && <p className="opacity-70">načítám…</p>}
      {runs && runs.length === 0 && <p className="opacity-70">Ve scéně zatím nic generováno nebylo.</p>}
      {runs && runs.length > 0 && (
        <ul className="flex flex-col">
          {runs.map(r => (
            <li key={r.id}>
              <button
                type="button"
                onClick={() => onOpenRun(r.id)}
                className="w-full flex items-center gap-3 px-2 py-1.5 rounded-md text-left hover:bg-white/5 cursor-pointer"
              >
                <span className="flex-1 truncate">{generatorLabel(r.moduleId, r.generatorId)}{r.secret ? ' 🔒' : ''}</span>
                {r.status !== 'ok' && <span className={r.status === 'error' ? 'text-red-300' : 'text-amber-300'}>{STATUS_LABELS[r.status]}</span>}
                <span className="text-xs opacity-60">{formatTime(r.createdAt)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Overlay>
  )
}
