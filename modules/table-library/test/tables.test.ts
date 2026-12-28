import { describe, expect, it } from 'vitest'
import {
  allTags, appendBrief, dieSize, libraryFile, matchesTags, parseLibraryFile, parseTableText, parseTags, removeBrief, resultsMarkdown, rollDie, rowAt, rowRanges,
  tableMarkdown, type LibraryTable,
} from '../shared/index.js'

const texts = (source: string, options = {}) => parseTableText(source, options).rows.map(row => row.text)
const list = (count: number) => Array.from({ length: count }, (_, i) => `Místo ${String.fromCharCode(97 + (i % 26))}${i} (Place)`)

describe('import z textu', () => {
  it('seznam bez čísel s názvem na prvním řádku: 101 řádků → název a k100', () => {
    const parsed = parseTableText(['Location Type – místo', ...list(100)].join('\n'))
    expect(parsed).toMatchObject({ name: 'Location Type – místo', warnings: [], firstRowIsName: true })
    expect(dieSize(parsed.rows)).toBe(100)
    expect(parsed.rows[0].text).toBe('Místo a0 (Place)')
  })

  it('seznam bez čísel a bez názvu; hráč může odhad přepnout oběma směry', () => {
    const source = list(20).join('\r\n')
    expect(parseTableText(source)).toMatchObject({ name: null, firstRowIsName: false })
    expect(parseTableText(source).rows).toHaveLength(20)
    const flipped = parseTableText(source, { firstRowIsName: true })
    expect(flipped).toMatchObject({ name: 'Místo a0 (Place)', firstRowIsName: true })
    expect(flipped.rows).toHaveLength(19)
    expect(flipped.warnings[0]).toContain('k19')
  })

  it('název oddělený prázdným řádkem a odrážky', () => {
    expect(parseTableText('Nálada\n\n- ponurá\n- veselá\n* napjatá')).toMatchObject({ name: 'Nálada', rows: [{ text: 'ponurá' }, { text: 'veselá' }, { text: 'napjatá' }] })
  })

  it('hlavička s kostkou a tabulátory (Lukášův vzorek z Notion)', () => {
    const rows = Array.from({ length: 20 }, (_, i) => `${i + 1}\tVarianta ${i + 1}`)
    const parsed = parseTableText(['D20\tProstředí dobrodružství', ...rows].join('\n'))
    expect(parsed).toMatchObject({ name: 'Prostředí dobrodružství', warnings: [], firstRowIsName: null })
    expect(parsed.rows).toHaveLength(20)
    expect(parsed.rows[19]).toEqual({ text: 'Varianta 20', span: 1 })
  })

  it('různé zápisy čísel a rozsahy; 00 = 100', () => {
    expect(texts('1. jedna\n2) dvě\n3 – tři\n4: čtyři')).toEqual(['jedna', 'dvě', 'tři', 'čtyři'])
    const parsed = parseTableText('d100 Počasí\n01–50 jasno\n51-95 déšť\n96–00 bouře')
    expect(parsed).toMatchObject({ name: 'Počasí', warnings: [] })
    expect(parsed.rows.map(row => row.span)).toEqual([50, 45, 5])
  })

  it('markdown tabulka s nadpisy sloupců, svislítkem v textu a názvem nad ní', () => {
    expect(parseTableText('## Setkání\n\n| k4 | Možnost |\n|---|---|\n| 1 | vlk \\| pes |\n| 2–4 | **nic** |')).toMatchObject({
      name: 'Setkání', rows: [{ text: 'vlk | pes', span: 1 }, { text: 'nic', span: 3 }], warnings: [],
    })
    expect(parseTableText('| # | Zvěst |\n|--|--|\n| 1 | a |\n| 2 | b |')).toMatchObject({ name: 'Zvěst', rows: [{ text: 'a' }, { text: 'b' }] })
  })

  it('CSV s uvozovkami, středníkem i jedním sloupcem', () => {
    expect(parseTableText('Číslo,Zvěst\n1,"drak, starý ""Popel"""\n2,král', { csv: true })).toMatchObject({ name: 'Zvěst', rows: [{ text: 'drak, starý "Popel"' }, { text: 'král' }] })
    expect(texts('1;a, b\n2;c', { csv: true })).toEqual(['a, b', 'c'])
    expect(parseTableText(['Jméno', ...list(6)].join('\n'), { csv: true })).toMatchObject({ name: 'Jméno', firstRowIsName: true })
  })

  it('upozorní na nesedící počet, díru v číslech, řádek bez čísla a opakování', () => {
    const { rows, warnings } = parseTableText('D6 Kořist\n1 zlato\n2 stříbro\n4 zlato\nněco navíc')
    expect(rows.map(row => row.text)).toEqual(['zlato', 'stříbro', 'zlato', 'něco navíc'])
    expect(warnings.join(' ')).toMatch(/k6, ale čísel je 4/)
    expect(warnings.join(' ')).toMatch(/nejdou po sobě/)
    expect(warnings.join(' ')).toMatch(/bez čísla: „něco navíc“/)
    expect(warnings.join(' ')).toMatch(/Opakují se řádky: „zlato“/)
  })

  it('prázdný text nedá žádné řádky; číslo uprostřed seznamu slov z něj číslovaný neudělá', () => {
    expect(parseTableText('  \n').rows).toEqual([])
    expect(texts('Les\n3 mohyly\nHrad\nMost')).toEqual(['Les', '3 mohyly', 'Hrad', 'Most'])
  })
})

