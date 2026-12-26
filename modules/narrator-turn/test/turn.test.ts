import { describe, expect, it } from 'vitest'
import type { GenerationMaterial } from '@solo-rpg/module-sdk/server'
import type { Character, Narrator, StoryEntry } from '@solo-rpg/shared'
import { DEFAULT_SETTINGS, TurnSettingsSchema, TurnStateSchema, type TurnSettings } from '../shared/index.js'
import { buildTurnMessages, parseRegenerated, parseTurn, previousNarratorNames, type TurnPromptInput } from '../server/turn.js'

const character = (name: string, nickname: string, notes = ''): Character => ({ name, nickname, notes }) as unknown as Character
const klara = character('Klára Nová', 'Klára', 'Mladá kněžka.')
const josef = character('Hrobník Josef', 'Hrobník', 'Shrbený stařec.')
const narrator: Narrator = { id: 'n1', name: 'Morrigan', description: '', image: null }

const material = (withContext: boolean, withMemory: boolean): GenerationMaterial =>
  ({
    detail: {
      setup: { characters: [klara, josef], narratorName: 'Vypravěč', rules: 'Fate Core: hody 4dF.' },
      locations: [{ title: 'Hřbitov', state: 'Starý hřbitov za vsí.' }],
    },
    scene: {
      title: 'Noc na hřbitově',
      mode: 'play',
      location: 'Hřbitov',
      description: 'Postavy hledají ztracený hrob.',
      characters: ['Klára Nová', 'Hrobník Josef'],
      aiCharacters: ['Hrobník Josef'],
      remoteCharacters: [],
    },
    context: { sections: [], sources: [], builderId: withContext ? 'ctx' : null },
    memory: [],
    briefMarkdown: '## Kampaň\nTemná fantasy.',
    sceneBriefMarkdown: '## Zadání scény\nHororová scéna.',
    contextMarkdown: withContext ? '## Kontext\n### Minulá scéna\nHrdinové utekli z vesnice.' : '',
    memoryMarkdown: withMemory ? '## Co ví jen vypravěč\n### Tajné pozadí scény\nHrobník je upír.' : '',
  }) as unknown as GenerationMaterial

const entry = (id: string, characterName: string | null, text: string, narratorName: string | null = characterName ? null : 'Morrigan'): StoryEntry =>
  ({ id, characterName, narratorName, text, timestamp: 1 }) as StoryEntry

const ENTRIES = [entry('e1', null, 'Brána zavrzala.'), entry('e2', 'Klára Nová', 'Je tu někdo?')]

const input = (patch: Partial<TurnPromptInput> = {}, settings: Partial<TurnSettings> = {}): TurnPromptInput => ({
  system: 'SYSTÉM TAHU',
  rulesPrompt: null,
  settings: { ...DEFAULT_SETTINGS, ...settings },
  entries: ENTRIES,
  userPrompt: '',
  ...patch,
})

const messages = (patch: Partial<TurnPromptInput> = {}, settings: Partial<TurnSettings> = {}, withContext = true, withMemory = true) => {
  const [system, user] = buildTurnMessages(material(withContext, withMemory), input(patch, settings))
  return { system: system.content, user: user.content }
}

