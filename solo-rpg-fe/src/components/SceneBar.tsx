import type { GraphEntity, SceneMeta } from '@solo-rpg/shared'
import GeneratorLauncher from '../moduleHost/GeneratorLauncher'
import SceneMemoryButton from '../moduleHost/SceneMemoryButton'
import { forgottenOpenScenes, isOpenScene, lastStoryScene, sceneBadges } from '../utils/scenes'

interface SceneBarProps {
  scenes: SceneMeta[]
  currentSceneId: string | null
  onSelect: (sceneId: string) => void
  onCreate: () => void
  /** Otevře úpravu aktuální scény (název, popis, obrázek, smazání) */
  onEdit: (sceneId: string) => void
  /** Otevře přehled shrnutí všech scén */
  onShowSummaries?: () => void
  /** Ukončí aktuální scénu (dialog se shrnutím od AI) */
  onEnd?: (sceneId: string) => void
  /** Hromadně ukončí starší neukončené scény (AI shrnutí se rovnou uloží) */
  onFillSummaries?: () => void
  /** Průběh hromadného doplňování (null = neběží) */
  summaryProgress?: { done: number; total: number; title: string } | null
  /** Otevře dialog pro přípravu promptu obrázku (Midjourney) k aktuální scéně */
  onImagePrompt?: () => void
  /** Dějové linky kampaně (kvůli lince aktuální scény) */
  storylines?: GraphEntity[]
  /** „Entita do scény“ – založit / připojit entitu k lince scény */
  onAddEntity?: () => void
  /** Předvolba kampaně `trackSceneEnd`: vypnutá = bez značek ⏳/⚠️ a bez hromadného ukončení (🏁 skryje vynecháním `onEnd`) */
  trackSceneEnd?: boolean
}

