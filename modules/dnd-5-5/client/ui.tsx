import type { Character } from '@solo-rpg/shared'
import { useAssetUrl } from '@solo-rpg/module-sdk/client'

export function Portrait({ character, size = 'w-10 h-10' }: { character: Character; size?: string }) {
  const url = useAssetUrl(character.image)
  return url ? (
    <img src={url} alt="" className={`${size} flex-shrink-0 rounded-full object-cover border border-[var(--accent)]/40`} draggable={false} />
  ) : (
    <span className={`${size} flex-shrink-0 rounded-full border border-[var(--accent)]/40 bg-black/60 flex items-center justify-center text-sm text-[var(--accent)]`}>
      {character.nickname.slice(0, 1).toUpperCase()}
    </span>
  )
}

/** Značka zdroje nestvůry (`MM`); bez značky plný název. Plný název je vždy v tooltipu */
export function SourceTag({ source, tag }: { source: string | null; tag: string | null }) {
  if (!source) return null
  return (
    <span title={source} className="inline-block max-w-[10rem] truncate align-middle px-1 rounded border border-[var(--accent)]/40 text-[10px] leading-4 font-semibold text-[var(--accent)]">
      {tag ?? source}
    </span>
  )
}

/** Pruh postupu 0–1 */
export function ProgressBar({ value, highlight = false }: { value: number; highlight?: boolean }) {
  const percent = Math.round(Math.min(1, Math.max(0, value)) * 100)
  return (
    <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
      <div className={`h-full rounded-full ${highlight ? 'bg-amber-400' : 'bg-[var(--accent)]'}`} style={{ width: `${percent}%` }} />
    </div>
  )
}