describe('sestavení zpráv', () => {
  it('text označený „neposílat AI“ do průběhu scény nejde', () => {
    const { user } = messages({ entries: [...ENTRIES, { ...entry('t1', null, '| 1 | Nehozená možnost |'), noAi: true }] })
    expect(user).toContain('Je tu někdo?')
    expect(user).not.toContain('Nehozená možnost')
  })

  it('obsahuje zadání, kontext, paměť, postavy a průběh v daném pořadí', () => {
    const { system, user } = messages()
    expect(system).toBe('SYSTÉM TAHU')
    const order = [
      '## Kampaň\nTemná fantasy.',
      '## Zadání scény\nHororová scéna.',
      '## Vypravěč\nŘádky vypravěče uvozuj přesně jménem: `Vypravěč:`',
      '## Postavy hráče (za ty NIKDY nemluv)\n- **Klára (Klára Nová)**\n  Mladá kněžka.',
      '## Postavy hrané AI (za ty mluvíš a jednáš ty)\n- **Hrobník (Hrobník Josef)**\n  Shrbený stařec.',
      '## Scéna: Noc na hřbitově\nMísto: Hřbitov – Starý hřbitov za vsí.\nPostavy hledají ztracený hrob.',
      'Hrdinové utekli z vesnice.',
      '## Co ví jen vypravěč',
      '## Dosavadní průběh scény',
      '## Úkol',
    ]
    const positions = order.map(part => user.indexOf(part))
    expect(positions.every(p => p >= 0)).toBe(true)
    expect([...positions].sort((a, b) => a - b)).toEqual(positions)
    expect(user).toContain('Je tu někdo?')
    expect(user).not.toContain('Mluv temně a úsporně.')
    expect(user).not.toContain('## Pokyn hráče')
  })

  it('postava jen na dálku má u jména poznámku', () => {
    const m = material(false, false)
    m.scene.remoteCharacters = ['Hrobník Josef']
    const user = buildTurnMessages(m, input())[1].content
    expect(user).toContain('- **Hrobník (Hrobník Josef)** – jen na dálku (telefon, zpráva…), na místě scény fyzicky není\n  Shrbený stařec.')
    expect(user).toContain('- **Klára (Klára Nová)**\n')
  })

  it('bez kontextu a paměti tyto sekce vynechá', () => {
    const { user } = messages({}, {}, false, false)
    expect(user).not.toContain('Hrdinové utekli z vesnice.')
    expect(user).not.toContain('## Co ví jen vypravěč')
  })

  it('prázdná scéna: AI ji má uvést', () => {
    expect(messages({ entries: [] }).user).toContain('(scéna zatím nezačala – uveď ji úvodním popisem)')
  })

  it('dlouhý průběh ořízne od nejstarších a poznamená to', () => {
    const many = Array.from({ length: 30 }, (_, i) => entry(`e${i}`, null, `Záznam číslo ${i}. ${'slovo '.repeat(40)}`))
    const { user } = messages({ entries: many, transcriptBudgetTokens: 300 })
    expect(user).toMatch(/\(starších \d+ záznamů vynecháno\)/)
    expect(user).toContain('Záznam číslo 29.')
    expect(user).not.toContain('Záznam číslo 0.')
  })

  it('pokyn hráče jde před úkol', () => {
    const { user } = messages({ userPrompt: '  Ať se otevře hrob.  ' })
    expect(user).toContain('## Pokyn hráče pro tento krok\nHráč chce')
    expect(user).toContain('\nAť se otevře hrob.')
    expect(user.indexOf('## Pokyn hráče')).toBeLessThan(user.indexOf('## Úkol'))
  })

  it('přegenerování: úkol jen pro jednu repliku mluvčího s původním zněním a pokynem', () => {
    const { user } = messages({ regenerate: { speaker: 'Hrobník', original: '  Kdo tam?  ', instruction: '  Ať je nepřátelský.  ' } })
    const task = user.split('## Úkol')[1]
    expect(task).toContain('napiš znovu jen další repliku mluvčího `Hrobník`')
    expect(task).toContain('\n\nKdo tam?\n\n')
    expect(task).toContain('Jak ji přepsat (má přednost před vším ostatním):\nAť je nepřátelský.')
    expect(task).toContain('ve formátu `Hrobník: text`')
    expect(task).not.toContain('3–8 řádků')
  })

  it('přegenerování bez pokynu: prostě jinak', () => {
    const task = messages({ regenerate: { speaker: 'Vypravěč', original: 'Brána zavrzala.', instruction: ' ' } }).user.split('## Úkol')[1]
    expect(task).toContain('Napiš ji jinak.')
    expect(task).not.toContain('Jak ji přepsat')
  })

  it.each([
    ['short', '1–3 řádky'],
    ['medium', '3–8 řádků'],
    ['long', '8–15 řádků'],
  ] as const)('délka %s je v úkolu', (length, text) => {
    expect(messages({}, { length }).user.split('## Úkol')[1]).toContain(text)
  })

  it('pravidla a doplněk promptu jdou do system zprávy jen když jsou zapnuté', () => {
    const plain = messages({ rulesPrompt: null }, { extraPrompt: '   ' }).system
    expect(plain).toBe('SYSTÉM TAHU')
    const full = messages({ rulesPrompt: 'OBECNÁ PRAVIDLA' }, { rules: true, extraPrompt: 'Piš v přítomném čase.' }).system
    expect(full).toContain('OBECNÁ PRAVIDLA')
    expect(full).toContain('Fate Core: hody 4dF.')
    expect(full).toContain('## Doplněk promptu\nPiš v přítomném čase.')
    expect(full.indexOf('OBECNÁ PRAVIDLA')).toBeLessThan(full.indexOf('## Doplněk promptu'))
  })
})

