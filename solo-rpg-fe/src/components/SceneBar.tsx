import type { GraphEntity, SceneMeta } from '@solo-rpg/shared'
import GeneratorLauncher from '../moduleHost/GeneratorLauncher'
import SceneMemoryButton from '../moduleHost/SceneMemoryButton'
import { needsSummary, sceneBadges } from '../utils/scenes'

interface SceneBarProps {
  scenes: SceneMeta[]
  currentSceneId: string | null
  onSelect: (sceneId: string) => void
  onCreate: () => void
  /** Otevře úpravu aktuální scény (název, popis, obrázek, smazání) */
  onEdit: (sceneId: string) => void
  /** Otevře přehled shrnutí všech scén */
  onShowSummaries?: () => void
  /** Hromadně doplní AI shrnutí všem scénám, které ho nemají */
  onFillSummaries?: () => void
  /** Průběh hromadného doplňování (null = neběží) */
  summaryProgress?: { done: number; total: number; title: string } | null
  /** Otevře dialog pro přípravu promptu obrázku (Midjourney) k aktuální scéně */
  onImagePrompt?: () => void
  /** Dějové linky kampaně (přepínač aktuální linky nabízí neuzavřené) */
  storylines?: GraphEntity[]
  currentStorylineId?: string | null
  onCurrentStorylineChange?: (id: string | null) => void
  /** „Entita do scény“ – založit / připojit entitu k lince scény */
  onAddEntity?: () => void
}

/** Tenký pás pro přepínání scén (každá scéna = samostatný .md soubor ve vaultu) */
export default function SceneBar({ scenes, currentSceneId, onSelect, onCreate, onEdit, onShowSummaries, onFillSummaries, summaryProgress = null, onImagePrompt, storylines = [], currentStorylineId = null, onCurrentStorylineChange, onAddEntity }: SceneBarProps) {
  const current = scenes.find(s => s.id === currentSceneId) ?? null
  const openStorylines = storylines.filter(s => s.status !== 'closed' || s.id === currentStorylineId).sort((a, b) => a.name.localeCompare(b.name, 'cs'))
  const sceneStoryline = current?.storylineId ? storylines.find(s => s.id === current.storylineId) ?? null : null
  const missingSummaries = scenes.filter(needsSummary).length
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
            {String(scene.order).padStart(2, '0')} · {scene.title}{sceneBadges(scene)}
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
            ? `Shrnuje se scéna „${summaryProgress.title}“`
            : `Nechat AI doplnit shrnutí ${missingSummaries} scénám, které ho nemají nebo ho mají zastaralé (⚠️)`}
          className={`shrink-0 whitespace-nowrap h-7 px-2 rounded-md border border-cyan-500/60 bg-black/50 flex items-center gap-1 text-xs text-cyan-200 hover:bg-black/80 hover:border-cyan-400 transition-all disabled:cursor-wait ${summaryProgress ? 'animate-pulse' : ''}`}
        >
          🤖 {summaryProgress ? `Shrnutí ${summaryProgress.done + 1}/${summaryProgress.total}…` : `Doplnit shrnutí (${missingSummaries})`}
        </button>
      )}
      {onCurrentStorylineChange && (
        <label className="shrink-0 flex items-center gap-1.5" title="Aktuální dějová linka kampaně – nové scény do ní patří automaticky">
          <span className="text-[var(--accent)] font-semibold">🧵</span>
          <select
            value={currentStorylineId ?? ''}
            onChange={(e) => onCurrentStorylineChange(e.target.value || null)}
            className="bg-black/60 border border-[var(--accent)]/60 rounded-md px-2 py-1 text-[var(--text)] focus:outline-none focus:border-[var(--accent)] max-w-[14rem]"
          >
            <option value="">— žádná linka —</option>
            {openStorylines.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
      )}
      {current?.description && (
        <span className="text-xs text-[var(--text)] opacity-70 truncate min-w-0 flex-1 max-w-md" title={current.description}>
          {current.description.split('\n')[0]}
        </span>
      )}
    </div>
  )
}
