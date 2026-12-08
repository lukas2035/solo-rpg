import type { ReactNode } from 'react'

/** Menší tlačítko s textem v horním řádku u psaní scény (slot `scene.inputToolbar`) */
export const inputBarButtonClass =
  'px-2.5 py-1 rounded-md text-xs font-bold whitespace-nowrap cursor-pointer transition-all bg-black/70 text-[var(--accent)] border border-[var(--accent)]/60 hover:border-[var(--accent)] disabled:cursor-wait disabled:opacity-60'

export interface InputBarToggleProps {
  /** Ikona před zaškrtávátkem (emoji) */
  icon: ReactNode
  /** Popisek pro tooltip */
  title: string
  checked: boolean
  onChange(checked: boolean): void
  disabled?: boolean
}

/** Přepínač (ikona + zaškrtávátko) vpravo v horním řádku u psaní scény (slot `scene.inputOptions`) */
export function InputBarToggle({ icon, title, checked, onChange, disabled = false }: InputBarToggleProps) {
  return (
    <label title={title} className={`flex items-center gap-1 text-[var(--accent)] ${disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'}`}>
      <span className="text-sm select-none">{icon}</span>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={e => onChange(e.target.checked)}
        className={`w-4 h-4 accent-[var(--accent)] ${disabled ? 'cursor-not-allowed' : 'cursor-pointer'}`}
      />
    </label>
  )
}
