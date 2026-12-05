import type { ReactNode } from 'react'

export interface ToolbarButtonProps {
  /** Ikona tlačítka (emoji nebo malý prvek) */
  icon: ReactNode
  /** Popisek pro tooltip a čtečky */
  title: string
  onClick: () => void
  /** Zvýrazněný stav (např. otevřené okno) */
  active?: boolean
  /** Číslo v rohu tlačítka; 0 / undefined = nezobrazit */
  badge?: number
  /** Tečka v rohu (něco čeká na pozornost) */
  dot?: boolean
  disabled?: boolean
}

/** Tlačítko ve stylu nástrojové lišty kampaně (slot `campaign.toolbar`) */
export function ToolbarButton({ icon, title, onClick, active = false, badge, dot = false, disabled = false }: ToolbarButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={title}
      aria-pressed={active}
      disabled={disabled}
      className={`relative w-8 h-8 rounded-md border bg-black/50 flex items-center justify-center cursor-pointer text-sm text-[var(--accent)] hover:bg-black/80 hover:border-[var(--accent)] transition-all disabled:opacity-40 disabled:cursor-not-allowed ${active ? 'border-[var(--accent)] bg-[var(--accent)]/20' : 'border-[var(--accent)]/60'}`}
    >
      {icon}
      {badge ? (
        <span className="absolute top-0 right-0 min-w-[1rem] h-4 px-1 rounded-full bg-[var(--accent)] text-white text-[10px] font-bold flex items-center justify-center leading-none pointer-events-none">
          {badge}
        </span>
      ) : dot ? (
        <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-[var(--accent)] pointer-events-none" />
      ) : null}
    </button>
  )
}
