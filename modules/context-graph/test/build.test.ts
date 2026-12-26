import { describe, expect, it } from 'vitest'
import type { GameDetail, GraphEntity, GraphLink, GraphSnapshot, SceneMeta } from '@solo-rpg/shared'
import { DEFAULT_SETTINGS, type ContextGraphSettings } from '../shared/index.js'
import { buildGraphContext } from '../server/build.js'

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

let linkId = 0
const link = (fromId: string, toId: string, note: string): GraphLink => ({ id: ++linkId, fromId, toId, note, by: 'ai' })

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

/** Lukášův příklad (architektura grafu §3.3) */
const GRAPH: GraphSnapshot = {
  entities: [
    entity('stl_prace', 'storyline', 'Práce od Vectra Logistics', { state: 'Marek dostal zakázku od Vectry.' }),
    entity('stl_sklad', 'storyline', 'První návštěva skladu', { parentId: 'stl_prace', state: 'Marek je poprvé ve skladu.', hasSecret: true }),
    entity('stl_hala', 'storyline', 'Bedna v hale', { parentId: 'stl_sklad', status: 'closed', state: 'Marek našel v hale prázdnou bednu.' }),
    entity('chr_marek', 'character', 'Marek Sýkora', { state: 'Unavený detektiv.' }),
    entity('chr_adela', 'character', 'Adéla Novotná', { state: 'Pracuje v noci.', hasSecret: true }),
    entity('chr_hlidac', 'character', 'Hlídač', { state: 'Hlídá vrata.' }),
    entity('chr_martin', 'character', 'Martin', { state: 'Šéf logistiky.' }),
    entity('chr_julie', 'character', 'Julie', { state: 'Asistentka.' }),
    entity('chr_klara', 'character', 'Klára', { state: 'Markova přítelkyně.' }),
    entity('oth_vectra', 'other', 'Vectra Logistics', { state: 'Dopravní firma.' }),
    entity('loc_sklady', 'location', 'Sklady u lesa', { state: 'Tmavé haly u lesa, plot s ostnatým drátem.' }),
    entity('loc_kancl', 'location', 'Kancelář skladu', { parentId: 'loc_sklady', state: 'Malá kancelář s oknem do haly.' }),
  ],
  links: [
    link('stl_sklad', 'chr_adela', 'v noci pracuje ve skladech'),
    link('stl_sklad', 'chr_hlidac', 'hlídá sklady'),
    link('stl_sklad', 'loc_sklady', 'zde se odehrává vyšetřování'),
    link('stl_sklad', 'loc_kancl', 'Adéla tu sedí'),
    link('stl_prace', 'chr_martin', 'zadal Markovi práci'),
    link('stl_prace', 'chr_julie', 'předala Markovi podklady'),
    link('chr_hlidac', 'oth_vectra', 'noční ostraha'),
    link('chr_martin', 'oth_vectra', 'pracuje pro ni'),
    link('chr_marek', 'chr_klara', 'chodí spolu'),
    link('chr_adela', 'chr_hlidac', 'znají se z nočních směn'),
  ],
}

const SECRETS = { stl_sklad: 'Ve skladu se překládá krev pro upíry.', chr_adela: 'Adéla je ghúl.' }

const SCENES = [
  scene('s1', 1, { storylineId: 'stl_prace', title: 'Zadání', summary: 'Martin zadal Markovi práci.', location: 'Kancelář skladu', characters: ['Marek Sýkora', 'Julie'], aiCharacters: ['Julie'] }),
  scene('s2', 2, { storylineId: 'stl_sklad', title: 'Příjezd', summary: 'Marek přijel ke skladům.', location: 'Kancelář skladu', characters: ['Marek Sýkora', 'Julie'], aiCharacters: ['Julie'] }),
  scene('s3', 3, { storylineId: 'stl_sklad', title: 'Hala', summary: '', location: 'Sklady u lesa' }),
  scene('s4', 4, { storylineId: 'stl_sklad', title: 'Noc ve skladu', location: 'Kancelář skladu', characters: ['Marek Sýkora', 'Adéla Novotná'], aiCharacters: ['Adéla Novotná'] }),
]

