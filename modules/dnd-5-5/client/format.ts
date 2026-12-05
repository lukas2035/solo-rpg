/** 2 700 → „2 700“ (české oddělení tisíců) */
export const formatXp = (value: number) => value.toLocaleString('cs-CZ')

export const buttonClass =
  'px-2 py-1 rounded-md border border-[var(--accent)]/50 text-xs text-[var(--text)] hover:border-[var(--accent)] hover:bg-[var(--accent)]/15 transition-colors disabled:opacity-40 disabled:cursor-not-allowed'
export const primaryButtonClass =
  'px-3 py-1.5 rounded-md bg-[var(--accent)] text-white text-sm font-semibold hover:opacity-80 transition-opacity disabled:opacity-40 disabled:cursor-not-allowed'
export const linkButtonClass = 'text-xs text-[var(--accent)] hover:underline disabled:opacity-40 disabled:no-underline'

/** Text z <input> → nezáporné celé číslo (prázdné = 0, cokoli jiného než číslice se zahodí) */
export const parseCount = (text: string, max = 10_000_000): number => {
  const digits = text.replace(/\D/g, '')
  return digits === '' ? 0 : Math.min(Number(digits), max)
}
