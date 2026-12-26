/** Sestavení zpráv a převod odpovědi AI – čisté funkce (bez úložiště), aby šly testovat snapshotem */
import { createHash } from 'node:crypto'
import { graphNeighborhood, playerCharacterTest } from '@solo-rpg/module-sdk'
import { storyEntries, transcriptCutoff, type ChatMessage, type GenerationMaterial } from '@solo-rpg/module-sdk/server'
import { proseDocToMarkdown, remoteCharacterNote, sceneParticipants, type Character, type GraphEntity, type GraphSnapshot, type ProseDoc, type SceneMeta, type StoryEntry } from '@solo-rpg/shared'
import { UpdateChangeSchema, type DroppedChange, type UpdateChange, type UpdateOutput } from '../shared/index.js'

/** Rozpočet textu scény; delší text se ořízne zepředu (shrnutí scény jde vždy celé) */
export const SCENE_TEXT_BUDGET_TOKENS = 12000
const PROSE_BUDGET_CHARS = SCENE_TEXT_BUDGET_TOKENS * 3.5
/** Okolí linky v grafu: kroky a práh hodně propojeného uzlu */
export const NEIGHBORHOOD_DEPTH = 2
export const HUB_THRESHOLD = 15
/** Jen strop – uvažovací modely spotřebují tisíce tokenů na uvažování ještě před samotnou odpovědí (JSON se změnami) */
export const MAX_TOKENS = 16000

const KIND_LABEL: Record<GraphEntity['kind'], string> = { character: 'postava', storyline: 'dějová linka', location: 'místo', other: 'ostatní' }

/** Text scény pro AI; null = scéna nemá text */
export interface SceneText {
  text: string
  /** Začátek se vynechal (rozpočet) */
  omitted: boolean
}

/**
 * Přepis hrané scény pro aktualizaci grafu: mluvčí celým jménem a id postavy, ne přezdívkou – dvě postavy se stejnou
 * přezdívkou („Klára“) i přezdívka, která jméno neprozrazuje („Policejní vyšetřovatel“), jsou tak jednoznačné.
 */
export function sceneTextFromEntries(entries: StoryEntry[], characters: Character[], narratorName: string): SceneText | null {
  const story = storyEntries(entries)
  if (story.length === 0) return null
  const cutoff = transcriptCutoff(story.map(e => e.text), SCENE_TEXT_BUDGET_TOKENS)
  const speaker = (entry: StoryEntry) => {
    if (entry.characterName === null) return `**${narratorName}**`
    const character = characters.find(c => c.name === entry.characterName)
    return character ? `**${character.name}** (\`${character.id}\`)` : `**${entry.characterName}**`
  }
  const text = story
    .slice(cutoff)
    .map(entry => `${speaker(entry)}:${entry.markdown ? '\n' : ' '}${entry.text}`)
    .join('\n\n')
  return { text, omitted: cutoff > 0 }
}

export function sceneTextFromProse(doc: ProseDoc | null): SceneText | null {
  if (!doc) return null
  const markdown = proseDocToMarkdown(doc, () => null).trim()
  if (!markdown) return null
  if (markdown.length <= PROSE_BUDGET_CHARS) return { text: markdown, omitted: false }
  const tail = markdown.slice(-PROSE_BUDGET_CHARS)
  const paragraph = tail.indexOf('\n\n')
  return { text: (paragraph >= 0 ? tail.slice(paragraph) : tail).trim(), omitted: true }
}

/** Starý otisk (bez prefixu): z přepisu scény se jmény mluvčích – mění se i přejmenováním vypravěče nebo přezdívkou postavy */
export function legacySceneSourceHash(fullText: string, summary: string): string {
  return createHash('sha256').update(fullText).update('\u0000').update(summary.trim()).digest('hex').slice(0, 32)
}

const contentHash = (prefix: string, content: string, summary: string) =>
  prefix + createHash('sha256').update(content).update('\u0000').update(summary.trim()).digest('hex').slice(0, 32)

/**
 * Otisk obsahu a shrnutí scény – podle něj modul pozná, že se scéna od zpracování změnila. Nezávisí na jménech
 * (vypravěč, jména a přezdívky postav): `content` je obsah scény bez nich (`sceneContentFromEntries`, u prózy její
 * markdown).
 */
export const sceneSourceHash = (content: string, summary: string) => contentHash('v3:', content, summary)

/** Otisk v2: postavy v obsahu jménem – mění se přejmenováním postavy */
export const v2SceneSourceHash = (content: string, summary: string) => contentHash('v2:', content, summary)

