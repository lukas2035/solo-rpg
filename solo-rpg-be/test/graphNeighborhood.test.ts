import { describe, expect, it } from 'vitest'
import type { GraphEntity, GraphLink, GraphSnapshot } from '@solo-rpg/shared'
import { graphNeighborhood } from '@solo-rpg/module-sdk'

/** Okolí v grafu (module-sdk) nad falešným snímkem – bez DB */
const entity = (id: string, kind: GraphEntity['kind'] = 'character'): GraphEntity => ({
  id,
  kind,
  name: id,
  aliases: [],
  state: '',
  stateSceneId: null,
  notes: '',
  hasSecret: false,
  image: null,
  createdAt: 0,
  updatedAt: 0,
})
let linkId = 0
const link = (fromId: string, toId: string): GraphLink => ({ id: ++linkId, fromId, toId, note: `${fromId}–${toId}`, by: 'player' })

// linka – zadavatel – firma – účetní; linka – hlídač; hráč napojený na linku i na všechny ostatní
const snapshot: GraphSnapshot = {
  entities: ['linka', 'zadavatel', 'firma', 'ucetni', 'hlidac', 'hrac', 'cizi1', 'cizi2', 'cizi3'].map(id => entity(id, id === 'linka' ? 'storyline' : 'character')),
  links: [
    link('linka', 'zadavatel'),
    link('zadavatel', 'firma'),
    link('firma', 'ucetni'),
    link('hlidac', 'linka'),
    link('linka', 'hrac'),
    link('hrac', 'cizi1'),
    link('hrac', 'cizi2'),
    link('hrac', 'cizi3'),
    link('zadavatel', 'hlidac'),
  ],
}
const ids = (n: ReturnType<typeof graphNeighborhood>, step?: number) => n.entries.filter(e => step === undefined || e.step === step).map(e => e.entity.id)

describe('graphNeighborhood', () => {
  it('hloubka: krok 0 jsou výchozí body, další kroky po vazbách; vazby jen mezi entitami okolí', () => {
    expect(ids(graphNeighborhood(snapshot, ['linka'], { depth: 0 }))).toEqual(['linka'])
    const one = graphNeighborhood(snapshot, ['linka'], { depth: 1 })
    expect(ids(one, 1)).toEqual(['zadavatel', 'hlidac', 'hrac'])
    expect(one.links.map(l => `${l.fromId}-${l.toId}`).sort()).toEqual(['hlidac-linka', 'linka-hrac', 'linka-zadavatel', 'zadavatel-hlidac'])
    const two = graphNeighborhood(snapshot, ['linka'], { depth: 2 })
    expect(ids(two, 2)).toEqual(['firma', 'cizi1', 'cizi2', 'cizi3'])
    expect(ids(graphNeighborhood(snapshot, ['linka'], { depth: 3 }), 3)).toEqual(['ucetni'])
  })

  it('přes hodně propojený uzel se nerozbaluje; výchozí bod se rozbalí vždy', () => {
    const n = graphNeighborhood(snapshot, ['linka'], { depth: 2, hubThreshold: 3 })
    expect(ids(n, 2)).toEqual(['firma'])
    const hrac = n.entries.find(e => e.entity.id === 'hrac')!
    expect(hrac).toMatchObject({ step: 1, degree: 4, expanded: false })
    // linka má 3 vazby (= práh), jako výchozí bod by se rozbalila i nad ním
    expect(ids(graphNeighborhood(snapshot, ['linka'], { depth: 1, hubThreshold: 1 }), 1)).toEqual(['zadavatel', 'hlidac', 'hrac'])
  })

  it('noExpandIds: entita se do okolí dostane, ale nerozbalí se – ani jako výchozí bod', () => {
    const n = graphNeighborhood(snapshot, ['linka', 'hrac'], { depth: 2, noExpandIds: ['hrac'] })
    expect(ids(n, 0)).toEqual(['linka', 'hrac'])
    expect(ids(n)).not.toContain('cizi1')
    expect(n.entries.find(e => e.entity.id === 'hrac')?.expanded).toBe(false)
  })

  it('víc cest do téhož kroku se pamatuje; neexistující výchozí bod se přeskočí', () => {
    const n = graphNeighborhood(snapshot, ['zadavatel', 'neni'], { depth: 2 })
    expect(ids(n, 0)).toEqual(['zadavatel'])
    // hlídač je sousedem zadavatele (krok 1) i linky (krok 2) – zůstává v kroku 1
    expect(n.entries.find(e => e.entity.id === 'hlidac')).toMatchObject({ step: 1 })
    // Linka sousedí s oběma výchozími body – obě vazby jsou ve `via`
    const fromTwo = graphNeighborhood(snapshot, ['zadavatel', 'hlidac'], { depth: 1 })
    expect(fromTwo.entries.find(e => e.entity.id === 'linka')?.via.map(l => l.id).length).toBe(2)
  })
})
