import { FloatingWindow, type FloatingBox } from '@solo-rpg/module-sdk/ui'
import { useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import type { PanelElements, PanelRef } from './context'
import { MAIN_WINDOW, detachedDefaultBox, mainWindowDefaultBox, type PanelLayout } from './panelLayout'
import { pipSupported } from './pipWindow'

/** Panel v okně navrchu (Document PiP) */
export interface PinnedPanel {
  key: string
  /** Kampaň, ve které se panel připnul */
  game: string
  win: Window
}

interface PanelWindowsProps {
  panels: PanelRef[]
  elements: PanelElements
  layout: PanelLayout
  /** Okno navrchu (`MAIN_WINDOW` nebo klíč odtrženého panelu) */
  focused: string | null
  update(change: (layout: PanelLayout) => PanelLayout): void
  focus(key: string): void
  pinned: PinnedPanel | null
  /** Připne panel do okna navrchu; `from` = prvek, odkud se kliklo (barvy kampaně) */
  onPin(key: string, from: Element): void
}

/**
 * Okno modulů vlevo od scény se záložkami panelů a odtržené panely ve vlastních oknech (docs/ARCHITECTURE_MODULES.md §8.4).
 * Obsah panelů žije ve stálých DOM prvcích (`PanelElements`), okna si je jen přesouvají.
 */
export default function PanelWindows({ panels, elements, layout, focused, update, focus, pinned, onPin }: PanelWindowsProps) {
  const pinnedRef = pinned ? panels.find(p => p.key === pinned.key) ?? null : null
  const attached = panels.filter(p => !layout.detached.includes(p.key) && p !== pinnedRef)
  const detached = panels.filter(p => layout.detached.includes(p.key) && p !== pinnedRef)
  const canPin = pipSupported()
  const active = attached.find(p => p.key === layout.active) ?? attached[0] ?? null
  const saveBox = (key: string) => (box: FloatingBox) => update(l => ({ ...l, boxes: { ...l.boxes, [key]: box } }))
  const detach = (key: string) => {
    update(l => ({ ...l, detached: [...l.detached.filter(k => k !== key), key] }))
    focus(key)
  }
  const reattach = (key: string) => update(l => ({ ...l, detached: l.detached.filter(k => k !== key), active: key }))

  return (
    <>
      {layout.open && (
        <FloatingWindow
          title="🗂️ Panely modulů"
          defaultBox={layout.boxes[MAIN_WINDOW] ?? mainWindowDefaultBox()}
          onBoxChange={saveBox(MAIN_WINDOW)}
          active={focused === MAIN_WINDOW}
          onFocus={() => focus(MAIN_WINDOW)}
          onClose={() => update(l => ({ ...l, open: false }))}
        >
          <div role="tablist" className="flex-shrink-0 flex flex-wrap gap-1 px-2 py-1.5 border-b border-[var(--accent)]/30">
            {attached.map(p => (
              <div
                key={p.key}
                className={`flex items-center rounded-md border text-xs ${
                  p === active ? 'border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--accent)]' : 'border-[var(--accent)]/30 text-[var(--text)] opacity-70 hover:opacity-100'
                }`}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={p === active}
                  onClick={() => update(l => ({ ...l, active: p.key }))}
                  className="px-2 py-1 cursor-pointer"
                >
                  {p.panel.icon} {p.panel.title}
                </button>
                <button
                  type="button"
                  onClick={() => detach(p.key)}
                  title="Odtrhnout do vlastního okna"
                  className="px-1.5 py-1 opacity-60 hover:opacity-100 cursor-pointer"
                >
                  ⇱
                </button>
                {canPin && <PinButton onPin={e => onPin(p.key, e.currentTarget)} />}
              </div>
            ))}
            {pinnedRef && pinned && (
              <button
                type="button"
                onClick={() => pinned.win.close()}
                title="Panel je v okně navrchu – klikni pro návrat sem"
                className="flex items-center rounded-md border border-dashed border-[var(--accent)]/50 text-xs px-2 py-1 opacity-70 hover:opacity-100 cursor-pointer"
              >
                📌 {pinnedRef.panel.icon} {pinnedRef.panel.title}
              </button>
            )}
          </div>
          <div className="flex-1 min-h-0 relative text-sm text-[var(--text)]">
            {attached.length === 0 && <p className="p-3 opacity-70">Všechny panely jsou odtržené do vlastních oken.</p>}
            {attached.map(p => (
              <PanelMount key={p.key} element={elements.get(p.key)} visible={p === active} />
            ))}
          </div>
        </FloatingWindow>
      )}

      {detached.map((p, index) => (
        <FloatingWindow
          key={p.key}
          title={`${p.panel.icon} ${p.panel.title}`}
          defaultBox={layout.boxes[p.key] ?? p.panel.detachedBox ?? detachedDefaultBox(index)}
          onBoxChange={saveBox(p.key)}
          active={focused === p.key}
          onFocus={() => focus(p.key)}
          onClose={() => reattach(p.key)}
          titleExtra={canPin ? <PinButton onPin={e => onPin(p.key, e.currentTarget)} /> : undefined}
        >
          <div className="flex-1 min-h-0 relative text-sm text-[var(--text)]">
            <PanelMount element={elements.get(p.key)} visible />
          </div>
        </FloatingWindow>
      ))}

      {pinnedRef && pinned && <PinnedWindow win={pinned.win} element={elements.get(pinnedRef.key)} />}
    </>
  )
}

function PinButton({ onPin }: { onPin(e: React.MouseEvent<HTMLButtonElement>): void }) {
  return (
    <button
      type="button"
      onClick={onPin}
      title="Připnout do okna navrchu – zůstane vidět i nad jinými aplikacemi a taby (jen Chrome a Edge; připnutý může být jen jeden panel)"
      className="px-1.5 py-1 opacity-60 hover:opacity-100 cursor-pointer text-xs"
    >
      📌
    </button>
  )
}

/** Obsah okna navrchu: panel se do něj přesune stejně jako do odtrženého okna */
function PinnedWindow({ win, element }: { win: Window; element: HTMLDivElement }) {
  return createPortal(
    <div className="fixed inset-0 flex flex-col bg-black text-sm text-[var(--text)]">
      <div className="flex-1 min-h-0 relative">
        <PanelMount element={element} visible />
      </div>
    </div>,
    win.document.body,
  )
}

/** Půjčí si stálý DOM prvek panelu (přesune ho do sebe) a při odpojení ho zase vydá */
function PanelMount({ element, visible }: { element: HTMLDivElement; visible: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const host = ref.current
    if (!host) return
    host.appendChild(element)
    return () => {
      if (element.parentNode === host) host.removeChild(element)
    }
  }, [element])
  return <div ref={ref} className={visible ? 'absolute inset-0' : 'hidden'} />
}