/**
 * Obsah hrané scény pro otisk: mluvčí (vypravěč = null, postava id – smazaná postava jen jménem), příznak markdown a
 * text. Texty „neposílat AI“ se počítají také – jejich přepnutí scénu nezmění. Bez `characters` jsou postavy jménem (obsah otisku v2).
 */
export function sceneContentFromEntries(entries: StoryEntry[], characters?: readonly Character[]): string {
  const speaker = (name: string | null) => {
    if (name === null || !characters) return name
    const id = characters.find(c => c.name === name)?.id
    return id ? { id } : name
  }
  return JSON.stringify(entries.filter(e => !e.kind).map(e => [speaker(e.characterName), e.markdown === true, e.text]))
}

/** Entity grafu, kterých se scéna týká */
export interface SceneGraph {
  /** Linka scény a její nadřazené (od linky scény nahoru); prázdné = scéna nemá linku */
  storylines: GraphEntity[]
  /**
   * Účastníci scény, kteří jsou v grafu; `player` = postava hráče (`playerCharacterTest`), `left` = ve scéně mluvila,
   * ale pak byla ze seznamu postav odebrána
   */
  cast: { entity: GraphEntity; player: boolean; left: boolean }[]
  /** Jména postav scény, které v grafu nejsou */
  castMissing: string[]
  location: GraphEntity | null
}

const byKindName = (graph: GraphSnapshot, kind: GraphEntity['kind'], name: string) => graph.entities.find(e => e.kind === kind && e.name === name)

export function sceneGraph(graph: GraphSnapshot, scene: SceneMeta): SceneGraph {
  const byId = new Map(graph.entities.map(e => [e.id, e]))
  const storylines: GraphEntity[] = []
  let current = scene.storylineId ? byId.get(scene.storylineId) : undefined
  while (current && !storylines.includes(current)) {
    storylines.push(current)
    current = current.parentId ? byId.get(current.parentId) : undefined
  }
  const cast: SceneGraph['cast'] = []
  const castMissing: string[] = []
  const participants = sceneParticipants(scene)
  const left = participants.filter(n => !scene.characters.includes(n))
  // Odebraná postava ztratila i 🤖 – v kampani bez označené postavy hráče by jinak vyšla jako hráčova
  const isPlayer = playerCharacterTest(graph, [...scene.aiCharacters, ...left])
  for (const name of participants) {
    const entity = byKindName(graph, 'character', name)
    if (entity) cast.push({ entity, player: isPlayer(entity), left: left.includes(name) })
    else castMissing.push(name)
  }
  const location = scene.location ? (byKindName(graph, 'location', scene.location) ?? null) : null
  return { storylines, cast, castMissing, location }
}

/** Obecná věta vazby postavy scény k lince, kterou doplní kód, když ji AI nenapíše; AI ji má nahradit konkrétní */
const GENERIC_CAST_NOTE = 'Vystupuje ve scéně'
export const genericCastNote = (sceneTitle: string) => `${GENERIC_CAST_NOTE} „${sceneTitle}“.`
const isGenericCastNote = (note: string) => note.startsWith(`${GENERIC_CAST_NOTE} „`)

/** Ids hráčských postav scény – k lince se nepřipojují a přes ně se nerozbaluje */
export const playerIds = (sg: SceneGraph) => sg.cast.filter(c => c.player).map(c => c.entity.id)

export interface UpdateMessagesInput {
  /** `prompts/update.md` s doplněnými délkami */
  prompt: string
  graph: GraphSnapshot
  /** Texty tajemství entit (id → text) */
  secrets: Record<string, string>
  sceneText: SceneText | null
  /** Postavy kampaně – přezdívky postav scény (jak jim text scény říká) */
  characters?: readonly Character[]
}

const quote = (text: string) => text.trim().split('\n').map(l => `  ${l}`).join('\n')

/** Nahradí `{{klíč}}` v promptu */
export function fillPrompt(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (match, key: string) => (key in values ? String(values[key]) : match))
}

