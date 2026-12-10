import type { ContextPreview } from '@solo-rpg/shared'
import { useEffect, useState } from 'react'
import * as api from '../utils/api'
import { ContextView, Header, Overlay } from './GenerationRunModal'
import { manifestById } from './registry'

const errorMessage = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback)

/**
 * Náhled kontextu (docs/ARCHITECTURE_AI_GENERATION.md §10): co by účinný sestavovač kontextu dodal generátoru
 * v dané scéně. AI se nevolá. Tajný kontext se ukáže až po potvrzení – stejně jako tajný běh.
 */
export function ContextPreviewModal({ game, sceneId, sceneTitle, onClose }: { game: string; sceneId: string; sceneTitle: string; onClose: () => void }) {
  const [preview, setPreview] = useState<ContextPreview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [revealing, setRevealing] = useState(false)

  useEffect(() => {
    let cancelled = false
    api.previewContext(game, sceneId)
      .then(p => { if (!cancelled) setPreview(p) })
      .catch((err: unknown) => { if (!cancelled) setError(errorMessage(err, 'Kontext se nepodařilo sestavit.')) })
    return () => { cancelled = true }
  }, [game, sceneId])

  const reveal = () => {
    setRevealing(true)
    api.previewContext(game, sceneId, true)
      .then(setPreview)
      .catch((err: unknown) => setError(errorMessage(err, 'Kontext se nepodařilo sestavit.')))
      .finally(() => setRevealing(false))
  }

  const builder = preview?.builderId ? (manifestById(preview.builderId)?.contextBuilder?.label ?? preview.builderId) : null
  return (
    <Overlay onClose={onClose} width="w-[860px]">
      <Header title={`🧭 Kontext pro scénu „${sceneTitle}“`} onClose={onClose} />
      {error && <p className="text-red-300">{error}</p>}
      {!preview && !error && <p className="opacity-70">sestavuji…</p>}
      {preview && !preview.builderId && <p className="opacity-70">Kampaň nemá zapnutý sestavovač kontextu – generátory dostanou jen zadání a aktuální scénu.</p>}
      {preview?.builderId && (
        <>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs opacity-90">
            <span>{builder}</span>
            <span title="Odhad velikosti kontextu / rozpočet, se kterým sestavovač pracoval">
              ~{preview.tokens.toLocaleString('cs-CZ')} z {preview.budgetTokens.toLocaleString('cs-CZ')} tokenů
            </span>
            {preview.secret && <span title="Kontext obsahuje informace, které hráč nemá vidět">🔒 tajný</span>}
          </div>
          {preview.hidden ? (
            <div className="flex flex-col gap-2 rounded-lg border border-amber-300/50 px-3 py-2">
              <p>Kontext obsahuje informace, které jako hráč nemáš znát. Zobrazit?</p>
              <button
                type="button"
                onClick={reveal}
                disabled={revealing}
                className="self-start px-3 py-1 rounded-lg border border-amber-300/60 hover:border-amber-300 transition-colors disabled:opacity-50 cursor-pointer"
              >
                {revealing ? 'Načítám…' : 'Zobrazit'}
              </button>
              <ContextView context={{ sections: [], sources: preview.sources, warnings: preview.warnings }} />
            </div>
          ) : (
            <ContextView context={preview} open />
          )}
        </>
      )}
    </Overlay>
  )
}
