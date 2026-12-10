import type { GraphEntityKind } from '@solo-rpg/shared'
import { useEscapeKey } from '@solo-rpg/module-sdk/ui'
import { GRAPH_KIND_META, GRAPH_TABS } from '../../utils/graph'

/** Záložky prohlížeče grafu = druhy entit */
export type GraphDialogTab = GraphEntityKind

interface GraphDialogProps {
  tab: GraphDialogTab
  onTabChange: (tab: GraphDialogTab) => void
  /** Odznaky na záložkách (počty entit) */
  counts: Record<GraphDialogTab, number>
  onClose: () => void
  /** Escape zavře dialog; vypnuto, když je nad ním okno, které Escape řeší po svém (detail entity apod.) */
  escapeActive: boolean
  children: React.ReactNode
}

const TABS: { id: GraphDialogTab; icon: string; label: string }[] = GRAPH_TABS.map(id => ({ id, icon: GRAPH_KIND_META[id].icon, label: GRAPH_KIND_META[id].plural }))

/**
 * Prohlížeč grafu kampaně v dialogu – záložky podle druhu entit (zalamují se do více řádků). Leží pod okny, která
 * z něj jdou otevřít (detail entity, mapa, historie – z-40/50).
 */
export default function GraphDialog({ tab, onTabChange, counts, onClose, escapeActive, children }: GraphDialogProps) {
  useEscapeKey(onClose, escapeActive)
  return (
    <div className="fixed inset-0 z-30 bg-black/80 flex items-center justify-center p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-label="Graf kampaně"
        onClick={e => e.stopPropagation()}
        className="w-[640px] max-w-full h-[85vh] flex flex-col bg-[#0c0c0c] border-2 border-[var(--accent)]/60 rounded-xl overflow-hidden text-[var(--text)]"
      >
        <header className="relative flex flex-wrap items-end gap-1 px-2 pt-2 pr-12 border-b border-[var(--accent)]/30">
          {TABS.map(t => {
            const selected = t.id === tab
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => onTabChange(t.id)}
                className={`flex items-center gap-1.5 px-2.5 py-2 rounded-t-lg border border-b-0 text-sm font-semibold whitespace-nowrap transition-colors ${
                  selected
                    ? 'border-[var(--accent)]/60 bg-[var(--accent)]/15 text-[var(--accent)]'
                    : 'border-transparent opacity-60 hover:opacity-100 hover:border-[var(--accent)]/30'
                }`}
              >
                <span>{t.icon}</span>
                {t.label}
                {counts[t.id] > 0 && (
                  <span className={`min-w-[1.1rem] h-[1.1rem] px-1 rounded-full text-[10px] font-bold flex items-center justify-center leading-none ${selected ? 'bg-[var(--accent)] text-white' : 'bg-white/15'}`}>
                    {counts[t.id]}
                  </span>
                )}
              </button>
            )
          })}
          <button type="button" onClick={onClose} title="Zavřít (Esc)" className="absolute top-2 right-2 w-8 h-8 rounded-lg border border-[var(--accent)]/40 hover:border-[var(--accent)] transition-colors">✕</button>
        </header>
        {children}
      </div>
    </div>
  )
}