/** Tenký pás pro přepínání scén (každá scéna = samostatný .md soubor ve vaultu) */
export default function SceneBar({ scenes, currentSceneId, onSelect, onCreate, onEdit, onEnd, onShowSummaries, onFillSummaries, summaryProgress = null, onImagePrompt, storylines = [], onAddEntity, trackSceneEnd = true }: SceneBarProps) {
  const current = scenes.find(s => s.id === currentSceneId) ?? null
  const sceneStoryline = current?.storylineId ? storylines.find(s => s.id === current.storylineId) ?? null : null
  const playingId = lastStoryScene(scenes)?.id ?? null
  const missingSummaries = trackSceneEnd ? forgottenOpenScenes(scenes).length : 0
  // Předchozí / následující v pořadí rozbalovacího seznamu
  const index = current ? scenes.indexOf(current) : -1
  const previous = index > 0 ? scenes[index - 1] : null
  const next = index >= 0 && index < scenes.length - 1 ? scenes[index + 1] : null
  const stepButton = 'shrink-0 w-7 h-7 rounded-md border border-[var(--accent)]/60 bg-black/50 flex items-center justify-center text-[var(--accent)] hover:bg-black/80 hover:border-[var(--accent)] transition-all disabled:opacity-30 disabled:hover:bg-black/50 disabled:hover:border-[var(--accent)]/60 disabled:cursor-default'

  return (
    <div className="relative z-10 flex items-center gap-2 px-4 py-1.5 bg-black/60 border-b border-[var(--accent)]/40 text-sm">
      <span className="shrink-0 text-[var(--accent)] font-semibold">Scéna:</span>
      <select
        value={currentSceneId ?? ''}
        onChange={(e) => onSelect(e.target.value)}
        className="bg-black/60 border border-[var(--accent)]/60 rounded-md px-2 py-1 text-[var(--text)] focus:outline-none focus:border-[var(--accent)] shrink-0 min-w-48 max-w-xs"
      >
        {scenes.length === 0 && <option value="">— žádná scéna —</option>}
        {scenes.map(scene => (
          <option key={scene.id} value={scene.id}>
            {String(scene.order).padStart(2, '0')} · {scene.title}{sceneBadges(scene, playingId, trackSceneEnd)}
          </option>
        ))}
      </select>
      <button
        type="button"
        onClick={() => previous && onSelect(previous.id)}
        disabled={!previous}
        title={previous ? `Předchozí scéna: ${previous.title}` : 'Žádná předchozí scéna'}
        aria-label="Předchozí scéna"
        className={stepButton}
      >
        ◀
      </button>
      <button
        type="button"
        onClick={() => next && onSelect(next.id)}
        disabled={!next}
        title={next ? `Následující scéna: ${next.title}` : 'Žádná následující scéna'}
        aria-label="Následující scéna"
        className={stepButton}
      >
        ▶
      </button>
      <button
        type="button"
        onClick={onCreate}
        title="Nová scéna"
        className="shrink-0 w-7 h-7 rounded-md border border-[var(--accent)]/60 bg-black/50 flex items-center justify-center text-[var(--accent)] hover:bg-black/80 hover:border-[var(--accent)] transition-all"
      >
        +
      </button>
      {current && (
        <button
          type="button"
          onClick={() => onEdit(current.id)}
          title="Upravit aktuální scénu (název, popis, obrázek)"
          className="shrink-0 w-7 h-7 rounded-md border border-[var(--accent)]/60 bg-black/50 flex items-center justify-center text-xs text-[var(--accent)] hover:bg-black/80 hover:border-[var(--accent)] transition-all"
        >
          ✏️
        </button>
      )}
      {current && onEnd && isOpenScene(current) && (
        <button
          type="button"
          onClick={() => onEnd(current.id)}
          title="Ukončit scénu – AI napíše shrnutí, po uložení se podle něj aktualizuje graf"
          className="shrink-0 w-7 h-7 rounded-md border border-[var(--accent)]/60 bg-black/50 flex items-center justify-center text-xs text-[var(--accent)] hover:bg-black/80 hover:border-[var(--accent)] transition-all"
        >
          🏁
        </button>
      )}
      {current && onAddEntity && (
        <button
          type="button"
          onClick={onAddEntity}
          title={sceneStoryline ? `Založit nebo připojit postavu, místo či jinou entitu k lince „${sceneStoryline.name}“` : 'Založit postavu, místo či jinou entitu (scéna nepatří do žádné linky)'}
          className="shrink-0 w-7 h-7 rounded-md border border-[var(--accent)]/60 bg-black/50 flex items-center justify-center text-xs text-[var(--accent)] hover:bg-black/80 hover:border-[var(--accent)] transition-all"
        >
          🧩
        </button>
      )}
      {current && <GeneratorLauncher scene={current} />}
      {current && <SceneMemoryButton scene={current} />}
      {onShowSummaries && scenes.length > 0 && (
        <button
          type="button"
          onClick={onShowSummaries}
          title="Přehled shrnutí všech scén"
          className="shrink-0 w-7 h-7 rounded-md border border-[var(--accent)]/60 bg-black/50 flex items-center justify-center text-xs text-[var(--accent)] hover:bg-black/80 hover:border-[var(--accent)] transition-all"
        >
          📚
        </button>
      )}
      {onImagePrompt && current && (
        <button
          type="button"
          onClick={onImagePrompt}
          title="Připravit prompt pro obrázek (Midjourney) z popisu a shrnutí scén"
          className="shrink-0 w-7 h-7 rounded-md border border-[var(--accent)]/60 bg-black/50 flex items-center justify-center text-xs text-[var(--accent)] hover:bg-black/80 hover:border-[var(--accent)] transition-all"
        >
          🎨
        </button>
      )}
      {onFillSummaries && (summaryProgress || missingSummaries > 0) && (
        <button
          type="button"
          onClick={onFillSummaries}
          disabled={!!summaryProgress}
          title={summaryProgress
            ? `Ukončuje se scéna „${summaryProgress.title}“`
            : `Ukončit ${missingSummaries} starší neukončené scény (⚠️) – AI jim napíše shrnutí a rovnou ho uloží`}
          className={`shrink-0 whitespace-nowrap h-7 px-2 rounded-md border border-cyan-500/60 bg-black/50 flex items-center gap-1 text-xs text-cyan-200 hover:bg-black/80 hover:border-cyan-400 transition-all disabled:cursor-wait ${summaryProgress ? 'animate-pulse' : ''}`}
        >
          🏁 {summaryProgress ? `Ukončuji ${summaryProgress.done + 1}/${summaryProgress.total}…` : `Ukončit starší scény (${missingSummaries})`}
        </button>
      )}
      {current?.description && (
        <span className="text-xs text-[var(--text)] opacity-70 truncate min-w-0 flex-1 max-w-md" title={current.description}>
          {current.description.split('\n')[0]}
        </span>
      )}
    </div>
  )
}
