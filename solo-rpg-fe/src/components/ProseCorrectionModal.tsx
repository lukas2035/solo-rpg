import { useMemo } from 'react'
import { diffWords } from 'diff'
import { useEscapeKey } from '../utils/escapeKey'

/** Blok textu před a po korekci */
export interface CorrectionChange {
  original: string
  corrected: string
}

interface ProseCorrectionModalProps {
  /** Korektor právě pracuje */
  busy: boolean
  /** Počet odstavců poslaných ke korekci */
  total: number
  error: string | null
  /** Změněné odstavce; null = výsledek ještě není */
  changes: CorrectionChange[] | null
  /** Počet odstavců, které se opravit nepodařilo, a důvody */
  failed: number
  errors: string[]
  onApply: () => void
  onRetry: () => void
  onClose: () => void
}

const plural = (n: number, one: string, few: string, many: string) => (n === 1 ? one : n >= 2 && n <= 4 ? few : many)

/**
 * Ruční korekce celé prózové scény (🩹): během korekce ukazuje průběh, potom jen změněné odstavce jako porovnání
 * (zelená = nový text, přeškrtnuté = smazáno). „Použít opravy“ je promítne do editoru, „Zahodit“ text nechá beze změny.
 */
export default function ProseCorrectionModal({ busy, total, error, changes, failed, errors, onApply, onRetry, onClose }: ProseCorrectionModalProps) {
  const diffs = useMemo(() => changes?.map(c => diffWords(c.original, c.corrected)) ?? [], [changes])
  const hasChanges = !!changes && changes.length > 0
  // Esc / klik mimo dialog: během korekce a u neprovedených oprav se dialog nezavírá (jen tlačítky)
  useEscapeKey(() => { if (!busy && !hasChanges) onClose() })

  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4" onClick={() => { if (!busy && !hasChanges) onClose() }}>
      <div
        className="bg-[#111] border-2 border-cyan-500/60 rounded-xl p-6 w-[860px] max-w-full max-h-full overflow-y-auto flex flex-col gap-4"
        onClick={e => e.stopPropagation()}
      >
        <h2 className="text-xl font-bold text-cyan-300">🩹 Korekce scény</h2>
        <p className="text-sm text-[var(--text)] opacity-80">
          AI korektor opraví gramatiku, skloňování, překlepy a slova, která v příběhu nedávají smysl. Obrázky, tabulky a oddělovače se neposílají.
        </p>

        {busy && (
          <div className="text-sm text-cyan-100 border border-cyan-500/40 rounded-md px-3 py-2 bg-cyan-950/60 animate-pulse">
            ⏳ Korektor opravuje {total} {plural(total, 'odstavec', 'odstavce', 'odstavců')}… U delší scény to může chvíli trvat.
          </div>
        )}
        {error && <div className="text-sm text-red-300 border border-red-500/40 rounded-md px-3 py-2 bg-red-900/20">{error}</div>}
        {!busy && failed > 0 && (
          <div className="text-sm text-amber-200 border border-amber-500/40 rounded-md px-3 py-2 bg-amber-900/20">
            ⚠️ {failed} {plural(failed, 'odstavec se nepodařilo', 'odstavce se nepodařilo', 'odstavců se nepodařilo')} opravit – {failed === 1 ? 'zůstane' : 'zůstanou'} beze změny.
            {errors.length > 0 && <span className="block mt-1 opacity-80">{errors.join(' · ')}</span>}
          </div>
        )}

        {changes && !busy && (
          changes.length === 0 ? (
            <div className="text-sm text-green-200 border border-green-500/40 rounded-md px-3 py-2 bg-green-900/20">✓ Korektor nenašel nic k opravě.</div>
          ) : (
            <div className="flex flex-col gap-2">
              <div className="text-sm text-[var(--text)] opacity-80">
                {changes.length === 1 ? 'Změněný odstavec' : `Změněné odstavce (${changes.length} z ${total})`}
              </div>
              <div className="max-h-[55vh] overflow-y-auto flex flex-col gap-2 pr-1">
                {diffs.map((diff, i) => (
                  <div key={i} className="rounded-md border border-cyan-500/30 bg-white/5 px-4 py-3 font-serif text-[15px] leading-relaxed text-[var(--text)] whitespace-pre-wrap break-words">
                    {diff.map((part, k) => part.added
                      ? <ins key={k} className="no-underline bg-green-500/25 text-green-100 rounded-sm">{part.value}</ins>
                      : part.removed
                        ? <del key={k} className="line-through bg-red-500/20 text-red-200/80 rounded-sm">{part.value}</del>
                        : <span key={k}>{part.value}</span>)}
                  </div>
                ))}
              </div>
              <div className="text-xs opacity-60 text-[var(--text)]">
                <ins className="no-underline bg-green-500/25 text-green-100 px-1 rounded-sm">zelená</ins> = nový text, <del className="bg-red-500/20 text-red-200/80 px-1 rounded-sm">přeškrtnuté</del> = smazáno
              </div>
            </div>
          )
        )}

        <div className="flex justify-end gap-2 flex-wrap">
          <button type="button" onClick={onClose} className={`px-4 py-2 rounded-md border transition-colors ${hasChanges ? 'border-red-500/40 text-red-200 hover:border-red-400' : 'border-[var(--accent)]/40 text-[var(--text)] hover:border-[var(--accent)]'}`}>
            {busy ? 'Zrušit' : hasChanges ? 'Zahodit opravy' : 'Zavřít'}
          </button>
          {!busy && (error || failed > 0) && (
            <button type="button" onClick={onRetry} className="px-4 py-2 rounded-md border border-cyan-400/60 text-cyan-100 hover:border-cyan-300 transition-colors">
              🔁 Spustit znovu
            </button>
          )}
          {hasChanges && !busy && (
            <button type="button" onClick={onApply} className="px-4 py-2 rounded-md border border-green-400 bg-green-700/50 text-green-50 font-semibold hover:bg-green-600/60 transition-colors">
              ✓ Použít opravy ({changes.length})
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
