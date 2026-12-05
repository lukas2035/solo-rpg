import { useEffect, useRef } from 'react'

/**
 * Esc zavírá vždy jen dialog, který je navrchu. Dialogy se při otevření zapisují do zásobníku (později otevřený je
 * výš); jediný posluchač na `window` v capture fázi zavolá jen ten nejvyšší a událost zastaví, takže se nedostane
 * k dialogům pod ním ani k jejich vlastním posluchačům klávesy Esc.
 */
const stack: { current: () => void }[] = []

window.addEventListener(
  'keydown',
  (e) => {
    if (e.key !== 'Escape' || stack.length === 0) return
    e.stopImmediatePropagation()
    e.preventDefault()
    stack[stack.length - 1].current()
  },
  true,
)

/**
 * Esc pro dialog: zavolá `handler` (typicky totéž, co klik mimo dialog), pokud je tento dialog navrchu.
 * `active = false` dialog ze zásobníku vyřadí – Esc pak patří tomu, co je pod ním.
 */
export function useEscapeKey(handler: () => void, active = true): void {
  const handlerRef = useRef(handler)
  useEffect(() => { handlerRef.current = handler })

  useEffect(() => {
    if (!active) return
    stack.push(handlerRef)
    return () => {
      const index = stack.lastIndexOf(handlerRef)
      if (index >= 0) stack.splice(index, 1)
    }
  }, [active])
}
