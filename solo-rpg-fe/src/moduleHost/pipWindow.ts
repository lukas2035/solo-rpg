/** Document Picture-in-Picture (Chrome / Edge) – okno, které zůstává navrchu i nad ostatními aplikacemi */
interface DocumentPictureInPicture {
  requestWindow(options?: { width?: number; height?: number }): Promise<Window>
  /** Okno navrchu otevřené touto stránkou (smí být jen jedno) */
  readonly window: Window | null
}

const pipApi = (): DocumentPictureInPicture | undefined =>
  (window as unknown as { documentPictureInPicture?: DocumentPictureInPicture }).documentPictureInPicture

export const pipSupported = () => !!pipApi()

/** Přenese styly aplikace (Tailwind, proměnné barev) do okna navrchu */
function copyStyles(from: Element, target: Window) {
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      const style = target.document.createElement('style')
      style.textContent = Array.from(sheet.cssRules).map(r => r.cssText).join('\n')
      target.document.head.appendChild(style)
    } catch {
      // cizí stylesheet bez přístupu k pravidlům – stačí na něj odkázat
      if (sheet.href) {
        const link = target.document.createElement('link')
        link.rel = 'stylesheet'
        link.href = sheet.href
        target.document.head.appendChild(link)
      }
    }
  }
  // Barvy kampaně můžou být přepsané níž ve stromu – vezmou se z místa, odkud se okno otevřelo
  const computed = getComputedStyle(from)
  for (const name of ['--accent', '--accent-bg', '--accent-border', '--text', '--text-h', '--bg', '--border']) {
    const value = computed.getPropertyValue(name)
    if (value) target.document.documentElement.style.setProperty(name, value)
  }
}

/**
 * Otevře okno navrchu se styly aplikace. Volat přímo z kliknutí (prohlížeč to jinak nepovolí); případné starší okno
 * navrchu prohlížeč zavře. Vrací null, když prohlížeč okno navrchu neumí.
 */
export async function openPipWindow(from: Element, options: { title: string; width: number; height: number }): Promise<Window | null> {
  const api = pipApi()
  if (!api) return null
  const pip = await api.requestWindow({ width: Math.round(options.width), height: Math.round(options.height) })
  pip.document.title = options.title
  copyStyles(from, pip)
  return pip
}
