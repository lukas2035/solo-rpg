/** Document Picture-in-Picture (Chrome / Edge) – okno, které zůstává navrchu nad ostatními okny */
interface DocumentPictureInPicture {
  requestWindow(options?: { width?: number; height?: number }): Promise<Window>
}

const pipApi = (): DocumentPictureInPicture | undefined =>
  (window as unknown as { documentPictureInPicture?: DocumentPictureInPicture }).documentPictureInPicture

export interface SheetTab {
  link: string
  name: string
}

/** Přenese styly aplikace (Tailwind, proměnné barev) do nového okna */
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
  // Barvy kampaně můžou být přepsané níž ve stromu – vezmeme je z místa, odkud se okno otevřelo
  const computed = getComputedStyle(from)
  for (const name of ['--accent', '--accent-bg', '--accent-border', '--text', '--text-h', '--bg', '--border']) {
    const value = computed.getPropertyValue(name)
    if (value) target.document.documentElement.style.setProperty(name, value)
  }
}

/**
 * Otevře okno navrchu. Musí se volat přímo z kliknutí (prohlížeč to jinak nepovolí).
 * Vrací null, když prohlížeč okno navrchu neumí.
 */
export async function openSheetsPip(from: Element): Promise<Window | null> {
  const api = pipApi()
  if (!api) return null
  const pip = await api.requestWindow({ width: 440, height: 900 })
  pip.document.title = 'Character sheety'
  copyStyles(from, pip)
  return pip
}
