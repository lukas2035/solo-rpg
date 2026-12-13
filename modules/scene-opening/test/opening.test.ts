import { describe, expect, it } from 'vitest'
import type { GenerationMaterial } from '@solo-rpg/module-sdk/server'
import type { Character, ProseDoc, StoryEntry } from '@solo-rpg/shared'
import {
  ADULT_STYLE_MARKER,
  DEFAULT_ADULT_STYLE,
  OpeningSettingsSchema,
  addAdultStyle,
  hasAdultStyle,
  initialBrief,
  previousScene,
  removeAdultStyle,
  secretHintList,
} from '../shared/index.js'
import { buildImagePromptMessages, buildOpeningMessages, parseImagePrompt, parseOpening, previousSceneMarkdown, sceneTextFromEntries, sceneTextFromProse } from '../server/opening.js'

const STYLE = `${ADULT_STYLE_MARKER}\nPiš otevřeně.`

describe('styl pro 🔞 scény v zadání', () => {
  it('zaškrtnutí připíše blok na konec zadání, odškrtnutí ho odebere', () => {
    const brief = 'Noční klub, pomalé tempo.'
    const checked = addAdultStyle(brief, STYLE)
    expect(checked).toBe(`${brief}\n\n${STYLE}`)
    expect(removeAdultStyle(checked)).toBe(brief)
  })

  it('stav zaškrtávátka se pozná ze zadání', () => {
    expect(hasAdultStyle('Noční klub.')).toBe(false)
    expect(hasAdultStyle(addAdultStyle('Noční klub.', STYLE))).toBe(true)
    expect(hasAdultStyle(DEFAULT_ADULT_STYLE)).toBe(true)
  })

  it('opakované zaškrtnutí blok nezdvojí; odškrtnutí smaže vše od značky do konce', () => {
    const once = addAdultStyle('A', STYLE)
    expect(addAdultStyle(once, STYLE)).toBe(once)
    expect(removeAdultStyle(`${once}\n\nDoplněno hráčem pod stylem.`)).toBe('A')
    expect(removeAdultStyle('Bez stylu.')).toBe('Bez stylu.')
  })

  it('blok vždy začíná značkou, i když ji hráč v nastavení smazal', () => {
    const checked = addAdultStyle('', 'Piš otevřeně.')
    expect(checked).toBe(`${ADULT_STYLE_MARKER}\nPiš otevřeně.`)
    expect(hasAdultStyle(checked)).toBe(true)
  })

  it('prázdné zadání scény 🔞 má styl předvyplněný, jinak se zadání scény převezme', () => {
    expect(initialBrief({ aiPrompt: '', adult: true }, STYLE)).toBe(STYLE)
    expect(initialBrief({ aiPrompt: '', adult: false }, STYLE)).toBe('')
    expect(initialBrief({ aiPrompt: 'Vlastní zadání.', adult: true }, STYLE)).toBe('Vlastní zadání.')
  })

  it('výchozí styl je text přílohy A', () => {
    expect(DEFAULT_ADULT_STYLE.startsWith(`${ADULT_STYLE_MARKER}\n`)).toBe(true)
    expect(DEFAULT_ADULT_STYLE).toContain('Nemoralizuj, neomlouvej se')
  })
})

describe('nastavení', () => {
  it('dřívější zaškrtávátko tajného pozadí: true → nech na AI, false → ne; chybí → nech na AI', () => {
    expect(OpeningSettingsSchema.parse({ secret: true }).secret).toBe('auto')
    expect(OpeningSettingsSchema.parse({ secret: false }).secret).toBe('off')
    expect(OpeningSettingsSchema.parse({}).secret).toBe('auto')
    expect(OpeningSettingsSchema.parse({ secret: 'always' }).secret).toBe('always')
    expect(OpeningSettingsSchema.safeParse({ secret: 'maybe' }).success).toBe(false)
  })

  it('nápady pro tajné pozadí: nápad na řádek, odrážky a čísla se odeberou, prázdné řádky vynechají', () => {
    expect(secretHintList('policie zamete stopy\n\n  – ghúl vyšetřovatel  \n• někdo jiný\n2) nic se netají')).toEqual([
      'policie zamete stopy',
      'ghúl vyšetřovatel',
      'někdo jiný',
      'nic se netají',
    ])
    expect(secretHintList(' \n-\n– \n')).toEqual([])
  })
})

