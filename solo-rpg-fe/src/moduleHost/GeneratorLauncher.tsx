import type { SceneMeta } from '@solo-rpg/shared'
import { useEffect, useRef, useState } from 'react'
import { useModuleHostInternal } from './context'

const buttonClass = 'shrink-0 w-7 h-7 rounded-md border border-[var(--accent)]/60 bg-black/50 flex items-center justify-center text-xs text-[var(--accent)] hover:bg-black/80 hover:border-[var(--accent)] transition-all'

/**
 * Spouštěč generátorů ✨ v pásu scény (docs/ARCHITECTURE_AI_GENERATION.md §8.1): nabídka generátorů zapnutých modulů
 * pro režim aktuální scény a historie generování scény. Bez generátoru se nevykreslí.
 */
export default function GeneratorLauncher({ scene }: { scene: SceneMeta }) {
  const host = useModuleHostInternal()
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('pointerdown', onPointerDown)
    return () => window.removeEventListener('pointerdown', onPointerDown)
  }, [open])

  if (!host) return null
  const items = host.enabled.flatMap(module => (module.manifest.generators ?? [])
    .filter(spec => spec.sceneModes.includes(scene.mode) && module.generators?.[spec.id])
    .map(spec => ({ moduleId: module.manifest.id, spec })))
  if (items.length === 0) return null

  const choose = (action: () => void) => {
    setOpen(false)
    action()
  }

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        title="Generovat pomocí AI (generátory modulů)"
        aria-expanded={open}
        className={buttonClass}
      >
        ✨
      </button>
      {open && (
        <div className="absolute left-0 top-full mt-1 z-20 w-72 rounded-lg border border-[var(--accent)]/60 bg-[#111] shadow-lg py-1 text-[var(--text)]">
          {items.map(({ moduleId, spec }) => (
            <button
              key={`${moduleId}:${spec.id}`}
              type="button"
              onClick={() => choose(() => host.openGenerator(moduleId, spec.id))}
              className="w-full flex items-start gap-2 px-3 py-1.5 text-left hover:bg-white/5 cursor-pointer"
            >
              <span className="shrink-0">{spec.icon}</span>
              <span className="flex flex-col min-w-0">
                <span>{spec.label}</span>
                <span className="text-xs opacity-60">{spec.hint}</span>
              </span>
            </button>
          ))}
          <div className="my-1 border-t border-[var(--accent)]/20" />
          <button
            type="button"
            onClick={() => choose(host.openGenerationRuns)}
            className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-xs opacity-80 hover:bg-white/5 hover:opacity-100 cursor-pointer"
          >
            🔍 Historie generování
          </button>
        </div>
      )}
    </div>
  )
}
