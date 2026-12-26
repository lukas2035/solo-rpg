import { describe, expect, it } from 'vitest'
import type { StoryEntry } from '@solo-rpg/shared'
import { parseEntries, renameNarratorAlias, serializeEntries } from '../src/vault/sceneMarkdown.js'

const known = { characters: ['Julia Kreuzová', 'Julia'], narrators: ['Kronikář'] }

describe('sceneMarkdown – značky AI, pozadí a staré pokyny pro AI', () => {
  it('round-trip zachová příznak ai', () => {
    const entries: StoryEntry[] = [
      { id: '1', characterName: 'Julia Kreuzová', text: 'Ahoj.', timestamp: 1 },
      { id: '3', characterName: null, narratorName: 'Kronikář', text: 'Dveře se otevřou.', timestamp: 3, ai: true },
    ]
    const md = serializeEntries(entries, new Map([['Julia Kreuzová', 'Julia']]))
    expect(md).toContain('<!-- entry id="3" ts="3" ai="1" -->')

    const parsed = parseEntries(md, known)
    expect(parsed).toHaveLength(2)
    expect(parsed[0]).toMatchObject({ id: '1', characterName: 'Julia Kreuzová', ai: undefined })
    expect(parsed[1]).toMatchObject({ id: '3', narratorName: 'Kronikář', ai: true })
  })

  it('round-trip zachová příznak „neposílat AI“', () => {
    const md = serializeEntries([{ id: '1', characterName: null, narratorName: 'Kronikář', text: 'Tabulka možností.', timestamp: 1, ai: true, noAi: true }])
    expect(md).toContain('ai="1" noai="1"')
    expect(parseEntries(md, known)[0]).toMatchObject({ ai: true, noAi: true })
  })

  it('starý pokyn pro AI (kind=prompt) se při čtení zahodí celý, i s tučnými hlavičkami uvnitř', () => {
    const md = [
      '<!-- entry id="1" ts="1" -->\n**[[Julia Kreuzová|Julia]]**: Ahoj.',
      '<!-- entry id="2" ts="2" kind="prompt" -->\n**Prompt AI**:\n**Kronikář**: ať řekne něco temného\n\n- jen náznak',
      '<!-- entry id="3" ts="3" ai="1" prompt="2" -->\n**[[Kronikář]]**: Dveře se otevřou.',
    ].join('\n\n')
    const parsed = parseEntries(md, known)
    expect(parsed.map(e => e.id)).toEqual(['1', '3'])
    expect(parsed[1]).toMatchObject({ narratorName: 'Kronikář', text: 'Dveře se otevřou.', ai: true })
    expect('promptId' in parsed[1]).toBe(false)
  })

  it('změna pozadí (kind=background): text je odkaz na obrázek, záznam se nedělí a nemá mluvčího', () => {
    const entries: StoryEntry[] = [
      { id: '1', characterName: 'Julia Kreuzová', text: 'Jdeme dovnitř.', timestamp: 1 },
      { id: '2', characterName: null, narratorName: null, text: 'backgrounds/Sklep – pozadí 1.png', timestamp: 2, kind: 'background' },
      { id: '3', characterName: null, narratorName: 'Kronikář', text: 'Ve sklepě je tma.', timestamp: 3 },
    ]
    const md = serializeEntries(entries)
    expect(md).toContain('<!-- entry id="2" ts="2" kind="background" -->\n**Pozadí**: backgrounds/Sklep – pozadí 1.png')
    const parsed = parseEntries(md, known)
    expect(parsed.map(e => e.kind)).toEqual([undefined, 'background', undefined])
    expect(parsed[1]).toEqual({ id: '2', timestamp: 2, characterName: null, narratorName: null, text: 'backgrounds/Sklep – pozadí 1.png', kind: 'background' })
    expect(parsed[2]).toMatchObject({ narratorName: 'Kronikář', text: 'Ve sklepě je tma.' })
  })
})

describe('sceneMarkdown – název vypravěče kampaně', () => {
  const entries: StoryEntry[] = [
    { id: '1', characterName: null, narratorName: 'Kronikář', text: 'Prší.', timestamp: 1 },
    { id: '2', characterName: null, narratorName: null, text: 'Bez souboru.', timestamp: 2 },
    { id: '3', characterName: 'Julia Kreuzová', text: 'Ahoj.', timestamp: 3 },
  ]

  it('vypravěč se zapíše pod názvem kampaně (alias wikilinku) a konkrétní vypravěč se při čtení zachová', () => {
    const md = serializeEntries(entries, new Map([['Julia Kreuzová', 'Julia']]), 'Storyteller')
    expect(md).toContain('**[[Kronikář|Storyteller]]**: Prší.')
    expect(md).toContain('**Storyteller**: Bez souboru.')

    const parsed = parseEntries(md, { ...known, narratorAlias: 'Storyteller' })
    expect(parsed).toHaveLength(3)
    expect(parsed[0]).toMatchObject({ characterName: null, narratorName: 'Kronikář', text: 'Prší.' })
    expect(parsed[1]).toMatchObject({ characterName: null, text: 'Bez souboru.' })
    expect(parsed[1].narratorName ?? null).toBeNull()
    expect(parsed[2]).toMatchObject({ characterName: 'Julia Kreuzová' })
  })

  it('změna názvu kampaně přepíše hlavičky vypravěčů, text a postavy nechá', () => {
    const md = serializeEntries(entries, new Map([['Julia Kreuzová', 'Julia']]), 'Storyteller')
    const renamed = renameNarratorAlias(md, ['Kronikář'], 'Storyteller', 'DM')
    expect(renamed).toContain('**[[Kronikář|DM]]**: Prší.')
    expect(renamed).toContain('**DM**: Bez souboru.')
    expect(renamed).toContain('**[[Julia Kreuzová|Julia]]**: Ahoj.')
    expect(renameNarratorAlias(renamed!, ['Kronikář'], 'DM', 'DM')).toBeNull()
  })
})