describe('parsování odpovědi', () => {
  it('oddělí tajné pozadí podle oddělovače (tolerantně k formátování)', () => {
    for (const separator of ['=== TAJNÉ POZADÍ ===', '**TAJNÉ POZADÍ**', '## Tajné pozadí', '=== TAJNE POZADI ===']) {
      expect(parseOpening(`Mlha leží nad hřbitovem.\n\n${separator}\nHrobník je upír.`, true)).toEqual({
        text: 'Mlha leží nad hřbitovem.',
        secret: 'Hrobník je upír.',
        noSecretReason: null,
      })
    }
  })

  it('bez oddělovače nebo bez žádosti tajné pozadí nevznikne', () => {
    const none = { secret: null, noSecretReason: null }
    expect(parseOpening('Jen úvod.', true)).toEqual({ text: 'Jen úvod.', ...none })
    expect(parseOpening('Úvod.\n=== TAJNÉ POZADÍ ===\nTajemství.', false)).toEqual({ text: 'Úvod.', ...none })
    expect(parseOpening('Úvod.\n\n---\n=== TAJNÉ POZADÍ ===\n', true)).toEqual({ text: 'Úvod.', ...none })
  })

  it('ŽÁDNÉ za oddělovačem: AI tajné pozadí vědomě nevytvořila, důvod se zachová', () => {
    for (const answer of ['ŽÁDNÉ – Klidná cesta bez skrytého dna.', '**ŽÁDNÉ:** Klidná cesta bez skrytého dna.', 'ZADNE - Klidná cesta bez skrytého dna.']) {
      expect(parseOpening(`Úvod.\n=== TAJNÉ POZADÍ ===\n${answer}`, true)).toEqual({ text: 'Úvod.', secret: null, noSecretReason: 'Klidná cesta bez skrytého dna.' })
    }
    expect(parseOpening('Úvod.\n=== TAJNÉ POZADÍ ===\nŽÁDNÉ', true)).toEqual({ text: 'Úvod.', secret: null, noSecretReason: '' })
    // Pozadí, které jen začíná slovem „Žádné“, je pořád pozadí
    expect(parseOpening('Úvod.\n=== TAJNÉ POZADÍ ===\nŽádné stráže hrob nehlídají.', true).secret).toBe('Žádné stráže hrob nehlídají.')
    expect(parseOpening('Úvod.\n=== TAJNÉ POZADÍ ===\nŽÁDNÉHO hosta nečekají.', true).secret).toBe('ŽÁDNÉHO hosta nečekají.')
  })

  it('prázdný úvod je chyba', () => {
    expect(() => parseOpening('  \n=== TAJNÉ POZADÍ ===\nTajemství.', true)).toThrow('úvodu')
  })

  it('prompt obrázku bez bloku kódu a uvozovek', () => {
    expect(parseImagePrompt('```\nfoggy graveyard --ar 16:9\n```')).toBe('foggy graveyard --ar 16:9')
    expect(parseImagePrompt('"foggy graveyard --ar 16:9"')).toBe('foggy graveyard --ar 16:9')
    expect(() => parseImagePrompt('```\n```')).toThrow()
  })
})

const character = (name: string, nickname: string, notes = ''): Character => ({ name, nickname, notes }) as unknown as Character

const characters = [character('Klára Nová', 'Klára', 'Mladá kněžka.'), character('Bran Stín', 'Bran'), character('Hrobník Josef', 'Hrobník', 'Shrbený stařec.')]

