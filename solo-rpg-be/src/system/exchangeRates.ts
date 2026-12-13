import type { UsdCzkRate } from '@solo-rpg/shared'

/** Denní kurzovní lístek ČNB v textové podobě – veřejný, bez klíče; vyhlašuje se v pracovní dny po 14:30 */
export const CNB_DAILY_URL = 'https://www.cnb.cz/cs/financni-trhy/devizovy-trh/kurzy-devizoveho-trhu/kurzy-devizoveho-trhu/denni_kurz.txt'

export class ExchangeRateError extends Error {}

/**
 * Kurz měny `code` z lístku ČNB. Formát:
 * ```
 * 11.12.2026 #238
 * země|měna|množství|kód|kurz
 * USA|dolar|1|USD|22,647
 * ```
 * Kurz se vztahuje k „množství“ jednotek (např. 100 JPY), proto se jím dělí.
 */
export function parseCnbRate(text: string, code: string): UsdCzkRate {
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  const header = lines[0]?.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})\b/)
  if (!header) throw new ExchangeRateError('Kurzovní lístek ČNB nemá na prvním řádku datum.')
  const [, day, month, year] = header
  const row = lines.slice(1).map(line => line.split('|')).find(cells => cells[3]?.trim() === code)
  if (!row) throw new ExchangeRateError(`Kurzovní lístek ČNB neobsahuje měnu ${code}.`)
  const amount = Number(row[2])
  const rate = Number(row[4]?.replace(',', '.'))
  if (!(amount > 0) || !(rate > 0)) throw new ExchangeRateError(`Kurz ${code} v lístku ČNB nejde přečíst.`)
  return { rate: rate / amount, date: `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}` }
}

/** Stáhne aktuální kurz USD → CZK z ČNB */
export async function fetchCnbUsdCzk(): Promise<UsdCzkRate> {
  let response: Response
  try {
    response = await fetch(CNB_DAILY_URL, { signal: AbortSignal.timeout(15_000) })
  } catch (error) {
    throw new ExchangeRateError(`Kurz z ČNB se nepodařilo stáhnout: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (!response.ok) throw new ExchangeRateError(`ČNB odpověděla na dotaz na kurzovní lístek HTTP ${response.status}.`)
  return parseCnbRate(await response.text(), 'USD')
}
