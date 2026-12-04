import { describe, expect, it } from 'vitest'
import { isDefaultSceneTitle, proseLeadingHeading, type Quest } from '@solo-rpg/shared'
import { formatExistingQuests, parseSummaryReply, uniqueSceneTitle } from '../src/ai/sceneSummary.js'

const quest = (title: string, description = ''): Quest => ({
  id: title, title, type: 'side', status: 'active', objectives: [], questGiver: null, parentQuest: null, rewards: [],
  characters: [], threads: [], factions: [], locations: [], description, outcome: '', notes: '', createdAt: 0, updatedAt: 0,
})

describe('parseSummaryReply', () => {
  it('oddělí shrnutí a JSON blok s questy, duplicitní názvy vyhodí', () => {
    const raw = [
      'Klára našla dopis.',
      '',
      '**Klíčové body**',
      '- dopis',
      '',
      '```json',
      '{"quests": [{"title": "Najít autora dopisu", "description": "Kdo dopis napsal?"}, {"title": "pomsta za otce", "description": "dup"}, {"title": "Najít autora dopisu", "description": "dup 2"}]}',
      '```',
    ].join('\n')
    const { summary, quests } = parseSummaryReply(raw, [quest('Pomsta za otce')])
    expect(summary).toBe('Klára našla dopis.\n\n**Klíčové body**\n- dopis')
    expect(quests).toEqual([{ title: 'Najít autora dopisu', description: 'Kdo dopis napsal?' }])
  })

  it('prázdný seznam i blok bez značky json', () => {
    expect(parseSummaryReply('Shrnutí.\n\n```\n{"quests": []}\n```', [])).toEqual({ summary: 'Shrnutí.', quests: [], title: null })
  })

  it('bez bloku nebo s rozbitým JSON vrátí shrnutí a žádné questy', () => {
    expect(parseSummaryReply('Jen text bez bloku.', [])).toEqual({ summary: 'Jen text bez bloku.', quests: [], title: null })
    expect(parseSummaryReply('Text.\n```json\n{"quests": [}\n```', [])).toEqual({ summary: 'Text.', quests: [], title: null })
  })

  it('vytáhne z JSON bloku navržený název scény (uklizený; výchozí „Scéna N“ zahodí)', () => {
    const reply = (title: string) => `Shrnutí.\n\n\`\`\`json\n{"title": ${JSON.stringify(title)}, "quests": [{"title": "Q", "description": "d"}]}\n\`\`\``
    expect(parseSummaryReply(reply('  „Přepadení u brodu“ '), [])).toEqual({ summary: 'Shrnutí.', quests: [{ title: 'Q', description: 'd' }], title: 'Přepadení u brodu' })
    expect(parseSummaryReply(reply('Scéna 4'), []).title).toBeNull()
    expect(parseSummaryReply(reply('x'.repeat(150)), []).title).toHaveLength(100)
  })

  it('formatExistingQuests vypíše název, stav a první řádek popisu', () => {
    expect(formatExistingQuests([])).toContain('(zatím žádné)')
    const text = formatExistingQuests([quest('Pomsta', '\nNajít vraha.\nDruhý řádek.')])
    expect(text).toContain('- Pomsta [active] – Najít vraha.')
    expect(text).not.toContain('Druhý řádek')
  })
})

describe('název scény ke shrnutí', () => {
  const p = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] })
  const h = (level: number, ...parts: string[]) => ({ type: 'heading', attrs: { level }, content: parts.map(text => ({ type: 'text', text, marks: [{ type: 'bold' }] })) })

  it('isDefaultSceneTitle pozná jen „Scéna N“', () => {
    expect(isDefaultSceneTitle('Scéna 12')).toBe(true)
    expect(isDefaultSceneTitle(' scéna  3 ')).toBe(true)
    expect(isDefaultSceneTitle('Scéna 3: Útěk')).toBe(false)
    expect(isDefaultSceneTitle('Scéna')).toBe(false)
  })

  it('proseLeadingHeading vezme H1, jen když je prvním textem (obrázky, zvuky a prázdné odstavce přeskočí)', () => {
    const lead = [{ type: 'image', attrs: { src: 'a.png' } }, { type: 'audio', attrs: { src: 's.mp3' } }, { type: 'paragraph' }, p('  ')]
    expect(proseLeadingHeading({ type: 'doc', content: [...lead, h(1, 'Noc ', 'v přístavu'), p('Text')] })).toBe('Noc v přístavu')
    expect(proseLeadingHeading({ type: 'doc', content: [p('Úvod'), h(1, 'Nadpis')] })).toBeNull()
    expect(proseLeadingHeading({ type: 'doc', content: [h(2, 'Podnadpis'), p('Text')] })).toBeNull()
    expect(proseLeadingHeading({ type: 'doc', content: [h(1, 'Scéna 5')] })).toBeNull()
    expect(proseLeadingHeading({ type: 'doc', content: [] })).toBeNull()
    expect(proseLeadingHeading(null)).toBeNull()
  })

  it('uniqueSceneTitle při shodě s jinou scénou přidá pořadí', () => {
    expect(uniqueSceneTitle('Útěk', ['Příjezd'])).toBe('Útěk')
    expect(uniqueSceneTitle('Útěk', ['útěk', 'Útěk (2)'])).toBe('Útěk (3)')
    expect(uniqueSceneTitle('x'.repeat(100), ['x'.repeat(100)])).toBe(`${'x'.repeat(96)} (2)`)
  })
})