const material = (mode: 'play' | 'prose', withContext: boolean): GenerationMaterial =>
  ({
    detail: {
      setup: { characters },
      locations: [{ title: 'Hřbitov', state: 'Starý hřbitov za vsí.' }],
    },
    scene: {
      title: 'Noc na hřbitově',
      mode,
      location: 'Hřbitov',
      description: 'Postavy hledají ztracený hrob.',
      characters: ['Klára Nová', 'Bran Stín', 'Hrobník Josef'],
      aiCharacters: ['Hrobník Josef'],
    },
    context: { sections: [], sources: [], builderId: withContext ? 'ctx' : null },
    memory: [],
    briefMarkdown: '## Kampaň\nTemná fantasy.',
    sceneBriefMarkdown: '## Zadání scény\nHororová scéna, pomalé tempo.',
    contextMarkdown: withContext ? '## Kontext\n### Minulá scéna\nHrdinové utekli z vesnice.' : '',
    memoryMarkdown: '',
  }) as unknown as GenerationMaterial

const prompts = { system: 'SYSTÉM ÚVODU', secret: 'SYSTÉM TAJNÉHO POZADÍ', decide: 'ROZHODNI O POZADÍ' }

describe('sestavení zpráv', () => {
  it.each([
    ['hraná scéna', 'play', true],
    ['hraná scéna bez kontextu', 'play', false],
    ['próza', 'prose', true],
    ['próza bez kontextu', 'prose', false],
  ] as const)('%s', (_label, mode, withContext) => {
    const messages = buildOpeningMessages(material(mode, withContext), { length: 'medium', secret: mode === 'play' ? 'always' : 'off', sceneText: null, prompts })
    expect(messages).toMatchSnapshot()
    const user = messages[1].content
    expect(user.includes('## Kontext')).toBe(withContext)
    expect(messages[0].content.includes(prompts.secret)).toBe(mode === 'play')
    expect(messages[0].content).not.toContain(prompts.decide)
  })

  it('tajné pozadí podle volby: ne / nech na AI / vždy', () => {
    const build = (secret: 'off' | 'auto' | 'always') => buildOpeningMessages(material('play', false), { length: 'short', secret, sceneText: null, prompts })
    const [offSystem, offUser] = build('off').map(m => m.content)
    expect(offSystem).not.toContain(prompts.secret)
    expect(offUser).not.toContain('TAJNÉ POZADÍ')

    const [autoSystem, autoUser] = build('auto').map(m => m.content)
    expect(autoSystem).toBe(`${prompts.system}\n\n${prompts.secret}\n\n${prompts.decide}`)
    expect(autoUser).toContain('Rozhodni, jestli scéna tajné pozadí potřebuje.')
    expect(autoUser).toContain('`ŽÁDNÉ – <krátký důvod>`')

    const [alwaysSystem, alwaysUser] = build('always').map(m => m.content)
    expect(alwaysSystem).toBe(`${prompts.system}\n\n${prompts.secret}`)
    expect(alwaysUser).toContain('připoj tajné pozadí scény.')
    expect(alwaysUser).not.toContain('ŽÁDNÉ')
  })

  it('nápady pro tajné pozadí: sekce ve zprávě, tajné pozadí vždy; při „Ne“ se nepošlou', () => {
    const hints = 'vyšetřovatel je podplacený\n– vyšetřovatel nic netuší\n\n-'
    const build = (secret: 'off' | 'auto' | 'always') =>
      buildOpeningMessages(material('play', false), { length: 'short', secret, secretHints: `  ${hints}\n`, sceneText: null, prompts }).map(m => m.content)

    for (const mode of ['auto', 'always'] as const) {
      const [system, user] = build(mode)
      expect(user).toContain(`## Nápady pro tajné pozadí (od hráče)\n- vyšetřovatel je podplacený\n- vyšetřovatel nic netuší\n\n## Úkol`)
      expect(user).toContain('připoj tajné pozadí scény.')
      expect(user).toContain('Tajné pozadí postav na nápadech hráče')
      expect(user).not.toContain('ŽÁDNÉ')
      expect(system).toBe(`${prompts.system}\n\n${prompts.secret}`)
    }

    const [offSystem, offUser] = build('off')
    expect(offUser).not.toContain('vyšetřovatel')
    expect(offSystem).toBe(prompts.system)

    // Pole se samotnými odrážkami je prázdné: „Nech na AI“ dál rozhoduje
    const [emptySystem, emptyUser] = buildOpeningMessages(material('play', false), { length: 'short', secret: 'auto', secretHints: '-\n– ', sceneText: null, prompts }).map(m => m.content)
    expect(emptyUser).not.toContain('## Nápady pro tajné pozadí')
    expect(emptySystem).toContain(prompts.decide)
  })

  it('navázání na dosavadní text scény', () => {
    const messages = buildOpeningMessages(material('play', false), {
      length: 'short',
      secret: 'off',
      sceneText: { text: 'Vypravěč: Brána zavrzala.', omitted: true },
      prompts,
    })
    expect(messages[1].content).toMatchSnapshot()
  })

  it('navázání na předchozí scénu', () => {
    const previous = { title: 'Útěk z vesnice', summary: 'Hrdinové utekli před davem.', text: { text: 'Klára: Rychle, k hřbitovu!', omitted: true } }
    const messages = buildOpeningMessages(material('play', false), { length: 'short', secret: 'off', sceneText: null, previous, prompts })
    expect(messages[1].content).toMatchSnapshot()
    expect(previousSceneMarkdown({ title: 'Prázdná', summary: ' ', text: null })).toBe('')
    expect(previousSceneMarkdown({ title: 'Jen shrnutí', summary: 'Shrnutí.', text: null })).toBe('## Předchozí scéna: Jen shrnutí\n### Shrnutí\nShrnutí.')
  })

  it('předchozí scéna podle pořadí', () => {
    const scenes = [{ id: 'c', order: 5 }, { id: 'a', order: 1 }, { id: 'b', order: 3 }]
    expect(previousScene(scenes, 'c')?.id).toBe('b')
    expect(previousScene(scenes, 'b')?.id).toBe('a')
    expect(previousScene(scenes, 'a')).toBeNull()
    // Scéna mimo příběh se jako předchozí přeskočí
    const withSide = scenes.map(s => (s.id === 'b' ? { ...s, offStory: true } : s))
    expect(previousScene(withSide, 'c')?.id).toBe('a')
    expect(previousScene(scenes, 'x')).toBeNull()
  })

  it('prompt obrázku vychází z textu úvodu, ne z kontextu ani paměti', () => {
    const messages = buildImagePromptMessages(material('play', true), 'Mlha leží nad hřbitovem.', 'SYSTÉM OBRÁZKU')
    expect(messages).toMatchSnapshot()
    expect(messages[1].content).not.toContain('## Kontext')
  })
})

