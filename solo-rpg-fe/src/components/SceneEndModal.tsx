import { useEffect, useRef, useState } from 'react'
import { SCENE_TITLE_MAX, type SceneMeta } from '@solo-rpg/shared'
import * as api from '../utils/api'
import { useEscapeKey } from '../utils/escapeKey'

interface SceneEndModalProps {
  game: string
  scene: SceneMeta
  /** Ukončení před založením nové scény: napřed se zeptá, jde přeskočit, po uložení se pokračuje novou scénou */
  beforeCreate?: boolean
  /** Shrnutí je uložené – scéna je ukončená */
  onEnded: (scene: SceneMeta) => void
  /** „Pokračovat bez ukončení“ (jen `beforeCreate`) */
  onSkip?: () => void
  onClose: () => void
}

type Phase = 'ask' | 'summarizing' | 'review'

const inputClass = 'bg-black/60 border border-[var(--accent)]/60 rounded-md px-3 py-2 text-[var(--text)] focus:outline-none focus:border-[var(--accent)]'
const buttonClass = 'px-4 py-2 rounded-md border border-[var(--accent)]/40 text-[var(--text)] hover:border-[var(--accent)] transition-colors disabled:opacity-50'
const primaryClass = 'px-4 py-2 rounded-md bg-[var(--accent)] text-white font-semibold hover:opacity-80 transition-opacity disabled:opacity-40'

/**
 * Ukončení scény = uložení shrnutí: AI napíše shrnutí (u scény s výchozím názvem navrhne i název), hráč ho zkontroluje
 * a uloží. Uložené shrnutí spustí hooky modulů „scéna shrnuta“ (např. aktualizaci grafu).
 */
export default function SceneEndModal({ game, scene, beforeCreate = false, onEnded, onSkip, onClose }: SceneEndModalProps) {
  const [phase, setPhase] = useState<Phase>(beforeCreate ? 'ask' : 'summarizing')
  const [summary, setSummary] = useState('')
  const [title, setTitle] = useState(scene.title)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  // Zavřený dialog výsledek běžícího shrnutí zahodí
  const closed = useRef(false)
  const started = useRef(false)

  const summarize = async () => {
    setPhase('summarizing')
    setError(null)
    try {
      const result = await api.summarizeScene(game, scene.id)
      if (closed.current) return
      setSummary(result.summary)
      if (result.title) setTitle(result.title)
      setPhase('review')
    } catch (err) {
      if (closed.current) return
      setError(err instanceof Error ? `AI shrnutí selhalo: ${err.message}` : 'AI shrnutí selhalo.')
      setPhase('review')
    }
  }

  // 🏁 v pásu scény = rovnou shrnout (ref brání dvojímu volání AI ve StrictMode)
  useEffect(() => {
    if (beforeCreate || started.current) return
    started.current = true
    void summarize()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const close = () => {
    closed.current = true
    onClose()
  }
  // Rozepsané shrnutí se Esc / klikem mimo neztratí
  const dismissable = phase !== 'review' || !summary.trim()
  useEscapeKey(() => { if (dismissable && !saving) close() })

  const save = async () => {
    const text = summary.trim()
    if (!text || saving) return
    setSaving(true)
    setError(null)
    try {
      const saved = await api.updateScene(game, scene.id, { title: title.trim() || scene.title, summary: text })
      closed.current = true
      onEnded(saved)
    } catch (err) {
      setError(err instanceof Error ? `Uložení shrnutí selhalo: ${err.message}` : 'Uložení shrnutí selhalo.')
    } finally {
      setSaving(false)
    }
  }

  const skip = () => {
    closed.current = true
    onSkip?.()
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4" onClick={() => { if (dismissable && !saving) close() }}>
      <div
        className="bg-[#111] border-2 border-[var(--accent)]/60 rounded-xl p-6 w-[720px] max-w-full max-h-full overflow-y-auto flex flex-col gap-4 text-left text-sm text-[var(--text)]"
        onClick={e => e.stopPropagation()}
      >
        <h2 className="text-xl font-bold text-[var(--accent)]">🏁 Ukončit scénu „{scene.title}“</h2>

        {phase === 'ask' && (
          <p className="opacity-80">
            Scéna ještě není ukončená{scene.summary.trim() && scene.summaryStale ? ' – od shrnutí se do ní dopsalo' : ''}. Ukončit ji teď? AI napíše shrnutí,
            ty ho zkontroluješ a po uložení se podle něj aktualizuje graf. Když ji neukončíš, zůstane v seznamu scén jako neukončená (⚠️).
          </p>
        )}

        {phase === 'summarizing' && (
          <div className="border border-[var(--accent)]/40 rounded-md px-3 py-2 bg-black/40 animate-pulse">
            ⏳ AI píše shrnutí scény… U delší scény to může chvíli trvat.
          </div>
        )}

        {error && <div className="text-red-300 border border-red-500/40 rounded-md px-3 py-2 bg-red-900/20">{error}</div>}

        {phase === 'review' && (summary || !error) && (
          <>
            <label className="flex flex-col gap-1">
              Název scény
              <input value={title} maxLength={SCENE_TITLE_MAX} onChange={e => setTitle(e.target.value)} className={inputClass} />
            </label>
            <label className="flex flex-col gap-1">
              Shrnutí děje scény <span className="opacity-60">(markdown – můžeš ho před uložením upravit)</span>
              <textarea
                rows={12}
                value={summary}
                onChange={e => setSummary(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter' && e.ctrlKey) {
                    e.preventDefault()
                    void save()
                  }
                }}
                className={`${inputClass} font-mono resize-y whitespace-pre-wrap`}
              />
            </label>
          </>
        )}

        <div className="flex justify-end gap-2 flex-wrap">
          <button type="button" onClick={close} disabled={saving} className={buttonClass}>
            Zrušit
          </button>
          {beforeCreate && onSkip && (
            <button type="button" onClick={skip} disabled={saving} className={buttonClass} title="Založit novou scénu a tuhle nechat neukončenou">
              Pokračovat bez ukončení
            </button>
          )}
          {phase === 'ask' && (
            <button type="button" onClick={() => void summarize()} className={primaryClass}>
              🏁 Ukončit{beforeCreate ? ' a pokračovat' : ''}
            </button>
          )}
          {phase === 'review' && (
            <button type="button" onClick={() => void summarize()} disabled={saving} className={buttonClass} title="Nechat AI napsat shrnutí znovu">
              🔁 Znovu
            </button>
          )}
          {phase === 'review' && summary && (
            <button type="button" onClick={() => void save()} disabled={saving || !summary.trim()} className={primaryClass}>
              {saving ? 'Ukládám…' : beforeCreate ? '✓ Uložit, ukončit a pokračovat' : '✓ Uložit a ukončit'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
