import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkBreaks from 'remark-breaks'
import remarkGfm from 'remark-gfm'
import type { SceneMeta } from '@solo-rpg/shared'
import { inputClass } from '../utils/forms'
import { needsSummary } from '../utils/scenes'

interface SceneSummariesModalProps {
  scenes: SceneMeta[]
  /** Scéna, na kterou se přehled po otevření posune */
  currentSceneId: string | null
  /** Přepne hru na danou scénu (přehled se zavře) */
  onOpenScene?: (sceneId: string) => void
  /** Otevře úpravu scény (shrnutí se píše / generuje tam) */
  onEditScene?: (sceneId: string) => void
  /** Nad přehledem je otevřený jiný dialog (úprava scény) – Esc patří jemu */
  suspended?: boolean
  onClose: () => void
}

/**
 * Po kolika scénách se přehled vykresluje: po otevření / výběru scény se vykreslí tato scéna a tolik scén nad ní i pod ní,
 * při doscrollování na okraj vykresleného úseku se tímto směrem přidá dalších tolik scén.
 */
export const SCENE_SUMMARIES_CHUNK = 5

/** Vykreslený úsek seřazených scén: indexy `[start, end)` */
interface RenderRange {
  start: number
  end: number
}

/** Úsek kolem scény na daném indexu: scéna + `SCENE_SUMMARIES_CHUNK` scén nahoru a dolů */
const rangeAround = (index: number, count: number): RenderRange => ({
  start: Math.max(0, index - SCENE_SUMMARIES_CHUNK),
  end: Math.min(count, index + SCENE_SUMMARIES_CHUNK + 1),
})

const sceneLabel = (scene: SceneMeta) => `${String(scene.order).padStart(2, '0')} · ${scene.title}`

/**
 * Přehled shrnutí scén: jeden dlouhý posuvný seznam všech scén za sebou (název + shrnutí děje). Výběr nahoře ukazuje
 * scénu, která je právě u horního okraje seznamu, a zvolením jiné scény se na ni seznam posune.
 *
 * Kvůli výkonu (markdown desítek scén) se nevykresluje vše najednou, ale jen úsek kolem zvolené scény, který se při
 * scrollování k jeho okraji rozšiřuje nahoru i dolů – viz `SCENE_SUMMARIES_CHUNK`.
 */
