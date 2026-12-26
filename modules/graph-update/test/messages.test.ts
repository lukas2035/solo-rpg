import { describe, expect, it } from 'vitest'
import type { GenerationMaterial } from '@solo-rpg/module-sdk/server'
import type { Character, GameDetail, GraphEntity, GraphSnapshot, SceneMeta, StoryEntry } from '@solo-rpg/shared'
import { buildUpdateMessages, fillPrompt, parseUpdateResponse, sceneContentFromEntries, sceneSourceHash, sceneTextFromEntries } from '../server/messages.js'

const entity = (id: string, kind: GraphEntity['kind'], name: string, extra: Partial<GraphEntity> = {}): GraphEntity => ({
  id,
  kind,
  name,
  aliases: [],
  state: '',
  stateSceneId: null,
  notes: '',
  hasSecret: false,
  image: null,
  createdAt: 0,
  updatedAt: 0,
  ...(kind === 'storyline' ? { status: 'active' as const, parentId: null } : kind === 'location' ? { parentId: null } : {}),
  ...extra,
})

const scene = (id: string, order: number, extra: Partial<SceneMeta> = {}): SceneMeta =>
  ({
    id,
    title: `Scéna ${order}`,
    order,
    description: '',
    characters: [],
    location: null,
    storylineId: null,
    aiCharacters: [],
    remoteCharacters: [],
    speakers: [],
    aiPrompt: '',
    summary: '',
    summaryStale: false,
    entryCount: 1,
    mode: 'play',
    ...extra,
  }) as SceneMeta

const GRAPH: GraphSnapshot = {
  entities: [
    entity('stl_prace', 'storyline', 'Práce od Vectra Logistics', { state: 'Marek dostal zakázku.' }),
    entity('stl_sklad', 'storyline', 'První návštěva skladu', { parentId: 'stl_prace', state: 'Marek jede do skladu.' }),
    entity('chr_marek', 'character', 'Marek Sýkora'),
    entity('chr_adela', 'character', 'Adéla Novotná', { state: 'Pracuje v noci.', stateSceneId: 's40', hasSecret: true }),
    entity('chr_martin', 'character', 'Martin', { aliases: ['zadavatel'] }),
    entity('loc_sklady', 'location', 'Sklady u lesa'),
    entity('oth_firma', 'other', 'Vectra Logistics'),
  ],
  links: [
    { id: 1, fromId: 'stl_sklad', toId: 'chr_adela', note: 'v noci pracuje ve skladech', by: 'player' },
    { id: 2, fromId: 'stl_prace', toId: 'chr_martin', note: 'zadal Markovi práci', by: 'ai' },
    { id: 3, fromId: 'chr_martin', toId: 'oth_firma', note: 'pracuje pro ni', by: 'ai' },
  ],
}

const material = (current: SceneMeta, scenes: SceneMeta[]): GenerationMaterial => ({
  detail: { scenes } as unknown as GameDetail,
  scene: current,
  context: { sections: [], sources: [], builderId: null },
  memory: [],
  briefMarkdown: '## Zadání kampaně\nNoir v Praze.',
  sceneBriefMarkdown: '',
  contextMarkdown: '',
  memoryMarkdown: '## Co ví jen vypravěč\nHlídač je ghúl.',
})

const input = { prompt: 'POKYNY', graph: GRAPH, secrets: { chr_adela: 'Je upírka.' }, sceneText: { text: '**Marek**: Dobrý večer.', omitted: false } }