export function buildUpdateMessages(material: GenerationMaterial, input: UpdateMessagesInput): ChatMessage[] {
  const { scene, detail } = material
  const { graph, secrets } = input
  const order = new Map(detail.scenes.map(s => [s.id, s.order]))
  const sg = sceneGraph(graph, scene)
  const players = new Set(playerIds(sg))
  const isNewer = (entity: GraphEntity) => {
    const from = entity.stateSceneId ? order.get(entity.stateSceneId) : undefined
    return from !== undefined && from > scene.order
  }
  const names = new Map(graph.entities.map(e => [e.id, e.name]))

  const entityBlock = (entity: GraphEntity) => {
    const head = [`- \`${entity.id}\` **${entity.name}** (${KIND_LABEL[entity.kind]}`]
    if (entity.aliases.length) head.push(`; další jména: ${entity.aliases.join(', ')}`)
    if (entity.status === 'closed') head.push('; uzavřená')
    head.push(')')
    if (players.has(entity.id)) head.push(' – postava hráče')
    if (isNewer(entity)) head.push(' – **stav novější – neměnit**')
    const lines = [head.join('')]
    lines.push(entity.state.trim() ? `  Stav:\n${quote(entity.state)}` : '  Stav: (zatím žádný)')
    const secret = secrets[entity.id]?.trim()
    if (secret) lines.push(`  Tajemství:\n${quote(secret)}`)
    if (entity.notes.trim()) lines.push(`  Poznámky hráče:\n${quote(entity.notes)}`)
    return lines.join('\n')
  }

  const sections = [material.briefMarkdown, material.sceneBriefMarkdown, material.memoryMarkdown]

  // Linka scény a nadřazené
  if (sg.storylines.length) {
    const [own, ...parents] = sg.storylines
    const parts = [`## Dějová linka scény\n${entityBlock(own)}`]
    if (own.status === 'closed') parts.push('Linka je uzavřená – její stav je celkové shrnutí celé linky. `updateStoryline` ani `updateState`/`updateSecret` linky nepoužívej.')
    if (parents.length) parts.push(`### Nadřazené linky\n${parents.map(entityBlock).join('\n')}`)
    sections.push(parts.join('\n\n'))
  } else {
    sections.push('## Dějová linka scény\nScéna nepatří do žádné dějové linky. Nepoužívej `updateStoryline` ani vazby k lince.')
  }

  // Okolí linky (a postav a místa scény) v grafu
  const roots = [...(sg.storylines[0] ? [sg.storylines[0].id] : []), ...sg.cast.map(c => c.entity.id), ...(sg.location ? [sg.location.id] : [])]
  const hood = graphNeighborhood(graph, roots, { depth: NEIGHBORHOOD_DEPTH, hubThreshold: HUB_THRESHOLD, noExpandIds: [...players] })
  // Nadřazené linky jen o krok – jejich entity (zadavatel z nadřazené linky) AI pozná, ale okolí se nerozroste
  const parentHood = graphNeighborhood(graph, sg.storylines.slice(1).map(s => s.id), { depth: 1, noExpandIds: [...players] })
  const inHood = new Set([...hood.entries, ...parentHood.entries].map(e => e.entity.id))
  const shown = new Set(sg.storylines.map(s => s.id))
  const hoodEntities = [...hood.entries, ...parentHood.entries].map(e => e.entity).filter(e => !shown.has(e.id) && shown.add(e.id))
  if (hoodEntities.length) sections.push(`## Okolí scény v grafu\n${hoodEntities.map(entityBlock).join('\n')}`)
  const links = graph.links.filter(l => inHood.has(l.fromId) && inHood.has(l.toId))
  if (links.length) {
    sections.push(
      `## Vazby\n${links
        .map(l => `- \`${l.fromId}\` ${names.get(l.fromId)} → \`${l.toId}\` ${names.get(l.toId)}: ${l.note.trim() || '(bez věty)'}${l.by === 'player' ? ' _(napsal hráč)_' : isGenericCastNote(l.note) ? ' _(obecná věta – nahraď konkrétní)_' : ''}`)
        .join('\n')}`,
    )
  }

  // Rejstřík
  if (graph.entities.length) {
    sections.push(
      `## Rejstřík všech entit kampaně\n${[...graph.entities]
        .sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name, 'cs'))
        .map(e => `- \`${e.id}\` ${KIND_LABEL[e.kind]}: ${e.name}${e.aliases.length ? ` (${e.aliases.join(', ')})` : ''}`)
        .join('\n')}`,
    )
  } else {
    sections.push('## Rejstřík všech entit kampaně\n(graf je zatím prázdný)')
  }

  // Scéna
  const later = detail.scenes.filter(s => s.order > scene.order).length
  const head = [`## Scéna: ${scene.title}`]
  if (later) head.push(`Zpracováváš **starší scénu** – po ní následuje ještě ${later} ${later === 1 ? 'scéna' : later < 5 ? 'scény' : 'scén'}. Stav entit označených „stav novější“ neměň.`)
  head.push(sg.location ? `Místo: \`${sg.location.id}\` ${sg.location.name}` : scene.location ? `Místo: ${scene.location} (v grafu není)` : 'Místo: neuvedeno')
  if (scene.description.trim()) head.push(`Popis scény:\n${scene.description.trim()}`)
  const callNames = (entity: GraphEntity) => {
    const nickname = input.characters?.find(c => c.id === entity.id)?.nickname
    const parts = [
      ...(nickname && nickname !== entity.name ? [`přezdívka: ${nickname}`] : []),
      ...(entity.aliases.length ? [`další jména: ${entity.aliases.join(', ')}`] : []),
    ]
    return parts.length ? ` (${parts.join('; ')})` : ''
  }
  const cast = [
    ...sg.cast.map(c => `- \`${c.entity.id}\` ${c.entity.name}${callNames(c.entity)}${c.player ? ' – postava hráče (k lince ji nepřipojuj)' : sg.storylines.length ? ' – patří k lince scény (vazba větou o její roli v lince)' : ''}${remoteCharacterNote(scene, c.entity.name)}${c.left ? ' – ze scény odešla před jejím koncem' : ''}`),
    ...sg.castMissing.map(n => `- ${n} (v grafu není)${remoteCharacterNote(scene, n)}`),
  ]
  head.push(`Postavy scény:\n${cast.length ? cast.join('\n') : '- (žádné)'}`)
  sections.push(head.join('\n'))

  if (scene.summary.trim()) sections.push(`## Shrnutí scény\n${scene.summary.trim()}`)
  if (input.sceneText) {
    const note = input.sceneText.omitted ? '(začátek vynechán – je zachycen ve shrnutí)\n\n' : ''
    sections.push(`## Text scény\n${note}${input.sceneText.text}`)
  }
  sections.push('## Úkol\nPorovnej scénu s grafem a vrať JSON se změnami podle pokynů. Když není co měnit, vrať `{ "changes": [] }`.')

  return [
    { role: 'system', content: input.prompt.trim() },
    { role: 'user', content: sections.filter(s => s.trim()).join('\n\n') },
  ]
}

