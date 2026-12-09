import { z } from 'zod'
import { GraphAuthorSchema, GraphChangeOpSchema, GraphEntityFieldSchema, GraphEntityKindSchema, GraphSkipReasonSchema, type GraphChange } from '@solo-rpg/shared'
import { RelatedLinkData } from './kinds.js'

/**
 * Pomocné věci grafu entit bez přístupu k DB (docs/TASK_GRAPH_2_CORE.md). Zápisy a historie jsou v `PostgresProvider`.
 */

/** Druh události historie grafu v tabulce `events` */
export const GRAPH_CHANGE_EVENT = 'graph.change'

/**
 * Payload události `graph.change`. Navíc proti `GraphChange`: `beforeSceneId` / `afterSceneId` – scéna původu stavu
 * nebo tajemství před a po změně (vrácení ji obnoví).
 */
export const GraphChangePayload = z.object({
  op: GraphChangeOpSchema,
  entityId: z.string().optional(),
  linkId: z.number().int().optional(),
  otherEntityId: z.string().optional(),
  field: GraphEntityFieldSchema.optional(),
  before: z.unknown(),
  after: z.unknown(),
  by: GraphAuthorSchema,
  sceneId: z.string().optional(),
  runId: z.string().optional(),
  moduleId: z.string().optional(),
  skipped: GraphSkipReasonSchema.optional(),
  revertOf: z.number().int().optional(),
  beforeSceneId: z.string().nullable().optional(),
  afterSceneId: z.string().nullable().optional(),
})
export type GraphChangePayload = z.infer<typeof GraphChangePayload>

/** Z objektu (snímek smazané nebo sloučené entity) odstraní text tajemství */
function withoutSecret(value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value
  const { secret, ...rest } = value as Record<string, unknown>
  return secret === undefined ? value : { ...rest, hasSecret: typeof secret === 'string' && secret.trim() !== '' }
}

/** Událost historie → změna pro API; bez `reveal` se hodnoty tajemství neposílají */
export function toGraphChange(id: number, createdAt: Date, raw: unknown, reveal = false): GraphChange | null {
  const parsed = GraphChangePayload.safeParse(raw)
  if (!parsed.success) return null
  const { beforeSceneId: _b, afterSceneId: _a, ...p } = parsed.data
  const hidden = !reveal && p.field === 'secret'
  return {
    ...p,
    id,
    createdAt: createdAt.getTime(),
    before: hidden ? null : reveal ? p.before : withoutSecret(p.before),
    after: hidden ? null : reveal ? p.after : withoutSecret(p.after),
    ...(hidden ? { hidden: true } : {}),
  }
}

/** Další jména: oříznutá, bez prázdných, bez duplicit (bez ohledu na velikost písmen) a bez vlastního jména entity */
export function normalizeAliases(aliases: readonly string[], ownName: string): string[] {
  const seen = new Set([ownName.trim().toLocaleLowerCase('cs')])
  const result: string[] = []
  for (const raw of aliases) {
    const alias = raw.trim()
    const key = alias.toLocaleLowerCase('cs')
    if (!alias || seen.has(key)) continue
    seen.add(key)
    result.push(alias)
  }
  return result
}

/** Jméno postavy založené přes graf: první slovo = jméno, zbytek = příjmení, přezdívka = jméno (jako v dialogu postavy) */
export function splitCharacterName(name: string): { firstName: string; lastName: string; nickname: string } {
  const [firstName, ...rest] = name.trim().split(/\s+/)
  return { firstName, lastName: rest.join(' '), nickname: firstName }
}

/** Spojí dvě věty vazby při sloučení entit (věty za sebe, bez opakování stejné věty) */
export function joinNotes(a: string, b: string): string {
  const x = a.trim()
  const y = b.trim()
  if (!x) return y
  if (!y || x === y) return x
  return `${x} ${y}`
}

/** Změna, jak ji sestavuje úložiště; původ (kdo, scéna, běh, modul) doplní zápis do historie */
export type ChangeDraft = Omit<GraphChangePayload, 'by' | 'sceneId' | 'runId' | 'moduleId'>

/** Stav vazby `related` v historii (před změnou) – z něj jde vazbu obnovit */
export const LinkInfoSchema = z.object({
  note: z.string(),
  by: GraphAuthorSchema,
  sceneId: z.string().nullable().optional(),
  fromId: z.string().optional(),
  toId: z.string().optional(),
})

/** Úplný snímek smazané nebo sloučené entity grafu (payload `entity.delete` / `entity.merge`) */
export const EntitySnapshotSchema = z.object({
  id: z.string(),
  kind: GraphEntityKindSchema,
  name: z.string(),
  aliases: z.array(z.string()),
  state: z.string(),
  notes: z.string(),
  secret: z.string(),
  /** `fields` bez tajemství (to je v `secret`, aby ho šlo v historii skrýt) */
  fields: z.record(z.string(), z.unknown()),
  schemaVersion: z.number().int(),
  imageAssetId: z.string().nullable(),
  imageUrl: z.string().nullable(),
  sortOrder: z.number().int(),
  parentId: z.string().nullable(),
  related: z.array(z.object({ otherId: z.string(), outgoing: z.boolean(), data: RelatedLinkData })),
  children: z.array(z.string()),
  sceneLinks: z.array(z.object({ sceneId: z.string(), kind: z.string(), position: z.number().int() })),
})
export type EntitySnapshot = z.infer<typeof EntitySnapshotSchema>