describe('buildUpdateMessages', () => {
  it('scéna s linkou: linka a nadřazená, okolí s id, rejstřík, postava hráče, text a shrnutí', () => {
    const current = scene('s12', 12, {
      storylineId: 'stl_sklad',
      characters: ['Marek Sýkora', 'Adéla Novotná', 'Hlídač'],
      aiCharacters: ['Adéla Novotná'],
      location: 'Sklady u lesa',
      summary: 'Marek potkal hlídače.',
    })
    const messages = buildUpdateMessages(material(current, [current, scene('s40', 40)]), input)
    expect(messages[0]).toEqual({ role: 'system', content: 'POKYNY' })
    const user = messages[1].content
    expect(user).toContain('## Dějová linka scény\n- `stl_sklad` **První návštěva skladu**')
    expect(user).toContain('### Nadřazené linky\n- `stl_prace` **Práce od Vectra Logistics**')
    expect(user).toContain('`chr_marek` Marek Sýkora – postava hráče (k lince ji nepřipojuj)')
    expect(user).toContain('- Hlídač (v grafu není)')
    expect(user).toContain('Tajemství:\n  Je upírka.')
    expect(user).toContain('Hlídač je ghúl.')
    expect(messages).toMatchSnapshot()
  })

  it('postava hráče podle příznaku (ne podle 🤖) a obecná věta vazby označená k nahrazení', () => {
    const graph: GraphSnapshot = {
      entities: GRAPH.entities.map(e => (e.id === 'chr_marek' ? { ...e, player: true } : e)),
      links: [...GRAPH.links, { id: 4, fromId: 'stl_sklad', toId: 'chr_martin', note: 'Vystupuje ve scéně „Scéna 11“.', by: 'ai' }],
    }
    const current = scene('s12', 12, { storylineId: 'stl_sklad', characters: ['Marek Sýkora', 'Martin'], aiCharacters: [] })
    const user = buildUpdateMessages(material(current, [current]), { ...input, graph })[1].content
    expect(user).toContain('`chr_marek` Marek Sýkora – postava hráče (k lince ji nepřipojuj)')
    expect(user).toContain('`chr_martin` Martin (další jména: zadavatel) – patří k lince scény (vazba větou o její roli v lince)')
    expect(user).toContain('Vystupuje ve scéně „Scéna 11“. _(obecná věta – nahraď konkrétní)_')
  })

  it('postava, která mluvila a odešla, zůstává mezi postavami scény; na dálku má poznámku', () => {
    const current = scene('s12', 12, { storylineId: 'stl_sklad', characters: ['Marek Sýkora', 'Martin'], aiCharacters: ['Martin'], speakers: ['Adéla Novotná', 'Marek Sýkora'], remoteCharacters: ['Adéla Novotná'] })
    // Bez označené postavy hráče: odebraná postava (ztratila 🤖) se za hráčovu nepovažuje
    const user = buildUpdateMessages(material(current, [current]), input)[1].content
    expect(user).toContain('- `chr_adela` Adéla Novotná – patří k lince scény (vazba větou o její roli v lince) – jen na dálku (telefon, zpráva…), na místě scény fyzicky není – ze scény odešla před jejím koncem')
    expect(user).toContain('- `chr_marek` Marek Sýkora – postava hráče (k lince ji nepřipojuj)')
    const prose = scene('s12', 12, { ...current, mode: 'prose' })
    expect(buildUpdateMessages(material(prose, [prose]), input)[1].content.split('Postavy scény:')[1].split('## ')[0]).not.toContain('Adéla')
  })

  it('starší scéna: značka „stav novější – neměnit“ a upozornění', () => {
    const current = scene('s12', 12, { storylineId: 'stl_sklad', characters: ['Adéla Novotná'], aiCharacters: ['Adéla Novotná'] })
    const user = buildUpdateMessages(material(current, [current, scene('s40', 40)]), input)[1].content
    expect(user).toMatch(/`chr_adela` \*\*Adéla Novotná\*\* \(postava\) – \*\*stav novější – neměnit\*\*/)
    expect(user).toContain('Zpracováváš **starší scénu** – po ní následuje ještě 1 scéna.')
  })

  it('poslední scéna: bez značky novějšího stavu', () => {
    const current = scene('s50', 50, { storylineId: 'stl_sklad', characters: ['Adéla Novotná'], aiCharacters: ['Adéla Novotná'] })
    const user = buildUpdateMessages(material(current, [scene('s40', 40), current]), input)[1].content
    expect(user).not.toContain('stav novější')
    expect(user).not.toContain('starší scénu')
  })

  it('scéna bez linky: věta o tom a okolí postav scény', () => {
    const current = scene('s1', 1, { characters: ['Martin'], aiCharacters: ['Martin'] })
    const user = buildUpdateMessages(material(current, [current]), input)[1].content
    expect(user).toContain('Scéna nepatří do žádné dějové linky.')
    expect(user).toContain('`oth_firma` **Vectra Logistics**')
    expect(user).toContain('## Rejstřík všech entit kampaně')
  })
})

describe('parseUpdateResponse', () => {
  it('platná odpověď v bloku ```json', () => {
    const out = parseUpdateResponse('Tady:\n```json\n{ "changes": [ { "op": "updateState", "id": "chr_adela", "state": "Utekla." }, { "op": "link", "a": "stl_sklad", "b": "new1", "note": "hlídá" } ] }\n```')
    expect(out.dropped).toEqual([])
    expect(out.changes).toEqual([
      { op: 'updateState', id: 'chr_adela', state: 'Utekla.' },
      { op: 'link', a: 'stl_sklad', b: 'new1', note: 'hlídá' },
    ])
  })

  it('neplatné položky zahodí s důvodem, zbytek zachová', () => {
    const out = parseUpdateResponse(
      JSON.stringify({
        changes: [
          { op: 'deleteEntity', id: 'chr_adela' },
          { op: 'updateState', id: 'chr_adela' },
          { op: 'setLocation' },
          { op: 'createEntity', ref: 'new1', kind: 'character', name: 'Hlídač', state: 'Hlídá.' },
        ],
      }),
    )
    expect(out.changes).toEqual([{ op: 'createEntity', ref: 'new1', kind: 'character', name: 'Hlídač', state: 'Hlídá.' }])
    expect(out.dropped.map(d => [d.op, d.reason])).toEqual([
      ['deleteEntity', 'neznámá změna'],
      ['updateState', 'chybí nebo neplatná pole'],
      ['setLocation', 'chybí místo'],
    ])
  })

  it('bez JSON bloku vyhodí', () => {
    expect(() => parseUpdateResponse('Nic se nezměnilo.')).toThrow(/JSON/)
    expect(() => parseUpdateResponse('{"foo": 1}')).toThrow(/changes/)
  })
})