describe('kostka a výsledky', () => {
  const rows = [{ text: 'a', span: 3 }, { text: 'b', span: 1 }, { text: 'c', span: 2 }]

  it('čísla plynou z pořadí a šířky řádků', () => {
    expect(rowRanges(rows)).toEqual([{ from: 1, to: 3 }, { from: 4, to: 4 }, { from: 5, to: 6 }])
    expect([1, 3, 4, 5, 6].map(roll => rowAt(rows, roll)?.text)).toEqual(['a', 'a', 'b', 'c', 'c'])
    expect([0, 7, 1.5].map(roll => rowAt(rows, roll))).toEqual([null, null, null])
  })

  it('hod je v rozsahu a zbytek rozsahu generátoru odmítne', () => {
    expect(rollDie(100, () => 0)).toBe(1)
    const values = [0xffff_ffff, 99]
    expect(rollDie(100, () => values.shift()!)).toBe(100)
    const seen = new Set(Array.from({ length: 500 }, () => rollDie(6)))
    expect([...seen].sort()).toEqual([1, 2, 3, 4, 5, 6])
  })

  it('štítky: bez štítku všude, jinak průnik bez ohledu na velikost písmen', () => {
    expect(matchesTags({ tags: [] }, ['Fantasy'])).toBe(true)
    expect(matchesTags({ tags: ['fantasy'] }, ['Fantasy'])).toBe(true)
    expect(matchesTags({ tags: ['Moderní'] }, ['Fantasy'])).toBe(false)
    expect(matchesTags({ tags: ['Moderní'] }, [])).toBe(true)
    expect(parseTags(' Fantasy, D&D,, fantasy ')).toEqual(['Fantasy', 'D&D'])
    expect(allTags([{ tags: ['Moderní'] }, { tags: ['D&D', 'moderní'] }])).toEqual(['D&D', 'Moderní'])
  })

  it('výsledky jako odrážky a připsání do zadání scény', () => {
    const text = resultsMarkdown([{ label: 'Místo', text: 'Klášter' }, { label: 'Nálada', text: ' ' }])
    expect(text).toBe('- **Místo:** Klášter')
    expect(appendBrief('', text)).toBe(text)
    expect(appendBrief('Noc.\n', text)).toBe(`Noc.\n\n${text}`)
  })

  it('odebrání ze zadání: poslední výskyt, text hráče před i za zůstane; chybějící text = null', () => {
    const text = '- **Místo:** Klášter'
    expect(removeBrief(text, text)).toBe('')
    expect(removeBrief(appendBrief('Noc.', text), text)).toBe('Noc.')
    expect(removeBrief(`${text}\n\n${text}\n\nPrší.`, text)).toBe(`${text}\n\nPrší.`)
    expect(removeBrief('Noc.', text)).toBeNull()
  })
})

describe('export', () => {
  const table: LibraryTable = { name: 'Počasí', note: '', tags: ['Fantasy'], rows: [{ text: 'jasno | sucho', span: 3 }, { text: 'déšť', span: 1 }] }

  it('Markdown se importem přečte zpátky', () => {
    expect(parseTableText(tableMarkdown(table))).toMatchObject({ name: table.name, rows: table.rows, warnings: [] })
  })

  it('soubor knihovny je beze ztrát; cizí JSON a prostý text odmítne', () => {
    const file = libraryFile([{ id: 'tbl_1', ...table }], [{ id: 'cmb_1', name: 'Scéna', tags: [], tableIds: ['tbl_1'] }])
    expect(parseLibraryFile(JSON.stringify(file))).toEqual(file)
    expect(parseLibraryFile('{"a":1}')).toBeNull()
    expect(parseLibraryFile('Vesnice\nHrad')).toBeNull()
  })
})
