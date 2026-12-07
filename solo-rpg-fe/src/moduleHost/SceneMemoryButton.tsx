import type { SceneMemoryItem, SceneMeta } from '@solo-rpg/shared'
import { useEffect, useState } from 'react'
import * as api from '../utils/api'
import { useModuleHostInternal } from './context'
import { Overlay, Pre } from './GenerationRunModal'
import { MODULE_MANIFESTS, generatorLabel, manifestById } from './registry'

/** Skrytou paměť zapisují jen generátory – bez nich v registru se nenačítá ani nezobrazuje */
const HAS_GENERATORS = MODULE_MANIFESTS.some(m => (m.generators?.length ?? 0) > 0)

const formatTime = (ms: number) => new Date(ms).toLocaleString('cs-CZ', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })
const errorMessage = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback)

/**
 * Tlačítko 🔒 skryté paměti scény (docs/ARCHITECTURE_AI_GENERATION.md §7.4) – jen když scéna nějakou má. Dialog ukáže
 * názvy položek; obsah až po odkrytí, které je nevratné.
 */
export default function SceneMemoryButton({ scene }: { scene: SceneMeta }) {
  const host = useModuleHostInternal()
  const game = host?.gameName
  const version = host?.generationVersion ?? 0
  const [loaded, setLoaded] = useState<{ key: string; items: SceneMemoryItem[] } | null>(null)
  const [open, setOpen] = useState(false)
  const key = `${game}:${scene.id}`

  useEffect(() => {
    if (!HAS_GENERATORS || !game) return
    let cancelled = false
    api.listSceneMemory(game, scene.id)
      .then(items => { if (!cancelled) setLoaded({ key: `${game}:${scene.id}`, items }) })
      .catch((err: unknown) => console.error('[skrytá paměť] načtení selhalo', err))
    return () => { cancelled = true }
  }, [game, scene.id, version])

  const items = loaded?.key === key ? loaded.items : []
  if (!game || (items.length === 0 && !open)) return null

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title="Skrytá paměť scény – co ví jen vypravěč"
        className="shrink-0 h-7 px-1.5 rounded-md border border-[var(--accent)]/60 bg-black/50 flex items-center gap-1 text-xs text-[var(--accent)] hover:bg-black/80 hover:border-[var(--accent)] transition-all"
      >
        🔒 {items.length}
      </button>
      {open && (
        <SceneMemoryModal
          game={game}
          sceneId={scene.id}
          items={items}
          onItemsChange={next => setLoaded({ key, items: next })}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  )
}

function SceneMemoryModal({ game, sceneId, items, onItemsChange, onClose }: {
  game: string
  sceneId: string
  items: SceneMemoryItem[]
  onItemsChange: (items: SceneMemoryItem[]) => void
  onClose: () => void
}) {
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const run = (itemId: string, action: () => Promise<SceneMemoryItem[]>) => {
    setBusy(itemId)
    setError(null)
    action()
      .then(onItemsChange)
      .catch((err: unknown) => setError(errorMessage(err, 'Akce se nepodařila.')))
      .finally(() => setBusy(null))
  }

  const reveal = (item: SceneMemoryItem) => {
    if (!window.confirm(`Odkrýt „${item.title}“? Uvidíš, co ví jen vypravěč – odkrytí nejde vrátit.`)) return
    run(item.id, async () => {
      const revealed = await api.revealSceneMemory(game, sceneId, item.id)
      return items.map(i => (i.id === item.id ? revealed : i))
    })
  }

  const remove = (item: SceneMemoryItem) => {
    if (!window.confirm(`Smazat „${item.title}“ ze skryté paměti scény? AI ji už nedostane.`)) return
    run(item.id, async () => {
      await api.deleteSceneMemory(game, sceneId, item.id)
      return items.filter(i => i.id !== item.id)
    })
  }

  return (
    <Overlay onClose={onClose} width="w-[640px]">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-semibold text-[var(--accent)]">🔒 Skrytá paměť scény</h2>
        <button type="button" onClick={onClose} title="Zavřít" className="text-lg opacity-70 hover:opacity-100 cursor-pointer">✕</button>
      </div>
      <p className="opacity-80">
        Co ví jen vypravěč: AI to dostává při generování v této scéně, ty vidíš jen názvy. Obsah položky uvidíš po odkrytí.
      </p>
      {error && <p className="text-red-300">{error}</p>}
      {items.length === 0 && <p className="opacity-70">Scéna nemá žádnou skrytou paměť.</p>}
      <ul className="flex flex-col gap-2">
        {items.map(item => (
          <li key={item.id} className="rounded-lg border border-[var(--accent)]/30 px-3 py-2 flex flex-col gap-2">
            <div className="flex items-start gap-3">
              <div className="flex-1 min-w-0">
                <div className="font-semibold">{item.revealed ? '🔓' : '🔒'} {item.title}</div>
                <div className="text-xs opacity-60">
                  {manifestById(item.moduleId) ? generatorLabel(item.moduleId, item.generatorId) : item.moduleId} · {formatTime(item.createdAt)}
                </div>
              </div>
              {!item.revealed && (
                <button
                  type="button"
                  onClick={() => reveal(item)}
                  disabled={busy !== null}
                  className="shrink-0 text-xs px-2 py-0.5 rounded-md border border-amber-300/50 hover:border-amber-300 transition-colors disabled:opacity-50 cursor-pointer"
                >
                  Odkrýt
                </button>
              )}
              <button
                type="button"
                onClick={() => remove(item)}
                disabled={busy !== null}
                className="shrink-0 text-xs px-2 py-0.5 rounded-md border border-red-400/50 hover:border-red-400 transition-colors disabled:opacity-50 cursor-pointer"
              >
                Smazat
              </button>
            </div>
            {item.revealed && item.markdown !== undefined && <Pre>{item.markdown}</Pre>}
          </li>
        ))}
      </ul>
    </Overlay>
  )
}
