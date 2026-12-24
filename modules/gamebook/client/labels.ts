import type { SceneMeta } from '@solo-rpg/shared'
import type { Decision, Difficulty } from '../shared/index.js'

export const errorMessage = (error: unknown, fallback: string) => (error instanceof Error && error.message ? error.message : fallback)

/** Barva šance podle obtížnosti */
export const DIFFICULTY_COLOR: Record<Difficulty, string> = {
  none: 'text-[var(--text)]',
  easy: 'text-emerald-300',
  medium: 'text-yellow-200',
  hard: 'text-orange-300',
  extreme: 'text-red-400',
}

/** „🎲 62 při šanci 45 % – neúspěch“; volba bez rizika = null */
export const rollText = (decision: Decision): string | null =>
  decision.roll === null ? null : `🎲 ${decision.roll} při šanci ${decision.chance} % – ${decision.success ? 'úspěch' : 'neúspěch'}`

export const choiceLetter = (index: number) => String.fromCharCode(65 + index)

/** Upozornění, když AI na předchozí scénu nenaváže (chybí jí aktuální shrnutí); null = v pořádku */
export function previousSceneWarning(scenes: readonly SceneMeta[], scene: SceneMeta): string | null {
  const previous = scenes
    .filter(s => s.id !== scene.id && !s.offStory && s.order < scene.order && (s.entryCount > 0 || s.summary.trim()))
    .sort((a, b) => b.order - a.order)[0]
  if (!previous) return null
  if (!previous.summary.trim()) return `Předchozí scéna „${previous.title}“ nemá shrnutí, takže na ni AI nenaváže. Doplníš ho v 🏁 Ukončit scénu nebo v úpravě scény.`
  if (previous.summaryStale) return `Předchozí scéna „${previous.title}“ se od svého shrnutí změnila – AI dostane starší verzi.`
  return null
}

export const boxClass = 'flex flex-col gap-3 p-3 rounded-lg border border-[var(--accent)]/40 bg-black/75 text-sm text-left text-[var(--text)]'

export const buttonClass =
  'px-3 py-1.5 rounded-lg border border-[var(--accent)]/40 hover:border-[var(--accent)] transition-colors disabled:opacity-40 disabled:hover:border-[var(--accent)]/40 cursor-pointer disabled:cursor-default'

export const primaryButtonClass =
  'px-4 py-1.5 rounded-lg bg-[var(--accent)] text-white font-semibold hover:opacity-80 transition-opacity disabled:opacity-40 cursor-pointer disabled:cursor-default'
