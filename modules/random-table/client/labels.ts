import type { TableSize } from '../shared/index.js'

/** `ChipGroup` pracuje s řetězci – velikost tabulky jako řetězec */
export type SizeKey = `${TableSize}`

export const SIZE_OPTIONS: readonly SizeKey[] = ['6', '10', '20']

export const SIZE_LABEL: Record<SizeKey, string> = { '6': '6 (k6)', '10': '10 (k10)', '20': '20 (k20)' }

export const buttonClass =
  'px-3 py-1.5 rounded-lg border border-[var(--accent)]/40 hover:border-[var(--accent)] transition-colors disabled:opacity-40 disabled:hover:border-[var(--accent)]/40 cursor-pointer disabled:cursor-default'

export const primaryButtonClass =
  'px-4 py-1.5 rounded-lg bg-[var(--accent)] text-white font-semibold hover:opacity-80 transition-opacity disabled:opacity-40 cursor-pointer disabled:cursor-default'
