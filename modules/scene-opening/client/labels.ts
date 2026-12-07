import type { OpeningLength } from '../shared/index.js'

export const LENGTH_OPTIONS: readonly OpeningLength[] = ['short', 'medium', 'long']

export const LENGTH_LABEL: Record<OpeningLength, string> = { short: 'Krátký', medium: 'Střední', long: 'Delší' }

export const LENGTH_HINT: Record<OpeningLength, string> = {
  short: 'Jeden odstavec',
  medium: '2–3 odstavce',
  long: '4–5 odstavců',
}

export const buttonClass =
  'px-3 py-1.5 rounded-lg border border-[var(--accent)]/40 hover:border-[var(--accent)] transition-colors disabled:opacity-40 disabled:hover:border-[var(--accent)]/40 cursor-pointer disabled:cursor-default'

export const primaryButtonClass =
  'px-4 py-1.5 rounded-lg bg-[var(--accent)] text-white font-semibold hover:opacity-80 transition-opacity disabled:opacity-40 cursor-pointer disabled:cursor-default'