/** Krátký čitelný popis položky odpovědi (do seznamu zahozených změn) */
export function changeLabel(raw: unknown): string {
  if (!raw || typeof raw !== 'object') return String(raw).slice(0, 80)
  const r = raw as Record<string, unknown>
  const pick = (...keys: string[]) => keys.map(k => r[k]).filter(v => typeof v === 'string' && v).join(' – ')
  return (pick('name', 'id', 'ref') || pick('a', 'b') || pick('alias') || JSON.stringify(raw)).slice(0, 120)
}

/** Najde v textu JSON objekt odpovědi (blok ```json, jinak od první `{` po poslední `}`) */
export function extractJson(content: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(content)
  const candidates = [fenced?.[1], content.slice(content.indexOf('{'), content.lastIndexOf('}') + 1)]
  for (const candidate of candidates) {
    if (!candidate?.trim()) continue
    try {
      return JSON.parse(candidate)
    } catch {
      // další kandidát
    }
  }
  throw new Error('Odpověď AI neobsahuje platný JSON se změnami.')
}

/** Odpověď AI → platné změny a zahozené položky (s důvodem). Bez JSON vyhodí – běh je pak `rejected`. */
export function parseUpdateResponse(content: string): UpdateOutput {
  const json = extractJson(content)
  const list = Array.isArray(json) ? json : json && typeof json === 'object' ? (json as { changes?: unknown }).changes : undefined
  if (!Array.isArray(list)) throw new Error('Odpověď AI nemá seznam „changes“.')
  const changes: UpdateChange[] = []
  const dropped: DroppedChange[] = []
  for (const raw of list) {
    const parsed = UpdateChangeSchema.safeParse(raw)
    const op = raw && typeof raw === 'object' && typeof (raw as { op?: unknown }).op === 'string' ? (raw as { op: string }).op : '?'
    if (!parsed.success) {
      dropped.push({ op, label: changeLabel(raw), reason: op === '?' || !UpdateChangeSchema.options.some(o => o.shape.op.value === op) ? 'neznámá změna' : 'chybí nebo neplatná pole' })
      continue
    }
    if (parsed.data.op === 'setLocation' && !parsed.data.id && !parsed.data.ref) {
      dropped.push({ op, label: changeLabel(raw), reason: 'chybí místo' })
      continue
    }
    changes.push(parsed.data)
  }
  return { changes, dropped }
}
