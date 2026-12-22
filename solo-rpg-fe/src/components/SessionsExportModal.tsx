import { useEffect, useState } from 'react'
import { campaignNarratorName, sessionDurationSeconds, type GameSession, type ProseDoc, type StoryEntry } from '@solo-rpg/shared'
import * as api from '../utils/api'
import { downloadTextFile } from '../utils/exportGame'
import { buildSessionsMarkdown, formatSessionDate, formatSessionDuration, formatSessionFun, sessionSceneTitles, sessionsExportFileName, type SessionScenesAppendix } from '../utils/exportSessions'

interface SessionsExportModalProps {
  game: string
  sessions: GameSession[]
  onClose: () => void
}

type ExportTarget = 'copy' | 'download'

/**
 * Dialog „Exportovat sezení“: hráč zaškrtne sezení, která se mají dostat do Markdownu,
 * a zkopíruje je do schránky nebo stáhne jako `.md` soubor. Výchozí stav = všechna sezení i s obsahem připojených scén.
 * Když by v exportu chyběl obsah scén, dialog na to předem upozorní a nechá si to potvrdit.
 */
export default function SessionsExportModal({ game, sessions, onClose }: SessionsExportModalProps) {
  const ordered = [...sessions].sort((a, b) => b.startedAt - a.startedAt)
  const [selected, setSelected] = useState<Set<string>>(() => new Set(ordered.map(s => s.id)))
  const [status, setStatus] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const [includeScenes, setIncludeScenes] = useState(true)
  const [busy, setBusy] = useState(false)
  /** Export čekající na potvrzení, že v něm nebude obsah scén */
  const [pendingExport, setPendingExport] = useState<ExportTarget | null>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (pendingExport) setPendingExport(null)
      else onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, pendingExport])

  const isSelection = selected.size < ordered.length
  const chosen = ordered.filter(s => selected.has(s.id))
  const adultIds = ordered.filter(s => s.adult).map(s => s.id)
  const chosenSceneCount = sessionSceneTitles(chosen).length

  /** Odškrtne sezení označená 🔞; zbytek výběru nechá, jak je */
  const deselectAdult = () =>
    setSelected(prev => {
      const next = new Set(prev)
      for (const id of adultIds) next.delete(id)
      return next
    })

  const toggle = (id: string) =>
    setSelected(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const markdown = async (withScenes: boolean): Promise<string> => {
    const sceneTitles = new Set(sessionSceneTitles(chosen))
    if (!withScenes || !sceneTitles.size) return buildSessionsMarkdown(game, chosen, ordered.length)
    // Obsah se načítá jen pro scény připojené k vybraným sezením
    const detail = await api.getGame(game)
    const entriesByScene: Record<string, StoryEntry[]> = {}
    const proseByScene: Record<string, ProseDoc | null> = {}
    await Promise.all(
      detail.scenes
        .filter(s => sceneTitles.has(s.title))
        .map(async s => {
          if (s.mode === 'prose') proseByScene[s.id] = (await api.getSceneProse(game, s.id)).doc
          else entriesByScene[s.id] = await api.getSceneEntries(game, s.id)
        })
    )
    const appendix: SessionScenesAppendix = {
      allScenes: detail.scenes,
      characters: detail.setup.characters,
      narratorName: campaignNarratorName(detail.setup.narratorName),
      entriesByScene,
      proseByScene,
    }
    return buildSessionsMarkdown(game, chosen, ordered.length, appendix)
  }

  const runExport = async (target: ExportTarget, withScenes: boolean) => {
    if (!chosen.length || busy) return
    setPendingExport(null)
    setStatus(null)
    setBusy(true)
    const attachesScenes = withScenes && chosenSceneCount > 0
    const scenesNote = attachesScenes ? ` včetně ${chosenSceneCount} připojených scén` : ' bez obsahu scén'
    try {
      const text = await markdown(withScenes)
      if (target === 'copy') {
        await navigator.clipboard.writeText(text)
        setStatus({ kind: 'ok', text: `Zkopírováno ${chosen.length} sezení${scenesNote} do schránky.` })
      } else {
        downloadTextFile(sessionsExportFileName(game, isSelection), text)
        setStatus({ kind: 'ok', text: `Staženo ${chosen.length} sezení${scenesNote} jako .md soubor.` })
      }
    } catch {
      const failed = target === 'copy' ? 'kopírování do schránky' : 'stažení souboru'
      setStatus({ kind: 'error', text: attachesScenes ? `Načtení scén nebo ${failed} selhalo.` : `Export selhal (${failed}).` })
    } finally {
      setBusy(false)
    }
  }

  const requestExport = (target: ExportTarget) => {
    if (includeScenes && chosenSceneCount) void runExport(target, true)
    else setPendingExport(target)
  }

  const exportWithScenes = (target: ExportTarget) => {
    setIncludeScenes(true)
    void runExport(target, true)
  }

  return (
    <div className="fixed inset-0 z-[60] bg-black/80 flex items-center justify-center p-4" onClick={onClose}>
      <div
        className="bg-[#111] border-2 border-[var(--accent)]/60 rounded-xl p-6 w-[640px] max-w-full max-h-full overflow-y-auto flex flex-col gap-4 text-left text-[var(--text)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-xl font-bold text-[var(--accent)]">📄 Exportovat sezení – {game}</h2>
          <button type="button" onClick={onClose} title="Zavřít (Esc)" className="px-2 py-1 rounded-md border border-[var(--accent)]/40 hover:border-[var(--accent)] text-sm transition-colors">✕</button>
        </div>
        <p className="text-sm opacity-80">
          Vyber sezení, která se mají exportovat. Každé obsahuje datum začátku, dobu trvání (včetně naměřené doby, pokud byla upravena),
          hodnocení, názvy připojených scén a popis. Výsledek zkopíruj do schránky nebo stáhni jako <code>.md</code>.
        </p>

        <div className="flex flex-wrap gap-2 text-sm">
          <button type="button" onClick={() => setSelected(new Set(ordered.map(s => s.id)))} className="px-3 py-1 rounded-lg border border-[var(--accent)]/40 hover:border-[var(--accent)] transition-colors">
            Vybrat vše
          </button>
          <button type="button" onClick={() => setSelected(new Set())} className="px-3 py-1 rounded-lg border border-[var(--accent)]/40 hover:border-[var(--accent)] transition-colors">
            Zrušit výběr
          </button>
          {adultIds.length > 0 && (
            <button
              type="button"
              onClick={deselectAdult}
              disabled={!adultIds.some(id => selected.has(id))}
              title={`Odškrtne sezení označená jako obsah pro dospělé (${adultIds.length}); ostatní výběr zůstane`}
              className="px-3 py-1 rounded-lg border border-[var(--accent)]/40 hover:border-[var(--accent)] transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            >
              Zrušit výběr 🔞
            </button>
          )}
          <span className="ml-auto self-center opacity-70">{selected.size} / {ordered.length} sezení</span>
        </div>

        <ul className="flex flex-col gap-1 max-h-[50vh] overflow-y-auto border border-[var(--accent)]/30 rounded-lg p-2">
          {!ordered.length && <li className="text-sm opacity-70 px-2 py-1">Zatím žádné sezení.</li>}
          {ordered.map(s => {
            const checked = selected.has(s.id)
            return (
              <li key={s.id}>
                <label className={`flex items-start gap-3 px-2 py-1.5 rounded-md cursor-pointer select-none transition-colors ${checked ? 'bg-[var(--accent)]/15' : 'opacity-70 hover:opacity-100 hover:bg-white/5'}`}>
                  <input type="checkbox" checked={checked} onChange={() => toggle(s.id)} className="mt-1 accent-[var(--accent)]" />
                  <span className="flex flex-col text-sm">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold">{formatSessionDate(s.startedAt)}</span>
                      <span className="opacity-70">{formatSessionDuration(sessionDurationSeconds(s))}</span>
                      {s.customDurationSeconds !== undefined && <span className="text-xs opacity-60">(vlastní doba)</span>}
                      <span className="text-amber-300 font-bold">★ {formatSessionFun(s.fun)}</span>
                      {s.adult && <span title="Obsah pro dospělé (erotika a sex)">🔞</span>}
                      {s.scenes.length > 0 && (
                        <span title={`Připojené scény: ${s.scenes.join(', ')}`} className="text-xs opacity-60">🎬 {s.scenes.length}</span>
                      )}
                    </span>
                    {s.description.trim() && <span className="text-xs opacity-60 line-clamp-2 whitespace-pre-wrap">{s.description}</span>}
                  </span>
                </label>
              </li>
            )
          })}
        </ul>

        <label
          className={`flex items-start gap-2 text-sm select-none ${chosenSceneCount ? 'cursor-pointer' : 'opacity-50'}`}
          title="Na konec exportu se přidá plný text scén připojených k vybraným sezením s vysvětlením pro AI, proč tam jsou"
        >
          <input
            type="checkbox"
            checked={includeScenes && chosenSceneCount > 0}
            disabled={!chosenSceneCount}
            onChange={(e) => setIncludeScenes(e.target.checked)}
            className="mt-0.5 w-4 h-4 accent-[var(--accent)] cursor-pointer"
          />
          <span>
            🎬 Exportovat i připojené scény <span className="opacity-60">({chosenSceneCount} u vybraných sezení)</span>
            <span className="block text-xs opacity-60">
              Přiloží plný text scén, aby AI poznala konkrétní důvody tvého hodnocení a poradila, co příště dělat lépe.
            </span>
          </span>
        </label>
        {status && (
          <p className={`text-sm ${status.kind === 'ok' ? 'text-emerald-300' : 'text-red-300'}`}>{status.text}</p>
        )}

        <div className="flex gap-3 justify-end">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg border border-[var(--accent)]/40 hover:border-[var(--accent)] transition-colors">
            Zavřít
          </button>
          <button type="button" onClick={() => requestExport('copy')} disabled={!chosen.length || busy} className="px-4 py-2 rounded-lg border border-[var(--accent)]/60 text-[var(--accent)] font-semibold hover:border-[var(--accent)] hover:bg-black/60 transition-all disabled:opacity-50 disabled:cursor-not-allowed">
            📋 Kopírovat do schránky
          </button>
          <button type="button" onClick={() => requestExport('download')} disabled={!chosen.length || busy} className="px-4 py-2 rounded-lg bg-[var(--accent)] text-white font-semibold hover:opacity-80 transition-opacity disabled:opacity-50 disabled:cursor-not-allowed">
            ⬇️ Stáhnout .md
          </button>
        </div>
      </div>

      {pendingExport && (
        <div
          className="fixed inset-0 z-[70] bg-black/80 flex items-center justify-center p-4"
          onClick={(e) => { e.stopPropagation(); setPendingExport(null) }}
        >
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="sessions-export-warning"
            className="bg-[#111] border-2 border-amber-400/70 rounded-xl p-6 w-[640px] max-w-full max-h-full overflow-y-auto flex flex-col gap-4 text-left text-[var(--text)]"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="sessions-export-warning" className="text-xl font-bold !text-amber-300">⚠️ Pozor, v exportu není obsah scén</h2>
            <p className="text-sm opacity-80">
              {chosenSceneCount
                ? `Exportují se jen údaje o sezeních, tvoje hodnocení a popisy. Text připojených scén (${chosenSceneCount}) v exportu nebude, protože volba „Exportovat i připojené scény“ je odškrtnutá.`
                : 'Vybraná sezení nemají připojené žádné scény, takže se exportují jen údaje o sezeních, tvoje hodnocení a popisy. Scény můžeš připojit úpravou sezení.'}
            </p>
            <div className="flex flex-wrap gap-2 justify-end text-sm">
              <button type="button" autoFocus onClick={() => setPendingExport(null)} className="px-4 py-2 rounded-lg border border-[var(--accent)]/40 hover:border-[var(--accent)] transition-colors mr-auto">
                Zpět k exportu
              </button>
              <button type="button" onClick={() => void runExport(pendingExport, false)} className="px-4 py-2 rounded-lg border border-amber-400/70 text-amber-300 hover:bg-amber-400/10 transition-colors">
                Exportovat bez scén
              </button>
              {chosenSceneCount > 0 && (
                <button type="button" onClick={() => exportWithScenes(pendingExport)} className="px-4 py-2 rounded-lg bg-[var(--accent)] text-white font-semibold hover:opacity-80 transition-opacity">
                  🎬 Přidat scény a exportovat
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
