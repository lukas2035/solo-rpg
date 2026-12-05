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

/** Pruh postupu 0–1 */
export function ProgressBar({ value, highlight = false }: { value: number; highlight?: boolean }) {
  const percent = Math.round(Math.min(1, Math.max(0, value)) * 100)
  return (
    <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
      <div className={`h-full rounded-full ${highlight ? 'bg-amber-400' : 'bg-[var(--accent)]'}`} style={{ width: `${percent}%` }} />
    </div>
  )
}
