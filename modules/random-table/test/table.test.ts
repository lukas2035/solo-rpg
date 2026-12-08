import { describe, expect, it } from 'vitest'
import type { GenerationMaterial } from '@solo-rpg/module-sdk/server'
import type { Character } from '@solo-rpg/shared'
import { TableSettingsSchema, memoryTitle } from '../shared/index.js'
import { buildInterpretMessages, buildTableMessages, hiddenRollMarkdown, parseInterpretation, parseTable } from '../server/table.js'

const rows = (n: number) => Array.from({ length: n }, (_, i) => `Možnost ${i + 1}.`)

describe('parsování tabulky', () => {
  it('JSON pole, i obalené blokem kódu a textem okolo', () => {
    expect(parseTable(JSON.stringify(rows(6)), 6)).toEqual(rows(6))
    expect(parseTable(`\`\`\`json\n${JSON.stringify(rows(6))}\n\`\`\``, 6)).toEqual(rows(6))
    expect(parseTable(`Tady je tabulka:\n${JSON.stringify(rows(6))}\nHodně štěstí!`, 6)).toEqual(rows(6))
  })

  it('odstraní číslování, které model přidal do řetězců', () => {
    const numbered = rows(6).map((r, i) => `${i + 1}. ${r}`)
    expect(parseTable(JSON.stringify(numbered), 6)).toEqual(rows(6))
    expect(parseTable(JSON.stringify(rows(6).map((r, i) => `${i + 1}) ${r}`)), 6)).toEqual(rows(6))
  })

  it('záložně přečte očíslovaný seznam místo JSON', () => {
    const list = rows(6).map((r, i) => `${i + 1}. ${r}`).join('\n')
    expect(parseTable(`Tabulka:\n${list}`, 6)).toEqual(rows(6))
  })

  it('prázdné řádky vynechá; jiný počet možností je chyba', () => {
    expect(parseTable(JSON.stringify([...rows(6), '  ']), 6)).toEqual(rows(6))
    expect(() => parseTable(JSON.stringify(rows(5)), 6)).toThrow('5 možností místo 6')
    expect(() => parseTable(JSON.stringify(rows(20)), 10)).toThrow('20 možností místo 10')
    expect(() => parseTable('Nevím.', 6)).toThrow('0 možností místo 6')
  })
})

describe('výklad a skrytá paměť', () => {
  it('výklad bez obalu; prázdný je chyba', () => {
    expect(parseInterpretation('```\nVe tmě se něco pohnulo.\n```')).toBe('Ve tmě se něco pohnulo.')
    expect(() => parseInterpretation('  ')).toThrow()
  })

  it('název položky obsahuje jen otázku hráče, dlouhou zkrácenou', () => {
    expect(memoryTitle('  Co najde   detektiv? ')).toBe('Náhodná tabulka: Co najde detektiv?')
    const long = memoryTitle('x'.repeat(100))
    expect(long.endsWith('…')).toBe(true)
    expect(long.length).toBe('Náhodná tabulka: '.length + 60)
  })

  it('obsah položky nese otázku, číslo i řádek', () => {
    expect(hiddenRollMarkdown('Co je v truhle?', 20, 17, 'Stará mapa.')).toBe('Na otázku „Co je v truhle?“ padlo na tabulce 20 možností číslo 17:\nStará mapa.')
  })

  it('nastavení má výchozí hodnoty', () => {
    expect(TableSettingsSchema.parse({})).toEqual({ size: 20, hidden: false })
    expect(TableSettingsSchema.safeParse({ size: 12 }).success).toBe(false)
  })
})

const character = (name: string, nickname: string, notes = ''): Character => ({ name, nickname, notes }) as unknown as Character
const characters = [character('Klára Nová', 'Klára', 'Mladá kněžka.'), character('Hrobník Josef', 'Hrobník', 'Shrbený stařec.')]

const material = (withContext: boolean, withMemory: boolean): GenerationMaterial =>
  ({
    detail: {
      setup: { characters },
      locations: [{ title: 'Hřbitov', description: 'Starý hřbitov za vsí.', secrets: 'Pod kaplí je krypta.' }],
    },
    scene: {
      title: 'Noc na hřbitově',
      mode: 'play',
      location: 'Hřbitov',
      description: 'Postavy hledají ztracený hrob.',
      characters: ['Klára Nová', 'Hrobník Josef'],
      aiCharacters: ['Hrobník Josef'],
    },
    context: { sections: [], sources: [], builderId: withContext ? 'ctx' : null },
    memory: [],
    briefMarkdown: '## Kampaň\nTemná fantasy.',
    sceneBriefMarkdown: '## Zadání scény\nHororová scéna.',
    contextMarkdown: withContext ? '## Kontext\n### Minulá scéna\nHrdinové utekli z vesnice.' : '',
    memoryMarkdown: withMemory ? '## Co ví jen vypravěč\n### Tajné pozadí scény\nHrobník je upír.' : '',
  }) as unknown as GenerationMaterial

const sceneText = { text: 'Vypravěč: Brána zavrzala.', omitted: false }

describe('sestavení zpráv', () => {
  it.each([
    ['viditelná tabulka bez kontextu', false, false],
    ['skrytá tabulka s kontextem a pamětí', true, true],
  ] as const)('%s', (_label, hidden, withContext) => {
    const messages = buildTableMessages(material(withContext, hidden), { prompt: 'Co najde Klára v hrobce?', size: 6, hidden, sceneText, system: 'SYSTÉM TABULKY' })
    expect(messages).toMatchSnapshot()
    const user = messages[1].content
    expect(user).not.toContain('Pod kaplí je krypta.')
    expect(user).toContain('přesně 6 možnostmi')
    expect(user.includes('Tabulku uvidí hráč')).toBe(!hidden)
  })

  it.each([
    ['výklad viditelné tabulky', false],
    ['výklad skryté tabulky', true],
  ] as const)('%s', (_label, hidden) => {
    const messages = buildInterpretMessages(material(true, true), {
      prompt: 'Co najde Klára v hrobce?',
      size: 20,
      roll: 17,
      row: 'Starou mapu krypty.',
      hidden,
      memoryTitle: hidden ? 'Náhodná tabulka: Co najde Klára v hrobce?' : null,
      sceneText,
      system: 'SYSTÉM VÝKLADU',
    })
    expect(messages).toMatchSnapshot()
    expect(messages[1].content).toContain('Starou mapu krypty.')
    expect(messages[1].content.includes('Výsledek je skrytý')).toBe(hidden)
  })
})
