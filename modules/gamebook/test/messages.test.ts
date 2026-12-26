import { describe, expect, it } from 'vitest'
import type { GenerationMaterial } from '@solo-rpg/module-sdk/server'
import type { GraphSnapshot, ProseDoc } from '@solo-rpg/shared'
import { buildTurnMessages, proseText, sceneText, type TurnMessagesInput } from '../server/messages.js'
import { DEFAULT_SETTINGS, type Decision } from '../shared/index.js'

const paragraph = (text: string) => ({ type: 'paragraph', content: text ? [{ type: 'text', text }] : [] })
const doc = (...texts: string[]) => ({ type: 'doc', content: texts.map(paragraph) }) as unknown as ProseDoc

const material = (patch: { scene?: object; blocks?: object } = {}) =>
  ({
    scene: {
      id: 'scn_1', title: 'Večeře', location: 'Restaurace', description: 'Jednání o smlouvě.', adult: false,
      characters: ['Klára Nová', 'Josef Malý', 'Neznámý'], aiCharacters: ['Josef Malý'], remoteCharacters: [], ...patch.scene,
    },
    detail: {
      setup: {
        characters: [
          { id: 'chr_1', name: 'Klára Nová', nickname: 'Klára', notes: 'Obchodnice.', player: true },
          { id: 'chr_2', name: 'Josef Malý', nickname: 'Josef Malý', notes: '', player: false },
        ],
      },
      locations: [{ title: 'Restaurace', state: 'Poloprázdná.' }],
    },
    briefMarkdown: '## Zadání kampaně\nIntriky.',
    sceneBriefMarkdown: '## Zadání scény\nZískat podpis.',
    contextMarkdown: '## Souvislosti z kampaně\n### Minule\nPotkali se.',
    memoryMarkdown: '',
    ...patch.blocks,
  }) as unknown as GenerationMaterial

const graph = {
  entities: [
    { id: 'chr_1', kind: 'character', name: 'Klára Nová', player: true },
    { id: 'chr_2', kind: 'character', name: 'Josef Malý', player: false },
  ],
  links: [],
} as unknown as GraphSnapshot

const decision = (patch: Partial<Decision> = {}): Decision => ({ choiceId: 'c1', text: 'Skočit partnerovi do řeči.', difficulty: 'hard', chance: 43, roll: 77, success: false, ...patch })
const input = (patch: Partial<TurnMessagesInput> = {}): TurnMessagesInput => ({
  system: 'SYSTÉM', settings: DEFAULT_SETTINGS, graph, sceneText: { text: 'Partner mluví.', omitted: false }, pastDecisions: [],
  task: { kind: 'continue', decision: decision(), instruction: '' }, ...patch,
})
const build = (patch: Partial<TurnMessagesInput> = {}, from = material()) => buildTurnMessages(from, input(patch))

describe('zprávy pro AI', () => {
  it('pokračování po neúspěchu', () => {
    expect(build()).toMatchSnapshot()
  })

  it('začátek prázdné scény', () => {
    expect(build({ sceneText: null, task: { kind: 'opening', instruction: '' } })[1].content).toMatchSnapshot()
  })

  it('jen varianty: co hráč nechce, bez poslední volby', () => {
    const user = build({ task: { kind: 'choices', replaced: [{ id: 'c1', text: 'Odejít.', difficulty: 'easy' }] } })[1].content
    expect(user).toContain('Text příběhu tentokrát nepiš.')
    expect(user).toContain('- [snadná] Odejít.')
    expect(user).not.toContain('Hráč zvolil')
  })

  it('číslo hodu, šance ani procenta se neposílají', () => {
    const all = build({ sceneText: { text: 'Konec.', omitted: true }, pastDecisions: [decision(), decision({ success: true, roll: 12 })] }).map(m => m.content).join('\n')
    expect(all).not.toMatch(/\b(?:43|77|12)\b|%/)
    expect(all).toContain('- Skočit partnerovi do řeči. → neúspěch\n- Skočit partnerovi do řeči. → úspěch')
  })

  it('výsledek: úspěch, neúspěch, bez hodu', () => {
    const result = (d: Decision) => build({ task: { kind: 'continue', decision: d, instruction: '' } })[1].content.match(/Výsledek: .*/)?.[0]
    expect(result(decision())).toBe('Výsledek: NEÚSPĚCH')
    expect(result(decision({ success: true }))).toBe('Výsledek: ÚSPĚCH')
    expect(result(decision({ difficulty: 'none', chance: null, roll: null, success: null }))).toBe('Výsledek: bez hodu')
  })

  it('dřívější volby jen u oříznutého textu, nejvýš 30', () => {
    const past = Array.from({ length: 40 }, (_, i) => decision({ text: `Volba č. ${i}.` }))
    expect(build({ pastDecisions: past })[1].content).not.toContain('Dřívější volby')
    const cut = build({ pastDecisions: past, sceneText: { text: 'Konec.', omitted: true } })[1].content
    expect(cut.match(/Volba č\./g)).toHaveLength(30)
    expect(cut).toContain('Volba č. 39.')
    expect(cut).toContain('(začátek vynechán)')
  })

  it('nastavení: počet, riziko, délka, doplňky a doplněk jen pro 🔞', () => {
    const settings = { ...DEFAULT_SETTINGS, choiceCount: 3 as const, risk: 'often' as const, length: 'short' as const, extraPrompt: 'Víc humoru.', adultPrompt: 'Otevřeně.' }
    const plain = build({ settings })[0].content
    expect(plain).toContain('přesně 3 varianty')
    expect(plain).toContain('nabízej často')
    expect(plain).toContain('80–150 slov')
    expect(plain).toContain('## Doplněk promptu\nVíc humoru.')
    expect(plain).not.toContain('Otevřeně.')
    expect(build({ settings }, material({ scene: { adult: true } }))[0].content).toContain('Otevřeně.')
  })

  it('pokyn hráče k jednomu tahu', () => {
    expect(build({ task: { kind: 'continue', decision: decision(), instruction: ' Víc dialogů. ' } })[1].content).toContain('(má přednost):\nVíc dialogů.')
  })
})

describe('text scény', () => {
  it('bez obrázků a prázdných odstavců; prázdný dokument = null', () => {
    const withImage = { type: 'doc', content: [paragraph('A'), { type: 'image', attrs: { src: 'x.png' } }, paragraph(''), paragraph(''), { type: 'paragraph', content: [{ type: 'text', text: 'B' }, { type: 'image', attrs: { src: 'y.png', alt: 'y' } }] }] } as unknown as ProseDoc
    expect(proseText(withImage)).toBe('A\n\nB')
    expect(sceneText(null, 100)).toBeNull()
    expect(sceneText(doc('', ''), 100)).toBeNull()
  })

  it('ořez od začátku na odstavci', () => {
    const cut = sceneText(doc('a'.repeat(350), 'b'.repeat(350), 'c'.repeat(350)), 210)
    expect(cut).toEqual({ text: `${'b'.repeat(350)}\n\n${'c'.repeat(350)}`, omitted: true })
    expect(sceneText(doc('krátký'), 210)).toEqual({ text: 'krátký', omitted: false })
  })

  it('jediný odstavec delší než rozpočet se zkrátí zepředu, nezmizí', () => {
    const cut = sceneText(doc(`${'x'.repeat(1000)}KONEC`), 100)!
    expect(cut.omitted).toBe(true)
    expect(cut.text.endsWith('KONEC')).toBe(true)
    expect(cut.text.length).toBeLessThanOrEqual(351)
  })
})
