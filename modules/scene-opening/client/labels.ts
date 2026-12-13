import type { OpeningLength, SecretMode } from '../shared/index.js'

export const SECRET_OPTIONS: readonly SecretMode[] = ['off', 'auto', 'always']

export const SECRET_LABEL: Record<SecretMode, string> = { off: 'Ne', auto: 'Nech na AI', always: 'Vždy' }

export const SECRET_HINT: Record<SecretMode, string> = {
  off: 'Tajné pozadí se nevytvoří',
  auto: 'AI ho vytvoří, jen když se scéně hodí (skryté motivy, hrozba, záhada); u klidné scény ho vynechá',
  always: 'AI tajné pozadí vytvoří vždy',
}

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
