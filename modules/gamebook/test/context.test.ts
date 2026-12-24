import { describe, expect, it } from 'vitest'
import type { SceneMeta } from '@solo-rpg/shared'
import { buildPreviousScenes } from '../server/context.js'
import { summaryHash, type NeutralSummary } from '../shared/index.js'

const scene = (order: number, patch: Partial<SceneMeta> = {}): SceneMeta =>
  ({ id: `s${order}`, order, title: `Scéna ${order}`, summary: `Shrnutí ${order}.`, summaryStale: false, adult: false, offStory: false, entryCount: 1, ...patch }) as SceneMeta
const EXPLICIT = 'EXPLICITNÍ podrobnosti.'
const neutral = (of: SceneMeta, text = 'Sblížili se.'): NeutralSummary => ({ text, sourceHash: summaryHash(of.summary) })

const build = (scenes: SceneMeta[], current: SceneMeta, options: { count?: number; neutral?: Record<string, NeutralSummary>; budgetTokens?: number } = {}) =>
  buildPreviousScenes({ detail: { scenes: [...scenes, current] }, scene: current, count: options.count ?? 6, neutral: options.neutral ?? {}, budgetTokens: options.budgetTokens ?? 5000 })
const texts = (result: ReturnType<typeof build>) => result.sections.map(s => s.markdown)

describe('kontext z předchozích scén', () => {
  it('posledních N scén v pořadí příběhu, jen před aktuální', () => {
    const result = build([scene(3), scene(1), scene(2), scene(5)], scene(4, { summary: 'Aktuální.' }), { count: 2 })
    expect(result.sections).toEqual([
      { id: 's2', title: 'Předchozí scéna: Scéna 2', markdown: 'Shrnutí 2.' },
      { id: 's3', title: 'Předchozí scéna: Scéna 3', markdown: 'Shrnutí 3.' },
    ])
    expect(result.sources.map(s => s.entityId)).toEqual(['s2', 's3'])
    expect(result.warnings).toEqual([])
    expect(build([scene(1)], scene(2), { count: 0 }).sections).toEqual([])
  })

  it('scény 🚫 mimo příběh a prázdné scény místo nezabírají', () => {
    const result = build([scene(1), scene(2, { offStory: true }), scene(3, { summary: '', entryCount: 0 })], scene(4), { count: 1 })
    expect(texts(result)).toEqual(['Shrnutí 1.'])
    expect(result.warnings).toEqual([])
  })

  it('varuje před chybějícím a zastaralým shrnutím', () => {
    const result = build([scene(1, { summary: ' ' }), scene(2, { summaryStale: true })], scene(3))
    expect(texts(result)).toEqual(['Shrnutí 2.'])
    expect(result.warnings).toEqual(['Bez shrnutí, AI o nich neví: Scéna 1.', 'Zastaralé shrnutí (scéna se od něj změnila): Scéna 2.'])
  })

  it('přes rozpočet se vynechávají nejstarší', () => {
    const long = 'x'.repeat(350)
    const result = build([scene(1, { summary: long }), scene(2, { summary: long }), scene(3, { summary: long })], scene(4), { budgetTokens: 230 })
    expect(result.sections.map(s => s.id)).toEqual(['s2', 's3'])
    expect(result.warnings).toEqual(['Do rozpočtu kontextu se nevešlo: Scéna 1.'])
  })

  it('scéna 🔞: do 🔞 scény plné shrnutí, do běžné jen neutrální', () => {
    const adult = scene(1, { adult: true, summary: EXPLICIT })
    const known = { s1: neutral(adult) }
    expect(texts(build([adult], scene(2, { adult: true }), { neutral: known }))).toEqual([EXPLICIT])
    expect(texts(build([adult], scene(2), { neutral: known }))).toEqual(['Sblížili se.'])
  })

  it('chybějící nebo zastaralé neutrální shrnutí: scéna se vynechá, explicitní text se neprozradí', () => {
    const adult = scene(1, { adult: true, summary: EXPLICIT })
    const cases: Record<string, NeutralSummary>[] = [{}, { s1: neutral(scene(1, { summary: 'Starší verze.' })) }]
    for (const data of cases) {
      const result = build([adult], scene(2), { neutral: data })
      expect(result.sections).toEqual([])
      expect(JSON.stringify(result)).not.toContain(EXPLICIT)
      expect(result.warnings).toEqual(['Scéna 🔞 bez aktuálního neutrálního shrnutí, do běžné scény se neposílá: Scéna 1.'])
    }
  })

  it('otisk shrnutí nezávisí na okrajových mezerách, na obsahu ano', () => {
    expect(summaryHash(' Děj. \n')).toBe(summaryHash('Děj.'))
    expect(summaryHash('Děj.')).not.toBe(summaryHash('Děj!'))
  })
})
