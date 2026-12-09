import { describe, expect, it } from 'vitest'
import { isDefaultSceneTitle, proseLeadingHeading } from '@solo-rpg/shared'
import { parseSummaryReply, uniqueSceneTitle } from '../src/ai/sceneSummary.js'

describe('parseSummaryReply', () => {
  it('oddělí shrnutí a JSON blok s názvem scény (i bez značky json)', () => {
    const raw = ['Klára našla dopis.', '', '**Klíčové body**', '- dopis', '', '```json', '{"title": "Dopis"}', '```'].join('\n')
    expect(parseSummaryReply(raw)).toEqual({ summary: 'Klára našla dopis.\n\n**Klíčové body**\n- dopis', title: 'Dopis' })
    expect(parseSummaryReply('Shrnutí.\n\n```\n{}\n```')).toEqual({ summary: 'Shrnutí.', title: null })
  })

  it('bez bloku nebo s rozbitým JSON vrátí shrnutí a žádný název', () => {
    expect(parseSummaryReply('Jen text bez bloku.')).toEqual({ summary: 'Jen text bez bloku.', title: null })
    expect(parseSummaryReply('Text.\n```json\n{"title": }\n```')).toEqual({ summary: 'Text.', title: null })
  })

  it('název scény z bloku uklidí; výchozí „Scéna N“ zahodí; starý klíč quests nevadí', () => {
    const reply = (title: string) => `Shrnutí.\n\n\`\`\`json\n{"title": ${JSON.stringify(title)}, "quests": [{"title": "Q", "description": "d"}]}\n\`\`\``
    expect(parseSummaryReply(reply('  „Přepadení u brodu“ '))).toEqual({ summary: 'Shrnutí.', title: 'Přepadení u brodu' })
    expect(parseSummaryReply(reply('Scéna 4')).title).toBeNull()
    expect(parseSummaryReply(reply('x'.repeat(150))).title).toHaveLength(100)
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
