import { DEFAULT_SETTINGS, TurnSettingsSchema, type TurnLength, type TurnSettings } from '../shared/index.js'

/** Uložené nastavení modulu; neplatné → výchozí */
export const parseSettings = (value: unknown): TurnSettings => {
  const parsed = TurnSettingsSchema.safeParse(value)
  return parsed.success ? parsed.data : DEFAULT_SETTINGS
}

export const LENGTH_OPTIONS: readonly TurnLength[] = ['short', 'medium', 'long']

export const LENGTH_LABEL: Record<TurnLength, string> = { short: 'Krátká', medium: 'Střední', long: 'Delší' }

export const LENGTH_HINT: Record<TurnLength, string> = {
  short: '1–3 řádky',
  medium: 'Zhruba 3–8 řádků',
  long: 'Zhruba 8–15 řádků',
}

export const buttonClass =
  'px-3 py-1.5 rounded-lg border border-[var(--accent)]/40 hover:border-[var(--accent)] transition-colors disabled:opacity-40 disabled:hover:border-[var(--accent)]/40 cursor-pointer disabled:cursor-default'

export const primaryButtonClass =
  'px-4 py-1.5 rounded-lg bg-[var(--accent)] text-white font-semibold hover:opacity-80 transition-opacity disabled:opacity-40 cursor-pointer disabled:cursor-default'

/** Tlačítka u vstupu scény – vzhledem jako tlačítka vypravěče jádra, barvou modulu */
export const toolbarButtonClass =
  'px-3 py-2 rounded-lg text-sm font-bold whitespace-nowrap cursor-pointer transition-all bg-black/70 text-[var(--accent)] border-2 border-[var(--accent)]/60 hover:border-[var(--accent)] disabled:cursor-wait disabled:opacity-60'