describe('parsování tahu', () => {
  const parse = (raw: string, aliases: string[] = ['Vypravěč']) => parseTurn(raw, [klara, josef], narrator, aliases)

  it('vypravěč (jméno, název kampaně, obecné označení) → null; postavy podle jména i přezdívky', () => {
    const raw = ['Morrigan: Vítr utichl.', 'Vypravěč: Měsíc se schoval.', 'Hrobník: Kdo tu straší?', 'Hrobník Josef: Odejděte.'].join('\n')
    expect(parse(raw)).toEqual([
      { character: null, text: 'Vítr utichl.' },
      { character: null, text: 'Měsíc se schoval.' },
      { character: 'Hrobník Josef', text: 'Kdo tu straší?' },
      { character: 'Hrobník Josef', text: 'Odejděte.' },
    ])
  })

  it('neznámý mluvčí připadne vypravěči i se jménem v textu', () => {
    expect(parse('Farář: Pomoc!')).toEqual([{ character: null, text: 'Farář: Pomoc!' }])
  })

  it('dřívější vypravěč scény jako alias', () => {
    expect(parse('Stará Vypravěčka: Noc houstne.', ['Vypravěč', 'Stará Vypravěčka'])).toEqual([{ character: null, text: 'Noc houstne.' }])
  })

  it('prázdná odpověď je chyba', () => {
    expect(() => parse('   ')).toThrow('AI nevrátila žádný text tahu.')
  })

  it('jména dřívějších vypravěčů ze záznamů', () => {
    const entries = [entry('a', null, 'x', 'Stará Vypravěčka'), entry('b', null, 'y', 'morrigan'), entry('c', 'Klára Nová', 'z'), entry('d', null, 'w', 'Stará vypravěčka')]
    expect(previousNarratorNames(entries, narrator)).toEqual(['Stará Vypravěčka'])
  })
})

describe('parsování přegenerované repliky', () => {
  const parse = (raw: string, speaker: string | null) => parseRegenerated(raw, speaker, [klara, josef], narrator, ['Vypravěč'])

  it('vezme jen repliky daného mluvčího a spojí je', () => {
    const raw = ['Vypravěč: Vítr utichl.', 'Hrobník: Kdo tu straší?', 'Klára: Já.', 'Hrobník: Odejděte.'].join('\n')
    expect(parse(raw, 'Hrobník Josef')).toBe('Kdo tu straší?\n\nOdejděte.')
    expect(parse(raw, null)).toBe('Vítr utichl.')
  })

  it('bez repliky mluvčího vezme celou odpověď', () => {
    expect(parse('Klára: Já.', 'Hrobník Josef')).toBe('Já.')
  })

  it('prázdná odpověď je chyba', () => {
    expect(() => parse('  ', null)).toThrow()
  })
})

describe('schémata', () => {
  it('výchozí nastavení a stav', () => {
    expect(TurnSettingsSchema.parse({})).toEqual(DEFAULT_SETTINGS)
    expect(DEFAULT_SETTINGS).toEqual({ rules: false, length: 'medium', extraPrompt: '' })
    expect(TurnStateSchema.parse({})).toEqual({ written: [] })
    expect(TurnStateSchema.safeParse({ written: [{ entryId: '', runId: 'r' }] }).success).toBe(false)
  })
})
