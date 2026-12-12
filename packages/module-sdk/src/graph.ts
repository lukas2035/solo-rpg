/** Čtení grafu entit pro moduly – čisté funkce nad `GraphSnapshot` (docs/ARCHITECTURE_ENTITY_GRAPH.md §5.2) */
import type { GraphEntity, GraphLink, GraphSnapshot } from '@solo-rpg/shared'

export interface GraphNeighborhoodOptions {
  /** Kolik kroků od výchozích entit (0 = jen ony) */
  depth: number
  /** Entita s více než tolika vazbami se do okolí přidá, ale její sousedé už ne (výchozí body se rozbalují vždy) */
  hubThreshold?: number
  /** Entity, přes které se nerozbaluje nikdy (hráčské postavy scény) – platí i pro výchozí body */
  noExpandIds?: readonly string[]
}

export interface GraphNeighborhoodEntry {
  entity: GraphEntity
  /** Krok, ve kterém se k entitě došlo (0 = výchozí bod) */
  step: number
  /** Vazby, kterými se k entitě došlo z předchozího kroku (u výchozích bodů prázdné) */
  via: GraphLink[]
  /** Počet vazeb entity v celém grafu */
  degree: number
  /** Přidali se do okolí její sousedé? (false = poslední krok, hodně propojený uzel nebo `noExpandIds`) */
  expanded: boolean
}

export interface GraphNeighborhood {
  /** Entity okolí po krocích; v kroku v pořadí, v jakém se k nim došlo */
  entries: GraphNeighborhoodEntry[]
  /** Všechny vazby, jejichž oba konce jsou v okolí */
  links: GraphLink[]
}

/**
 * Test „je tahle postava scény postavou hráče?“. Rozhoduje příznak postavy (`GraphEntity.player`). V kampani, kde ho
 * nemá žádná postava, platí dřívější pravidlo: postava hráče = postava scény bez 🤖 (`aiCharacters`, celá jména).
 */
export function playerCharacterTest(snapshot: GraphSnapshot, aiCharacters: readonly string[]): (entity: GraphEntity) => boolean {
  if (snapshot.entities.some(e => e.kind === 'character' && e.player)) return entity => entity.player === true
  const ai = new Set(aiCharacters.map(n => n.toLocaleLowerCase('cs')))
  return entity => entity.kind === 'character' && !ai.has(entity.name.toLocaleLowerCase('cs'))
}

/**
 * Okolí výchozích entit v grafu po krocích přes vazby `related`. Neexistující id výchozích bodů se přeskočí.
 * Přes uzly s více než `hubThreshold` vazbami (kromě výchozích bodů) a přes `noExpandIds` se nerozbaluje.
 */
export function graphNeighborhood(snapshot: GraphSnapshot, rootIds: readonly string[], options: GraphNeighborhoodOptions): GraphNeighborhood {
  const byId = new Map(snapshot.entities.map(e => [e.id, e]))
  const adjacent = new Map<string, GraphLink[]>()
  for (const link of snapshot.links) {
    for (const id of [link.fromId, link.toId]) {
      const list = adjacent.get(id)
      if (list) list.push(link)
      else adjacent.set(id, [link])
    }
  }
  const noExpand = new Set(options.noExpandIds ?? [])
  const degree = (id: string) => adjacent.get(id)?.length ?? 0

  const entries = new Map<string, GraphNeighborhoodEntry>()
  let frontier: GraphNeighborhoodEntry[] = []
  for (const id of rootIds) {
    const entity = byId.get(id)
    if (!entity || entries.has(id)) continue
    const entry: GraphNeighborhoodEntry = { entity, step: 0, via: [], degree: degree(id), expanded: false }
    entries.set(id, entry)
    frontier.push(entry)
  }

  for (let step = 1; step <= options.depth && frontier.length; step++) {
    const next: GraphNeighborhoodEntry[] = []
    for (const from of frontier) {
      const isRoot = from.step === 0
      if (noExpand.has(from.entity.id)) continue
      if (!isRoot && options.hubThreshold !== undefined && from.degree > options.hubThreshold) continue
      from.expanded = true
      for (const link of adjacent.get(from.entity.id) ?? []) {
        const otherId = link.fromId === from.entity.id ? link.toId : link.fromId
        const known = entries.get(otherId)
        if (known) {
          // Do stejného kroku vede víc cest – zapamatovat všechny
          if (known.step === step) known.via.push(link)
          continue
        }
        const entity = byId.get(otherId)
        if (!entity) continue
        const entry: GraphNeighborhoodEntry = { entity, step, via: [link], degree: degree(otherId), expanded: false }
        entries.set(otherId, entry)
        next.push(entry)
      }
    }
    frontier = next
  }

  return {
    entries: [...entries.values()],
    links: snapshot.links.filter(l => entries.has(l.fromId) && entries.has(l.toId)),
  }
}