describe('pomocné funkce', () => {
  it('text „neposílat AI“ nejde do přepisu, ale otisk scény jeho přepnutí nezmění', () => {
    const story: StoryEntry[] = [{ id: '1', characterName: null, text: 'Zhaslo světlo.', timestamp: 1 }]
    const table: StoryEntry = { id: '2', characterName: null, text: 'Nehozená možnost', timestamp: 2 }
    expect(sceneTextFromEntries([...story, { ...table, noAi: true }], [], 'Vypravěč')!.text).toBe('**Vypravěč**: Zhaslo světlo.')
    expect(sceneContentFromEntries([...story, { ...table, noAi: true }])).toBe(sceneContentFromEntries([...story, table]))
  })

  it('fillPrompt doplní hodnoty a neznámé značky nechá', () => {
    expect(fillPrompt('{{stateWords}} / {{x}}', { stateWords: 80 })).toBe('80 / {{x}}')
  })

  it('otisk scény se mění s textem i shrnutím', () => {
    const a = sceneSourceHash('text', 'shrnutí')
    expect(sceneSourceHash('text', 'shrnutí ')).toBe(a)
    expect(sceneSourceHash('text2', 'shrnutí')).not.toBe(a)
    expect(sceneSourceHash('text', 'jiné')).not.toBe(a)
  })

  it('přepis pro aktualizaci: mluvčí celým jménem a id, ne přezdívkou', () => {
    const character = (id: string, firstName: string, lastName: string, nickname: string): Character => ({
      id, name: `${firstName} ${lastName}`, firstName, lastName, nickname, image: null, link: null, sceneAddedAt: null, player: false, notes: '',
    })
    const characters = [character('chr_hor', 'Klára', 'Hořková', 'Klára'), character('chr_vrb', 'Klára', 'Vrbová', 'Klára')]
    const entries: StoryEntry[] = [
      { id: '1', characterName: null, text: 'Bar je plný.', timestamp: 1 },
      { id: '2', characterName: 'Klára Hořková', text: 'Ahoj.', timestamp: 2 },
      { id: '3', characterName: 'Klára Vrbová', text: 'Dobrý večer.', timestamp: 3 },
      { id: '4', characterName: 'Neznámý', text: 'Hm.', timestamp: 4 },
    ]
    expect(sceneTextFromEntries(entries, characters, 'Vypravěč')?.text).toBe(
      '**Vypravěč**: Bar je plný.\n\n**Klára Hořková** (`chr_hor`): Ahoj.\n\n**Klára Vrbová** (`chr_vrb`): Dobrý večer.\n\n**Neznámý**: Hm.',
    )
  })

  it('seznam postav scény ukáže přezdívku, liší-li se od jména', () => {
    const current = scene('s12', 12, { storylineId: 'stl_sklad', characters: ['Martin'], aiCharacters: ['Martin'] })
    const characters = [{ id: 'chr_martin', name: 'Martin', firstName: 'Martin', lastName: '', nickname: 'Šéf', image: null, link: null, sceneAddedAt: null, player: false, notes: '' }]
    const user = buildUpdateMessages(material(current, [current]), { ...input, characters })[1].content
    expect(user).toContain('`chr_martin` Martin (přezdívka: Šéf; další jména: zadavatel) –')
  })
})

describe('uzavření linky', () => {
  it('zprávy: linka, nadřazená, uzavřené a rozehrané dílčí linky, shrnutí scén', async () => {
    const { buildCloseMessages, parseCloseResponse } = await import('../server/close.js')
    const graph: GraphSnapshot = {
      entities: [
        ...GRAPH.entities,
        entity('stl_hala', 'storyline', 'Hala', { parentId: 'stl_sklad', status: 'closed', state: 'V hale našel bednu.' }),
        entity('stl_kancl', 'storyline', 'Kancelář', { parentId: 'stl_sklad', state: 'Ještě nevyřešeno.' }),
      ],
      links: [],
    }
    const scenes = [scene('s1', 1, { storylineId: 'stl_sklad', summary: 'Příjezd.' }), scene('s2', 2, { storylineId: 'stl_sklad' })]
    const storyline = graph.entities.find(e => e.id === 'stl_sklad')!
    const messages = buildCloseMessages(material(scenes[1], scenes), { prompt: 'POKYNY', graph, secrets: { stl_sklad: 'Sklad patří upírům.' }, storyline, scenes })
    expect(messages).toMatchSnapshot()
    const user = messages[1].content
    expect(user).toContain('## Nadřazená linka: Práce od Vectra Logistics')
    expect(user).toContain('### Hala\nV hale našel bednu.')
    expect(user).toContain('### 2. Scéna 2\n(scéna nemá shrnutí)')
    expect(parseCloseResponse('```json\n{"summary": "Konec.", "secret": ""}\n```')).toEqual({ summary: 'Konec.' })
    expect(() => parseCloseResponse('{"summary": ""}')).toThrow(/summary/)
  })
})
