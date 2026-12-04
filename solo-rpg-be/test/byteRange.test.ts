import { describe, expect, it } from 'vitest'
import { parseByteRange } from '../src/routes/vault.js'

describe('parseByteRange', () => {
  it('rozpozná úsek od–do, od do konce a posledních N bajtů', () => {
    expect(parseByteRange('bytes=0-99', 1000)).toEqual({ start: 0, end: 99 })
    expect(parseByteRange('bytes=500-', 1000)).toEqual({ start: 500, end: 999 })
    expect(parseByteRange('bytes=900-5000', 1000)).toEqual({ start: 900, end: 999 })
    expect(parseByteRange('bytes=-100', 1000)).toEqual({ start: 900, end: 999 })
  })

  it('bez hlavičky, s více úseky nebo nesmyslem = celý soubor; úsek mimo soubor = invalid', () => {
    expect(parseByteRange(undefined, 1000)).toBeUndefined()
    expect(parseByteRange('bytes=0-1,5-9', 1000)).toBeUndefined()
    expect(parseByteRange('items=0-1', 1000)).toBeUndefined()
    expect(parseByteRange('bytes=1000-', 1000)).toBe('invalid')
    expect(parseByteRange('bytes=50-10', 1000)).toBe('invalid')
  })
})