describe('dosavadní text scény', () => {
  it('hraná scéna: přepis replik, prázdná scéna nic', () => {
    const entries: StoryEntry[] = [
      { id: 'e1', characterName: null, narratorName: 'Vypravěč', text: 'Brána zavrzala.', timestamp: 1 },
      { id: 'e2', characterName: 'Klára Nová', text: 'Je tu někdo?', timestamp: 2 },
    ]
    const text = sceneTextFromEntries(entries, characters, 'Vypravěč')
    expect(text?.omitted).toBe(false)
    expect(text?.text).toContain('Brána zavrzala.')
    expect(text?.text).toContain('Je tu někdo?')
    expect(sceneTextFromEntries([], characters, 'Vypravěč')).toBeNull()
  })

  it('próza: konec textu oříznutý na hranici odstavce', () => {
    const paragraph = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] })
    const doc = { type: 'doc', content: Array.from({ length: 60 }, (_, i) => paragraph(`Odstavec ${i} ${'x'.repeat(100)}`)) } as unknown as ProseDoc
    const text = sceneTextFromProse(doc)!
    expect(text.omitted).toBe(true)
    expect(text.text.startsWith('Odstavec ')).toBe(true)
    expect(text.text).toContain('Odstavec 59')
    expect(text.text).not.toContain('Odstavec 0 ')
    expect(sceneTextFromProse(null)).toBeNull()
  })
})
