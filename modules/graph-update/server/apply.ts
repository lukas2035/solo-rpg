/**
 * Provedení změn z odpovědi AI přes API grafu jádra. Pravidla zadání (§2, §4.4) hlídá tento kód – pokyn v promptu
 * pojistkou není. Ochranu před návratem děje hlídá jádro; jeho přeskočení (`skipped`) je normální výsledek.
 */
import { ConflictError, type StorageProvider } from '@solo-rpg/module-sdk/server'
import type { GraphEntity, GraphEntityKind, GraphOrigin, SceneMeta } from '@solo-rpg/shared'
import type { DroppedChange, GraphUpdateSettings, Proposal, UpdateChange } from '../shared/index.js'
import { genericCastNote, playerIds, sceneGraph } from './messages.js'

/** Na co odkazuje id nebo `ref` z odpovědi: existující / právě založená entita, nebo návrh k potvrzení */
type Target = { id: string; kind: GraphEntityKind } | { proposal: Proposal }

export interface ApplyResult {
  dropped: DroppedChange[]
  proposals: Proposal[]
}

const nameKey = (name: string) => name.trim().toLocaleLowerCase('cs')
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

export async function applyChanges(options: {
  storage: StorageProvider
  game: string
  scene: SceneMeta
  origin: GraphOrigin
  settings: GraphUpdateSettings
  changes: UpdateChange[]
  newId: () => string
}): Promise<ApplyResult> {
  const { storage, game, scene, origin, settings } = options
  const graph = await storage.getGraph(game)
  const sg = sceneGraph(graph, scene)
  const storyline = sg.storylines[0] ?? null
  // Stav uzavřené linky je její celkové shrnutí – mění ho jen uzavření dílčí linky a hráč
  const storylineClosed = storyline?.status === 'closed'
  const players = new Set(playerIds(sg))
  const entities = new Map<string, Pick<GraphEntity, 'id' | 'kind' | 'name' | 'aliases'>>(graph.entities.map(e => [e.id, e]))
  const refs = new Map<string, Target>()
  const dropped: DroppedChange[] = []
  const proposals: Proposal[] = []
  const drop = (op: string, label: string, reason: string) => dropped.push({ op, label, reason })
  const nameOf = (t: Target) => ('proposal' in t ? t.proposal.name : (entities.get(t.id)?.name ?? t.id))

  const resolve = (key: string): Target | null => {
    const ref = refs.get(key)
    if (ref) return ref
    const entity = entities.get(key)
    return entity ? { id: entity.id, kind: entity.kind } : null
  }

  // 1. Založení entit (nadřazené místo až potom – může odkazovat na entitu založenou dál v odpovědi)
  const parents: { target: Target; parentRef: string; label: string }[] = []
  for (const change of options.changes) {
    if (change.op !== 'createEntity') continue
    const label = change.name
    if (change.kind === 'storyline') {
      drop(change.op, label, 'dějové linky zakládá hráč')
      continue
    }
    if (refs.has(change.ref) || entities.has(change.ref)) {
      drop(change.op, label, `označení „${change.ref}“ je použité dvakrát`)
      continue
    }
    const mode = settings.create[change.kind]
    if (mode === 'never') {
      drop(change.op, label, 'zakládání tohoto druhu je v nastavení vypnuté')
      continue
    }
    const aliases = [...new Set((change.aliases ?? []).filter(a => nameKey(a) !== nameKey(change.name)))]
    const existing = graph.entities.find(e => e.kind === change.kind && nameKey(e.name) === nameKey(change.name))
    if (existing) {
      // Entita se stejným jménem už je – použít ji (její stav se tím nemění)
      refs.set(change.ref, { id: existing.id, kind: existing.kind })
      continue
    }
    if (mode === 'ask') {
      const proposal: Proposal = {
        id: options.newId(),
        kind: change.kind,
        name: change.name,
        aliases,
        state: change.state,
        secret: change.secret || undefined,
        links: [],
        sceneLocation: false,
        status: 'pending',
      }
      proposals.push(proposal)
      refs.set(change.ref, { proposal })
      if (change.parentRef) parents.push({ target: { proposal }, parentRef: change.parentRef, label })
      continue
    }
    try {
      const result = await storage.createGraphEntity(
        game,
        { kind: change.kind, name: change.name, aliases, state: change.state, ...(change.secret ? { secret: change.secret } : {}) },
        origin,
      )
      const id = result.entityId!
      entities.set(id, { id, kind: change.kind, name: change.name, aliases })
      refs.set(change.ref, { id, kind: change.kind })
      if (change.parentRef) parents.push({ target: { id, kind: change.kind }, parentRef: change.parentRef, label })
    } catch (error) {
      if (error instanceof ConflictError && error.existingId) {
        refs.set(change.ref, { id: error.existingId, kind: change.kind })
        continue
      }
      drop(change.op, label, errorText(error))
    }
  }

  for (const { target, parentRef, label } of parents) {
    const parent = resolve(parentRef)
    if (!parent) {
      drop('createEntity', label, `nadřazené místo „${parentRef}“ neexistuje`)
      continue
    }
    const kindOf = (t: Target) => ('proposal' in t ? t.proposal.kind : t.kind)
    if (kindOf(target) !== 'location' || kindOf(parent) !== 'location') {
      drop('createEntity', label, 'nadřazené smí mít jen místo a jen místo')
      continue
    }
    if ('proposal' in target) {
      if ('proposal' in parent) target.proposal.parentProposalId = parent.proposal.id
      else target.proposal.parentId = parent.id
      continue
    }
    if ('proposal' in parent) {
      drop('createEntity', label, `nadřazené místo „${parent.proposal.name}“ čeká na potvrzení`)
      continue
    }
    try {
      await storage.updateGraphEntity(game, target.id, { parentId: parent.id }, origin)
    } catch (error) {
      drop('createEntity', label, errorText(error))
    }
  }

  // 2. Ostatní změny v pořadí odpovědi
  for (const change of options.changes) {
    try {
      switch (change.op) {
        case 'createEntity':
          break
        case 'updateState':
        case 'updateSecret': {
          const target = resolve(change.id)
          const label = target ? nameOf(target) : change.id
          const field = change.op === 'updateState' ? 'state' : 'secret'
          const value = change.op === 'updateState' ? change.state : change.secret
          if (!target) {
            drop(change.op, label, 'entita neexistuje')
          } else if ('proposal' in target) {
            target.proposal[field] = value
          } else if (target.kind === 'storyline' && target.id !== storyline?.id) {
            drop(change.op, label, 'stav jiné než této dějové linky AI nemění')
          } else if (target.kind === 'storyline' && storylineClosed) {
            drop(change.op, label, 'linka je uzavřená – její stav je celkové shrnutí')
          } else {
            await storage.updateGraphEntity(game, target.id, { [field]: value }, origin)
          }
          break
        }
        case 'addAlias': {
          const target = resolve(change.id)
          if (!target) {
            drop(change.op, change.alias, 'entita neexistuje')
            break
          }
          if ('proposal' in target) {
            if (!target.proposal.aliases.some(a => nameKey(a) === nameKey(change.alias))) target.proposal.aliases.push(change.alias)
            break
          }
          const entity = entities.get(target.id)
          if (!entity || nameKey(entity.name) === nameKey(change.alias) || entity.aliases.some(a => nameKey(a) === nameKey(change.alias))) break
          const aliases = [...entity.aliases, change.alias]
          await storage.updateGraphEntity(game, target.id, { aliases }, origin)
          entities.set(target.id, { ...entity, aliases })
          break
        }
        case 'updateStoryline': {
          if (!storyline) {
            drop(change.op, 'stav dějové linky', 'scéna nepatří do žádné dějové linky')
            break
          }
          if (storylineClosed) {
            drop(change.op, storyline.name, 'linka je uzavřená – její stav je celkové shrnutí')
            break
          }
          await storage.updateGraphEntity(game, storyline.id, { state: change.state, ...(change.secret ? { secret: change.secret } : {}) }, origin)
          break
        }
        case 'link': {
          const a = resolve(change.a)
          const b = resolve(change.b)
          const label = `${a ? nameOf(a) : change.a} – ${b ? nameOf(b) : change.b}`
          if (!a || !b) {
            drop(change.op, label, 'entita neexistuje')
            break
          }
          if ('proposal' in a || 'proposal' in b) {
            // Vazba návrhu se provede až po jeho přijetí
            const [own, other] = 'proposal' in a ? [a.proposal, b] : [(b as { proposal: Proposal }).proposal, a]
            if ('proposal' in other) own.links.push({ otherProposalId: other.proposal.id, note: change.note })
            else if (other.kind === 'storyline' && other.id !== storyline?.id) drop(change.op, label, 'vazba k jiné než této dějové lince')
            else own.links.push({ otherId: other.id, note: change.note })
            break
          }
          if (a.id === b.id) {
            drop(change.op, label, 'vazba musí spojovat dvě různé entity')
            break
          }
          const storylineEnd = [a, b].find(t => t.kind === 'storyline')
          if (storylineEnd) {
            if (!storyline) {
              drop(change.op, label, 'scéna nepatří do žádné dějové linky')
              break
            }
            if ([a, b].some(t => t.kind === 'storyline' && t.id !== storyline.id)) {
              drop(change.op, label, 'vazba k jiné než této dějové lince')
              break
            }
            if ([a, b].some(t => players.has(t.id))) {
              drop(change.op, label, 'postava hráče se k lince nepřipojuje')
              break
            }
          }
          const existing = graph.links.find(l => (l.fromId === a.id && l.toId === b.id) || (l.fromId === b.id && l.toId === a.id))
          if (existing?.by === 'player' && existing.note.trim() !== change.note) {
            drop(change.op, label, 'větu vazby napsal hráč')
            break
          }
          await storage.setGraphLink(game, a.id, b.id, { note: change.note }, origin)
          break
        }
        case 'setLocation': {
          const key = change.id ?? change.ref!
          const target = resolve(key)
          if (!target) {
            drop(change.op, key, 'místo neexistuje')
          } else if ('proposal' in target) {
            if (target.proposal.kind === 'location') target.proposal.sceneLocation = true
            else drop(change.op, target.proposal.name, 'není místo')
          } else if (target.kind !== 'location') {
            drop(change.op, nameOf(target), 'není místo')
          } else if (sg.location?.id !== target.id) {
            await storage.setSceneLocation(game, scene.id, target.id, origin)
          }
          break
        }
      }
    } catch (error) {
      drop(change.op, change.op === 'link' ? `${change.a} – ${change.b}` : 'id' in change && change.id ? change.id : change.op, errorText(error))
    }
  }

  // 3. Postavy scény (kromě postav hráče) patří k lince scény – vazbu, kterou AI nenapsala, doplní kód obecnou větou
  if (storyline) {
    const linked = new Set(
      (await storage.getGraph(game)).links.flatMap(l => (l.fromId === storyline.id ? [l.toId] : l.toId === storyline.id ? [l.fromId] : [])),
    )
    for (const { entity } of sg.cast.filter(c => !c.player && !linked.has(c.entity.id))) {
      try {
        await storage.setGraphLink(game, storyline.id, entity.id, { note: genericCastNote(scene.title) }, origin)
      } catch (error) {
        drop('link', `${storyline.name} – ${entity.name}`, errorText(error))
      }
    }
  }

  return { dropped, proposals }
}
