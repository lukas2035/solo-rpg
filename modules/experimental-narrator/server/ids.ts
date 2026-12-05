import { randomInt } from 'node:crypto'

// Stejná abeceda jako id jádra (bez 0/O, 1/l/I) – id se objevují v promptech
const ALPHABET = '23456789abcdefghjkmnpqrstuvwxyz'

/** Id s prefixem pro čisté funkce mimo `ctx` (testy); služby modulu používají `ctx.newId` */
export function newId(prefix: string): string {
  let id = ''
  for (let i = 0; i < 12; i++) id += ALPHABET[randomInt(ALPHABET.length)]
  return `${prefix}_${id}`
}
