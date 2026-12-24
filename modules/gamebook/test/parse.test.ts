import { describe, expect, it } from 'vitest'
import { parseReply } from '../server/parse.js'
import type { ChoiceCount } from '../shared/index.js'

const parse = (content: string, options: { task?: 'turn' | 'choices'; choiceCount?: ChoiceCount; finishReason?: string; refusal?: string } = {}) =>
  parseReply(
    { content, finishReason: options.finishReason ?? 'stop', refusal: options.refusal ?? null },
    { task: options.task ?? 'turn', choiceCount: options.choiceCount ?? 'auto' },
  )
/** Varianty z jednoho nebo víc řádků za oddělovačem */
const choicesOf = (...lines: string[]) => parse(`Text.\n\n=== VARIANTY ===\n${lines.join('\n')}`).choices

describe('odpověď AI', () => {
  it('text, varianty a konec scény', () => {
    expect(
      parse('Partner odloží **sklenku**.\n\n„A co čísla?“\n\n=== VARIANTY ===\n- [bez rizika] Omluvit se.\n- [těžká] Skočit mu do řeči.\nKONEC: partneři podepsali a odcházejí'),
    ).toEqual({
      text: 'Partner odloží **sklenku**.\n\n„A co čísla?“',
      choices: [{ text: 'Omluvit se.', difficulty: 'none' }, { text: 'Skočit mu do řeči.', difficulty: 'hard' }],
      ending: 'partneři podepsali a odcházejí',
    })
  })

  it.each([
    ['**=== Varianty ===**'], ['## VARIANTY'], ['Varianty:'], ['--- varianty ---'], ['===VARIANTY==='],
  ])('oddělovač %s', separator => {
    const out = parse(`Text.\n\n${separator}\n- [snadná] Jít.`)
    expect(out.text).toBe('Text.')
    expect(out.choices).toEqual([{ text: 'Jít.', difficulty: 'easy' }])
  })

  it('slovo varianty uvnitř věty není oddělovač', () => {
    expect(parse('Zvažuješ všechny varianty.\nVarianty: dvě.').text).toBe('Zvažuješ všechny varianty.\nVarianty: dvě.')
  })

  it.each([
    ['- [snadná] Jít.', 'easy'],
    ['1. [stredni] Jít.', 'medium'],
    ['**A)** [TĚŽKÁ] Jít.', 'hard'],
    ['- **[skoro nemožná]** Jít.', 'extreme'],
    ['- **B.** [velmi těžká]: Jít.', 'extreme'],
    ['* [středně těžká] – Jít.', 'medium'],
    ['- (lehká) Jít.', 'easy'],
    ['- Jít. [těžká]', 'hard'],
    ['- Jít. (střední, 60 %)', 'medium'],
    ['- Těžká: Jít.', 'hard'],
    ['- [bez rizika] Jít.', 'none'],
    ['- [nevím] Jít.', 'none'],
    ['- Jít.', 'none'],
    ['- [těžká, šance 40 %] Jít.', 'hard'],
  ])('%s', (line, difficulty) => {
    expect(choicesOf(line)).toEqual([{ text: 'Jít.', difficulty }])
  })

  it('závorka nebo dvojtečka, která obtížnost neoznačuje, zůstane v textu', () => {
    expect(choicesOf('- (Potichu) odejít.', '- Snadná kořist: okrást ho.', '- Zeptat se: „Kdo jsi?“')).toEqual([
      { text: '(Potichu) odejít.', difficulty: 'none' },
      { text: 'Snadná kořist: okrást ho.', difficulty: 'none' },
      { text: 'Zeptat se: „Kdo jsi?“', difficulty: 'none' },
    ])
  })

  it('procenta z variant zmizí', () => {
    const choices = choicesOf('- [těžká] Přeskočit propast (40 %).', '- [snadná] Utéct – 80 % šance na úspěch', '- [střední] Vyjednávat, šance 60 procent.')
    expect(choices.map(c => c.text)).toEqual(['Přeskočit propast.', 'Utéct', 'Vyjednávat.'])
  })

  it('prázdné a stejné varianty se zahodí, řeči kolem taky', () => {
    expect(choicesOf('Co uděláš?', '- [snadná] Jít domů.', '- ', '- [těžká] jít domů', '- [bez rizika] Zůstat', '  a počkat na ráno.', '', '```').map(c => c.text)).toEqual([
      'Jít domů.',
      'Zůstat a počkat na ráno.',
    ])
  })

  it('varianty bez odrážek: každý řádek je varianta', () => {
    expect(choicesOf('Jít domů.', 'Zůstat.').map(c => c.text)).toEqual(['Jít domů.', 'Zůstat.'])
  })

  it('pevný počet přebytečné ořízne, automatický nejvýš na šest', () => {
    const many = `Text.\n=== VARIANTY ===\n${Array.from({ length: 9 }, (_, i) => `- [snadná] Možnost ${i + 1}`).join('\n')}`
    expect(parse(many, { choiceCount: 3 }).choices).toHaveLength(3)
    expect(parse(many).choices).toHaveLength(6)
  })

  it.each([
    ['KONEC: vlak odjel', 'vlak odjel'],
    ['**KONEC:** vlak odjel', 'vlak odjel'],
    ['- Konec scény: vlak odjel', 'vlak odjel'],
    ['=== KONEC: vlak odjel ===', 'vlak odjel'],
    ['KONEC', 'Scéna dospěla ke konci.'],
    ['KONEC: ne', null],
    ['KONEC: –', null],
    ['KONEC:', null],
  ])('%s', (line, ending) => {
    expect(parse(`Text.\n=== VARIANTY ===\n- [snadná] Jít.\n${line}`)).toEqual({ text: 'Text.', choices: [{ text: 'Jít.', difficulty: 'easy' }], ending })
  })

  it('zaplacený text se neztrácí: bez variant se použije sám', () => {
    expect(parse('Dveře se zabouchly.')).toEqual({ text: 'Dveře se zabouchly.', choices: [], ending: null })
    expect(parse('Dveře se zabouchly.\n\n=== VARIANTY ===\n')).toEqual({ text: 'Dveře se zabouchly.', choices: [], ending: null })
    expect(parse('Dveře se zabou', { finishReason: 'length' }).text).toBe('Dveře se zabou')
  })

  it('odpověď useknutá limitem: nedopsaná poslední varianta se zahodí', () => {
    const cut = 'Text.\n=== VARIANTY ===\n- [snadná] Jít domů.\n- [těžká] Skočit z'
    expect(parse(cut, { finishReason: 'length' }).choices.map(c => c.text)).toEqual(['Jít domů.'])
    expect(parse(cut).choices).toHaveLength(2)
  })

  it('chybějící oddělovač: označené varianty a konec na konci textu se do prózy nedostanou', () => {
    expect(parse('Dveře se zabouchly.\n\n- [těžká] Vyrazit je.\n- [bez rizika] Počkat.\nKONEC: jsi v pasti')).toEqual({
      text: 'Dveře se zabouchly.',
      choices: [{ text: 'Vyrazit je.', difficulty: 'hard' }, { text: 'Počkat.', difficulty: 'none' }],
      ending: 'jsi v pasti',
    })
    expect(parse('Na stole leží:\n\n- nůž\n- klíč').text).toBe('Na stole leží:\n\n- nůž\n- klíč')
    expect(parse('Text.\n\nKONEC: vlak odjel\n\n=== VARIANTY ===\n- [snadná] Jít.')).toMatchObject({ text: 'Text.', ending: 'vlak odjel' })
  })

  it('obal kolem textu do prózy nepatří', () => {
    expect(parse('```markdown\n=== TEXT ===\n\nPrší.\n\n---\n\n=== VARIANTY ===\n- [snadná] Jít.\n```')).toMatchObject({ text: 'Prší.', choices: [{ text: 'Jít.' }] })
  })

  it('prázdný text je chyba; u generátoru variant je chyba žádná varianta', () => {
    expect(() => parse('')).toThrow('AI nevrátila žádný text příběhu.')
    expect(() => parse('=== VARIANTY ===\n- [snadná] Jít.')).toThrow('AI nevrátila žádný text příběhu.')
    expect(() => parse('', { refusal: 'I cannot.' })).toThrow('AI odmítla')
    expect(() => parse('=== VARIANTY ===\n', { task: 'choices' })).toThrow('AI nevrátila žádnou variantu.')
  })

  it('generátor variant: s oddělovačem i bez něj, text před ním se zahodí', () => {
    const expected = { text: '', choices: [{ text: 'Jít.', difficulty: 'easy' }], ending: null }
    expect(parse('=== VARIANTY ===\n- [snadná] Jít.', { task: 'choices' })).toEqual(expected)
    expect(parse('- [snadná] Jít.', { task: 'choices' })).toEqual(expected)
    expect(parse('Nějaký text.\n=== VARIANTY ===\n- [snadná] Jít.', { task: 'choices' })).toEqual(expected)
  })
})
