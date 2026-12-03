import { useState } from 'react'
import type { SceneMeta } from '@solo-rpg/shared'
import { generateImagePrompt } from '../utils/api'
import { inputClass } from '../utils/forms'
import { useEscapeKey } from '../utils/escapeKey'

interface ImagePromptModalProps {
  gameName: string
  scene: SceneMeta
  /** Nejbližší předchozí scéna s neprázdným shrnutím (prázdné se přeskakují), null = žádná */
  previousScene: SceneMeta | null
  /** Text zadání z minulého otevření dialogu (aby se nemusel psát znovu) */
  initialRequest: string
  onRequestChange: (request: string) => void
  onClose: () => void
}

/**
 * Dialog „🎨 Prompt pro obrázek“: hráč česky popíše obrázek, AI kampaně pro prompty obrázků z toho (a případně ze shrnutí
 * aktuální / předchozí scény) připraví anglický prompt pro Midjourney. Výsledek jde rovnou do schránky, nebo jen do pole pod zadáním.
 */
export default function ImagePromptModal({ gameName, scene, previousScene, initialRequest, onRequestChange, onClose }: ImagePromptModalProps) {
  const hasCurrentSummary = scene.summary.trim().length > 0
  const [request, setRequest] = useState(initialRequest)
  const [includeCurrent, setIncludeCurrent] = useState(hasCurrentSummary)
  // Výchozí: shrnutí předchozí scény jen tehdy, když aktuální scéna ještě shrnutí nemá (obrázek na začátku scény)
  const [includePrevious, setIncludePrevious] = useState(!hasCurrentSummary && previousScene !== null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState('')
  const [notice, setNotice] = useState('')
  useEscapeKey(onClose, !busy)

  const canGenerate = request.trim().length > 0 && !busy

  const copy = async (text: string): Promise<boolean> => {
    try {
      await navigator.clipboard.writeText(text)
      setNotice('📋 Prompt je ve schránce.')
      return true
    } catch (err) {
      console.error('Kopírování do schránky selhalo:', err)
      setNotice('⚠️ Do schránky se zkopírovat nepodařilo – zkopíruj prompt ručně z pole níže.')
      return false
    }
  }

  const generate = async (toClipboard: boolean) => {
    if (!canGenerate) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const res = await generateImagePrompt(gameName, scene.id, {
        request: request.trim(),
        includeCurrentSummary: includeCurrent && hasCurrentSummary,
        includePreviousSummary: includePrevious && previousScene !== null,
      })
      setResult(res.prompt)
      if (toClipboard) await copy(res.prompt)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Příprava promptu selhala.')
    } finally {
      setBusy(false)
    }
  }

  const updateRequest = (value: string) => {
    setRequest(value)
    onRequestChange(value)
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4" onClick={() => !busy && onClose()}>
      <div
        className="bg-[#111] border-2 border-cyan-500/60 rounded-xl p-6 w-[720px] max-w-full max-h-full overflow-y-auto flex flex-col gap-4 text-left"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="text-xl font-bold text-cyan-300">🎨 Prompt pro obrázek (Midjourney)</h2>
        <p className="text-sm text-[var(--text)] opacity-80">
          Popiš česky, jaký obrázek chceš. AI z toho připraví anglický prompt pro Midjourney; ze zaškrtnutých shrnutí scén
          vytáhne vizuální detaily (vzhled postav, prostředí, světlo, atmosféru), které se k obrázku hodí.
        </p>

        <label className="flex flex-col gap-1 text-sm text-[var(--text)]">
          Co chceš vygenerovat (Ctrl+Enter = vygenerovat a zkopírovat)
          <textarea
            rows={5}
            autoFocus
            value={request}
            onChange={(e) => updateRequest(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && e.ctrlKey) {
                e.preventDefault()
                void generate(true)
              }
            }}
            placeholder="Např.: Klára stojí ve dveřích hospody a dívá se do deště, filmový záběr, na šířku."
            className={`${inputClass} text-sm resize-y`}
          />
        </label>

        <div className="flex flex-col gap-2 text-sm text-[var(--text)]">
          <label className={`flex items-start gap-2 ${hasCurrentSummary ? 'cursor-pointer' : 'opacity-50 cursor-not-allowed'}`}>
            <input
              type="checkbox"
              className="mt-1"
              checked={includeCurrent && hasCurrentSummary}
              disabled={!hasCurrentSummary || busy}
              onChange={(e) => setIncludeCurrent(e.target.checked)}
            />
            <span>
              Poslat shrnutí aktuální scény „{scene.title}“
              {!hasCurrentSummary && <span className="opacity-80"> – scéna zatím shrnutí nemá</span>}
            </span>
          </label>
          <label className={`flex items-start gap-2 ${previousScene ? 'cursor-pointer' : 'opacity-50 cursor-not-allowed'}`}>
            <input
              type="checkbox"
              className="mt-1"
              checked={includePrevious && previousScene !== null}
              disabled={!previousScene || busy}
              onChange={(e) => setIncludePrevious(e.target.checked)}
            />
            <span>
              {previousScene
                ? <>Poslat shrnutí předchozí scény „{previousScene.title}“</>
                : <>Poslat shrnutí předchozí scény – žádná předchozí scéna nemá shrnutí</>}
            </span>
          </label>
        </div>

        {error && <p className="text-sm text-red-400 whitespace-pre-wrap">{error}</p>}

        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" onClick={onClose} disabled={busy} className="px-4 py-2 rounded-md border border-[var(--accent)]/40 text-[var(--text)] hover:border-[var(--accent)] transition-colors disabled:opacity-50">
            Zavřít
          </button>
          <button
            type="button"
            onClick={() => void generate(false)}
            disabled={!canGenerate}
            className="px-4 py-2 rounded-md border border-cyan-400/60 text-cyan-100 hover:bg-cyan-700/30 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Jen vygenerovat
          </button>
          <button
            type="button"
            onClick={() => void generate(true)}
            disabled={!canGenerate}
            title="Vygeneruje prompt a uloží ho do schránky (přepíše její obsah)"
            className="px-4 py-2 rounded-md border border-cyan-400 bg-cyan-700/50 text-cyan-50 font-semibold hover:bg-cyan-600/60 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {busy ? '⏳ Generuji…' : '🎨 Vygenerovat do schránky 📋'}
          </button>
        </div>

        {(result || notice) && (
          <div className="flex flex-col gap-2 border-t border-cyan-500/30 pt-4">
            {notice && <p className="text-sm text-cyan-200">{notice}</p>}
            {result && (
              <>
                <textarea
                  rows={6}
                  value={result}
                  onChange={(e) => setResult(e.target.value)}
                  className={`${inputClass} text-sm resize-y font-mono`}
                />
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => void copy(result)}
                    className="px-3 py-1.5 rounded-md border border-cyan-400/60 text-cyan-100 text-sm hover:bg-cyan-700/30 transition-colors"
                  >
                    📋 Kopírovat
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