export default function SceneSummariesModal({ scenes, currentSceneId, onOpenScene, onEditScene, suspended = false, onClose }: SceneSummariesModalProps) {
  const sorted = [...scenes].sort((a, b) => a.order - b.order)
  const [topSceneId, setTopSceneId] = useState<string | null>(currentSceneId ?? sorted[0]?.id ?? null)
  const listRef = useRef<HTMLDivElement | null>(null)
  const sectionRefs = useRef(new Map<string, HTMLElement>())

  useEffect(() => {
    if (suspended) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, suspended])

  /** Vykreslený úsek scén – po otevření kolem aktuální scény */
  const [range, setRange] = useState<RenderRange>(() => rangeAround(Math.max(0, sorted.findIndex(s => s.id === currentSceneId)), sorted.length))
  /** Scéna, na kterou se má seznam posunout, jakmile je vykreslená (po otevření / výběru nahoře) */
  const pendingScrollRef = useRef<string | null>(currentSceneId)
  /** Výška obsahu a pozice před přidáním scén nahoru – po vykreslení se o rozdíl posune scroll, aby obsah neposkočil */
  const prependRef = useRef<{ scrollHeight: number; scrollTop: number } | null>(null)
  const start = Math.min(range.start, sorted.length)
  const end = Math.min(range.end, sorted.length)
  const visible = sorted.slice(start, end)

  /** Rozšíří vykreslený úsek, když je vidět jeho poslední (→ další scény dolů) nebo první scéna (→ další scény nahoru) */
  const extendIfAtEdge = () => {
    const list = listRef.current
    if (!list || visible.length === 0) return
    const first = sectionRefs.current.get(visible[0].id)
    const last = sectionRefs.current.get(visible[visible.length - 1].id)
    if (end < sorted.length && last && last.offsetTop <= list.scrollTop + list.clientHeight) {
      setRange({ start, end: Math.min(sorted.length, end + SCENE_SUMMARIES_CHUNK) })
    } else if (start > 0 && first && list.scrollTop < first.offsetTop + first.offsetHeight) {
      prependRef.current = { scrollHeight: list.scrollHeight, scrollTop: list.scrollTop }
      setRange({ start: Math.max(0, start - SCENE_SUMMARIES_CHUNK), end })
    }
  }

  // Po vykreslení (změně) úseku: dorovnat scroll a případně hned načíst další scény, když úsek nezaplní okno
  useLayoutEffect(() => {
    const list = listRef.current
    if (!list) return
    const prepend = prependRef.current
    prependRef.current = null
    if (prepend) list.scrollTop = prepend.scrollTop + (list.scrollHeight - prepend.scrollHeight)
    const pending = pendingScrollRef.current
    const section = pending ? sectionRefs.current.get(pending) : undefined
    if (section) {
      list.scrollTop = section.offsetTop
      // Krátké scény pod ní nemusí stačit na doscrollování k hornímu okraji – zkusit znovu po načtení dalších
      if (list.scrollTop >= section.offsetTop - 1 || end >= sorted.length) pendingScrollRef.current = null
    } else if (pending) {
      pendingScrollRef.current = null
    }
    extendIfAtEdge()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [start, end])

  /** Výběr scény nahoře: vykreslí scénu s okolím a posune se na ni */
  const jumpToScene = (sceneId: string) => {
    const index = sorted.findIndex(s => s.id === sceneId)
    if (index < 0) return
    setTopSceneId(sceneId)
    pendingScrollRef.current = sceneId
    const next = rangeAround(index, sorted.length)
    if (next.start === start && next.end === end) {
      const section = sectionRefs.current.get(sceneId)
      if (section && listRef.current) listRef.current.scrollTop = section.offsetTop
      pendingScrollRef.current = null
    } else {
      setRange(next)
    }
  }

  /** Scéna u horního okraje seznamu = poslední, jejíž začátek už je nad ním (nebo na něm); u okraje úseku načíst další scény */
  const handleScroll = () => {
    const list = listRef.current
    if (!list) return
    // Během posunu na vybranou scénu se výběr nahoře nepřepisuje
    if (!pendingScrollRef.current) {
      let top: string | null = visible[0]?.id ?? null
      for (const scene of visible) {
        const section = sectionRefs.current.get(scene.id)
        if (section && section.offsetTop <= list.scrollTop + 8) top = scene.id
        else if (section) break
      }
      setTopSceneId(top)
    }
    extendIfAtEdge()
  }

  const withSummary = sorted.filter(s => s.summary.trim()).length
  const actionClass = 'px-2 py-0.5 rounded-md border border-[var(--accent)]/40 text-xs text-[var(--accent)] hover:border-[var(--accent)] hover:bg-black/40 transition-colors whitespace-nowrap'

  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-label="Shrnutí scén"
        className="bg-[#111] border-2 border-[var(--accent)]/60 rounded-xl p-6 w-[900px] max-w-full h-[90vh] max-h-full flex flex-col gap-3 text-left text-sm text-[var(--text)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3">
          <h2 className="text-xl font-bold text-[var(--accent)] whitespace-nowrap">Shrnutí scén</h2>
          <select
            value={topSceneId ?? ''}
            onChange={(e) => jumpToScene(e.target.value)}
            title="Scéna u horního okraje seznamu – výběrem se na scénu posuneš"
            className={`${inputClass} flex-1 min-w-0 py-1`}
          >
            {sorted.length === 0 && <option value="">— žádná scéna —</option>}
            {sorted.map(scene => (
              <option key={scene.id} value={scene.id}>
                {sceneLabel(scene)}{scene.summary.trim() ? '' : ' (bez shrnutí)'}{needsSummary(scene) ? ' ⚠️' : ''}
              </option>
            ))}
          </select>
          <span className="opacity-60 whitespace-nowrap">{withSummary} z {sorted.length} se shrnutím</span>
          <button
            type="button"
            onClick={onClose}
            title="Zavřít (Esc)"
            className="w-8 h-8 rounded-md border border-[var(--accent)]/40 text-[var(--accent)] hover:border-[var(--accent)] transition-colors flex-shrink-0"
          >
            ✕
          </button>
        </div>

        {/* `relative` – offsetTop sekcí se počítá vůči tomuto posuvnému seznamu; scroll při přidání scén nahoru dorovnává komponenta sama */}
        <div ref={listRef} onScroll={handleScroll} className="relative flex-1 min-h-0 overflow-y-auto pr-2 [overflow-anchor:none]">
          {sorted.length === 0 && <p className="opacity-60">Hra zatím nemá žádné scény.</p>}
          {visible.map((scene, index) => (
            <section
              key={scene.id}
              ref={(el) => { if (el) sectionRefs.current.set(scene.id, el); else sectionRefs.current.delete(scene.id) }}
              // Poslední scéna dostane výšku seznamu, aby šla doscrollovat až k hornímu okraji
              className={`pb-6 ${start + index === sorted.length - 1 ? 'min-h-full' : ''}`}
            >
              <header className="sticky top-0 z-10 flex items-center gap-2 py-2 bg-[#111] border-b border-[var(--accent)]/40">
                <h3 className={`flex-1 min-w-0 truncate text-base font-bold ${scene.id === currentSceneId ? 'text-[var(--accent)]' : 'text-[var(--text)]'}`} title={scene.title}>
                  {sceneLabel(scene)}
                </h3>
                {scene.id === currentSceneId && <span className="text-xs text-[var(--accent)] whitespace-nowrap">● aktuální</span>}
                {scene.mode === 'prose' && <span className="text-xs opacity-60 whitespace-nowrap">✍️ próza</span>}
                {scene.summaryStale && scene.summary.trim() && (
                  <span className="text-xs text-amber-300 whitespace-nowrap" title="Od posledního uložení shrnutí se změnil text nebo popis scény">⚠️ zastaralé</span>
                )}
                {onEditScene && (
                  <button type="button" onClick={() => onEditScene(scene.id)} title="Upravit scénu (shrnutí, popis, postavy…)" className={actionClass}>
                    ✏️ Upravit
                  </button>
                )}
                {onOpenScene && scene.id !== currentSceneId && (
                  <button type="button" onClick={() => { onOpenScene(scene.id); onClose() }} title="Přepnout hru na tuto scénu" className={actionClass}>
                    ➜ Otevřít
                  </button>
                )}
              </header>
              {scene.summary.trim() ? (
                <div className="markdown-body pt-3 leading-relaxed">
                  <ReactMarkdown remarkPlugins={[remarkGfm, remarkBreaks]}>{scene.summary}</ReactMarkdown>
                </div>
              ) : (
                <p className="pt-3 opacity-50 italic">
                  {needsSummary(scene) ? 'Scéna zatím nemá shrnutí – doplň ho v úpravě scény nebo tlačítkem „Doplnit shrnutí“.' : 'Scéna je prázdná – zatím není co shrnout.'}
                </p>
              )}
            </section>
          ))}
        </div>
      </div>
    </div>
  )
}