const detail = { scenes: SCENES } as unknown as GameDetail
const run = (current: SceneMeta, opts: { settings?: Partial<ContextGraphSettings>; budget?: number; graph?: GraphSnapshot; scenes?: SceneMeta[] } = {}) =>
  buildGraphContext({
    graph: opts.graph ?? GRAPH,
    secrets: SECRETS,
    detail: opts.scenes ? ({ scenes: opts.scenes } as unknown as GameDetail) : detail,
    scene: current,
    settings: { ...DEFAULT_SETTINGS, ...opts.settings },
    budgetTokens: opts.budget ?? 4000,
  })
const md = (ctx: ReturnType<typeof run>) => ctx.sections.map(s => `### ${s.title}\n${s.markdown}`).join('\n')

describe('buildGraphContext', () => {
  it('Lukášův příklad: linka, Adéla, hlídač, sklady, kancelář s nadřazeným místem, Martin a Julie zkráceně', () => {
    const ctx = run(SCENES[3])
    const text = md(ctx)
    expect(ctx.sections.map(s => s.id)).toEqual(['storyline', 'parents', 'related', 'wider', 'scene-cast', 'recent-scenes', 'secrets'])
    expect(text).toContain('### Dějová linka: První návštěva skladu\nMarek je poprvé ve skladu.')
    expect(text).toContain('- **Adéla Novotná** (postava) – v noci pracuje ve skladech. Stav: Pracuje v noci.')
    expect(text).toContain('- **Hlídač** (postava) – hlídá sklady.')
    expect(text).toContain('- **Kancelář skladu** (místo) – Adéla tu sedí. Stav: Malá kancelář s oknem do haly.\n  - Je součástí: **Sklady u lesa**.')
    expect(text).toContain('  - Martin (postava) – zadal Markovi práci')
    expect(text).toContain('  - Julie (postava) – předala Markovi podklady')
    expect(text).not.toContain('Šéf logistiky') // nadřazená linka jen zkráceně
    expect(text).toContain('- **Vectra Logistics** (ostatní) – přes Hlídač: noční ostraha.')
    expect(text).toContain('- Julie – 2 scény na tomto místě, naposledy před 2 scénami.')
    expect(text).toContain('- Uzavřená dílčí linka **Bedna v hale**: Marek našel v hale prázdnou bednu.')
    expect(text).toContain('- **Příjezd**: Marek přijel ke skladům.')
    expect(ctx.sources).toContainEqual({ kind: 'scene-summary', entityId: 's2', label: 'scéna: Příjezd' })
    expect(ctx.warnings).toEqual(['1 scéna linky nemá shrnutí: Hala.'])
    expect(ctx).toMatchSnapshot()
  })

  it('výskyt na místě: počítá se i odebraná postava, která mluvila; kdo byl jen na dálku, ne', () => {
    const [s1, s2, s3, s4] = SCENES
    const left = { ...s2, characters: ['Marek Sýkora'], speakers: ['Julie'] }
    expect(md(run(s4, { scenes: [s1, left, s3, s4] }))).toContain('- Julie – 2 scény na tomto místě')
    expect(md(run(s4, { scenes: [s1, { ...left, remoteCharacters: ['Julie'] }, s3, s4] }))).toContain('- Julie – 1 scéna na tomto místě')
    const calling = { ...s4, remoteCharacters: ['Adéla Novotná'] }
    expect(md(run(calling, { scenes: [s1, s2, s3, calling] }))).toContain('- **Adéla Novotná** (postava – jen na dálku')
  })

  it('scéna bez linky: jen postavy a místo, varování', () => {
    const ctx = run(scene('s5', 5, { location: 'Sklady u lesa', characters: ['Marek Sýkora', 'Hlídač'], aiCharacters: ['Hlídač'] }))
    expect(ctx.sections.map(s => s.id)).toEqual(['scene-cast'])
    expect(md(ctx)).toContain('- **Marek Sýkora** (postava hráče). Stav: Unavený detektiv.')
    expect(ctx.warnings?.[0]).toMatch(/nepatří do žádné dějové linky/)
    expect(ctx.secret).toBeUndefined()
  })

  describe('nová linka a případ', () => {
    const day2 = (parentId: string | null) => ({ ...GRAPH, entities: [...GRAPH.entities, entity('stl_den2', 'storyline', 'Druhý den', { parentId })] })
    const s5 = scene('s5', 5, { storylineId: 'stl_den2', characters: ['Marek Sýkora', 'Adéla Novotná'], aiCharacters: ['Adéla Novotná'] })
    const scenes = [...SCENES.slice(0, 3), { ...SCENES[3], summary: 'Marek našel pět mrtvých.' }, s5]

    it('linka pod případem zná stav, tajemství i poslední scény sousední linky', () => {
      const ctx = run(s5, { graph: day2('stl_prace'), scenes })
      const lines = ctx.sections.find(s => s.id === 'case-lines')!
      expect(lines.title).toBe('Další linky téhož případu')
      expect(lines.markdown).toContain('- **První návštěva skladu**. Stav: Marek je poprvé ve skladu.')
      expect(lines.markdown).toContain('  - Hlídač (postava) – hlídá sklady')
      expect(ctx.sections.find(s => s.id === 'secrets')!.markdown).toContain('Ve skladu se překládá krev pro upíry.')
      expect(ctx.sections.find(s => s.id === 'recent-scenes')!.markdown).toBe(
        '- **Zadání** (linka Práce od Vectra Logistics): Martin zadal Markovi práci.\n' +
        '- **Příjezd** (linka První návštěva skladu): Marek přijel ke skladům.\n' +
        '- **Noc ve skladu** (linka První návštěva skladu): Marek našel pět mrtvých.',
      )
    })

    it('přednost mají scény vlastní linky; z uzavřené sousední linky jde jen její stav', () => {
      const own = scene('s4b', 4.5, { storylineId: 'stl_den2', title: 'Ráno', summary: 'Marek vstal.' })
      const one = run(s5, { graph: day2('stl_prace'), scenes: [...scenes, own], settings: { sceneSummaries: 1 } })
      expect(one.sections.find(s => s.id === 'recent-scenes')!.markdown).toBe('- **Ráno**: Marek vstal.')
      const graph = day2('stl_prace')
      const closed = { ...graph, entities: graph.entities.map(e => (e.id === 'stl_sklad' ? { ...e, status: 'closed' as const } : e)) }
      const text = md(run(s5, { graph: closed, scenes }))
      expect(text).toContain('- **První návštěva skladu**. Stav: Marek je poprvé ve skladu.')
      expect(text).not.toContain('Marek našel pět mrtvých.')
    })

    it('samostatná linka nedostane z cizího případu nic, jen varování', () => {
      const ctx = run(s5, { graph: day2(null), scenes })
      expect(ctx.sections.map(s => s.id)).toEqual(['storyline', 'scene-cast', 'secrets'])
      expect(ctx.sections.find(s => s.id === 'secrets')!.markdown).toBe('- **Adéla Novotná**: Adéla je ghúl.')
      expect(ctx.warnings).toEqual([expect.stringMatching(/Linka „Druhý den“ na nic nenavazuje/)])
    })
  })

  it('hráčská postava se nerozbaluje; uzel nad prahem se vypíše, ale nerozbalí', () => {
    // Marek připojený k lince: Klára (jeho sousedka) se do kontextu nedostane
    const graph = { ...GRAPH, links: [...GRAPH.links, link('stl_sklad', 'chr_marek', 'vyšetřuje sklady')] }
    const withPlayer = md(run(SCENES[3], { graph }))
    expect(withPlayer).toContain('**Marek Sýkora** (postava) – vyšetřuje sklady')
    expect(withPlayer).not.toContain('Klára')
    // Práh 1: hlídač má 3 vazby → vypíše se, Vectra (jeho soused) ne
    const hub = run(SCENES[3], { settings: { hubThreshold: 1 } })
    expect(md(hub)).toContain('**Hlídač**')
    expect(md(hub)).not.toContain('**Vectra Logistics** (ostatní)')
  })

  it('malý rozpočet: ořez od nejméně důležitého, varování co vypadlo', () => {
    const ctx = run(SCENES[3], { budget: 120 })
    const ids = ctx.sections.map(s => s.id)
    expect(ids).toContain('storyline')
    expect(ids).not.toContain('wider')
    expect(ids).not.toContain('parents')
    expect(ctx.warnings?.some(w => w.startsWith('Do rozpočtu kontextu se nevešlo:') && w.includes('Širší okolí'))).toBe(true)
    const tokens = ctx.sections.reduce((sum, s) => sum + Math.ceil((s.title.length + s.markdown.length) / 3.5), 0)
    expect(tokens).toBeLessThanOrEqual(140)
  })

  it('tajemství zahrnutých entit → sekce a secret: true; includeSecrets: false → bez nich', () => {
    const ctx = run(SCENES[3])
    const secrets = ctx.sections.find(s => s.id === 'secrets')!
    expect(secrets.markdown).toContain('- **První návštěva skladu**: Ve skladu se překládá krev pro upíry.')
    expect(secrets.markdown).toContain('- **Adéla Novotná**: Adéla je ghúl.')
    expect(ctx.secret).toBe(true)
    const off = run(SCENES[3], { settings: { includeSecrets: false } })
    expect(off.sections.some(s => s.id === 'secrets')).toBe(false)
    expect(off.secret).toBeUndefined()
    expect(md(off)).not.toContain('ghúl')
  })

  it('aktuální scéna se jako zdroj nepoužívá; pozdější scény také ne', () => {
    const ctx = run(SCENES[1])
    expect(ctx.sources.some(s => s.entityId === 's2' || s.entityId === 's3')).toBe(false)
    expect(ctx.sections.find(s => s.id === 'recent-scenes')?.markdown ?? '').not.toContain('Příjezd')
  })

  it('víceřádkové shrnutí zůstane odsazené pod scénou', () => {
    const scenes = [scene('s1', 1, { storylineId: 'stl_sklad', title: 'Rampa', summary: 'Bedna zmizela.\n\n**Klíčové body**\n- kurýr lhal' }), SCENES[3]]
    const ctx = buildGraphContext({ graph: GRAPH, secrets: {}, detail: { scenes } as unknown as GameDetail, scene: SCENES[3], settings: DEFAULT_SETTINGS, budgetTokens: 4000 })
    expect(ctx.sections.find(s => s.id === 'recent-scenes')!.markdown).toContain('- **Rampa**:\n  Bedna zmizela.\n  **Klíčové body**\n  - kurýr lhal')
  })

  it('zastaralé shrnutí ve varováních; počet scén podle nastavení', () => {
    const scenes = [...SCENES.slice(0, 3), scene('s3b', 3.5, { storylineId: 'stl_sklad', title: 'Zastaralá', summary: 'Staré.', summaryStale: true }), SCENES[3]]
    const ctx = buildGraphContext({ graph: GRAPH, secrets: {}, detail: { scenes } as unknown as GameDetail, scene: SCENES[3], settings: { ...DEFAULT_SETTINGS, sceneSummaries: 1 }, budgetTokens: 4000 })
    expect(ctx.warnings).toEqual(['Zastaralé shrnutí (scéna se od shrnutí změnila): Zastaralá.'])
    const recent = ctx.sections.find(s => s.id === 'recent-scenes')!.markdown
    expect(recent).toContain('Zastaralá')
    expect(recent).not.toContain('Příjezd')
  })
})
