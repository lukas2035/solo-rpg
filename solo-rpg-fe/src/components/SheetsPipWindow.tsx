import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import type { SheetTab } from './sheetsPip'

interface SheetsPipWindowProps {
  pip: Window
  sheets: SheetTab[]
}

/**
 * Obsah okna: lišta s taby postav a pod ní sheety v iframech. Všechny iframy zůstávají načtené
 * (jen skryté), takže přepnutí tabu je okamžité a sheet si drží svůj stav.
 */
export default function SheetsPipWindow({ pip, sheets }: SheetsPipWindowProps) {
  const [active, setActive] = useState(sheets[0]?.link ?? null)
  const current = sheets.some(s => s.link === active) ? active : sheets[0]?.link ?? null

  // Čísla 1–9 přepínají taby, když je fokus v liště (v iframu klávesy chytá sheet)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const index = Number(e.key) - 1
      if (Number.isInteger(index) && index >= 0 && index < sheets.length) setActive(sheets[index].link)
    }
    pip.addEventListener('keydown', onKey)
    return () => pip.removeEventListener('keydown', onKey)
  }, [pip, sheets])

  return createPortal(
    <div className="fixed inset-0 flex flex-col bg-[var(--bg)]">
      <div className="flex flex-shrink-0 gap-1 px-1 pt-1 border-b-2 border-[var(--accent)] bg-black/80 overflow-x-auto">
        {sheets.map((sheet, index) => (
          <button
            key={sheet.link}
            type="button"
            onClick={() => setActive(sheet.link)}
            title={`${sheet.name} (klávesa ${index + 1})`}
            className={`px-3 py-1 rounded-t-md text-sm font-semibold whitespace-nowrap transition-colors ${
              sheet.link === current
                ? 'bg-[var(--accent)] text-white'
                : 'bg-black/50 text-[var(--accent)] hover:bg-[var(--accent)]/30'
            }`}
          >
            {sheet.name}
          </button>
        ))}
      </div>
      <div className="relative flex-1">
        {sheets.map(sheet => (
          <iframe
            key={sheet.link}
            src={sheet.link}
            title={sheet.name}
            // `invisible` místo `hidden`: skrytý sheet si nechává rozměry okna, takže se rozvrhne správně
            className={`absolute inset-0 w-full h-full border-0 ${sheet.link === current ? '' : 'invisible'}`}
          />
        ))}
      </div>
    </div>,
    pip.document.body,
  )
}
