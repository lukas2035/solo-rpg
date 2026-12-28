import { inputClass } from '@solo-rpg/module-sdk/ui'

export const buttonClass =
  'px-2 py-1 rounded-md border border-[var(--accent)]/50 text-xs text-[var(--text)] hover:border-[var(--accent)] hover:bg-[var(--accent)]/15 transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer'
export const primaryButtonClass =
  'px-3 py-1.5 rounded-md bg-[var(--accent)] text-white text-sm font-semibold hover:opacity-80 transition-opacity disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer'
export const dangerButtonClass =
  'px-2 py-1 rounded-md border border-red-500/50 text-xs text-red-300 hover:bg-red-500/20 transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer'
export const smallInputClass = `${inputClass} !px-2 !py-1`

export const message = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback)

/** Číslo a tvar slova: 1 tabulka, 2 tabulky, 5 tabulek */
export const plural = (n: number, one: string, few: string, many: string) => `${n} ${n === 1 ? one : n >= 2 && n <= 4 ? few : many}`
