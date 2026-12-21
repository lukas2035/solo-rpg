/** Zod schémata dat a nastavení modulu D&D 5.5 (docs/TASK_MODULE_DND.md §3) */
import { z } from 'zod'
import { CR_VALUES, MAX_LEVEL } from './tables.js'

export const MODULE_ID = 'dnd-5-5'

const count = z.number().int().nonnegative()

export const LevelingModeSchema = z.enum(['xp', 'milestone'])
export type LevelingMode = z.infer<typeof LevelingModeSchema>

export const DndSettingsSchema = z.object({ leveling: LevelingModeSchema })
export type DndSettings = z.infer<typeof DndSettingsSchema>
export const DEFAULT_SETTINGS: DndSettings = { leveling: 'xp' }

export const ChallengeRatingSchema = z.enum(CR_VALUES)

/** Postava spravovaná modulem; existence záznamu = postava je v družině */
export const SheetSchema = z.object({
  active: z.boolean(),
  level: z.number().int().min(1).max(MAX_LEVEL),
  xp: count,
})
export type Sheet = z.infer<typeof SheetSchema>

/**
 * Položka encounteru – snímek nestvůry (přežije změnu souborů). Vlastní položka (jméno + XP) nemá CR ani zdroj.
 */
export const EncounterItemSchema = z.object({
  key: z.string().min(1),
  name: z.string().min(1),
  cr: ChallengeRatingSchema.nullable(),
  xp: count,
  source: z.string().nullable(),
  tag: z.string().nullable(),
  count: z.number().int().min(1),
})
export type EncounterItem = z.infer<typeof EncounterItemSchema>

export const EncounterSchema = z.object({ items: z.array(EncounterItemSchema) })
export type Encounter = z.infer<typeof EncounterSchema>
export const EMPTY_ENCOUNTER: Encounter = { items: [] }

export const SuppliesSchema = z.object({ rations: count, water: count, torches: count })
export type Supplies = z.infer<typeof SuppliesSchema>
export const EMPTY_SUPPLIES: Supplies = { rations: 0, water: 0, torches: 0 }

/** Karta postavy v panelu Sheety: útoky a kouzla ze sheetu D&D Beyond vybraná k zobrazení (podle názvu) */
export const SheetCardSchema = z.object({
  attacks: z.array(z.string().min(1).max(200)).max(100),
  spells: z.array(z.string().min(1).max(200)).max(200),
})
export type SheetCard = z.infer<typeof SheetCardSchema>
export const EMPTY_SHEET_CARD: SheetCard = { attacks: [], spells: [] }

export const XpLogKindSchema = z.enum(['character', 'party', 'encounter'])
export type XpLogKind = z.infer<typeof XpLogKindSchema>

export const XpGrantSchema = z.object({
  characterId: z.string().min(1),
  /** Snímek jména – v historii zůstane i po smazání postavy */
  characterName: z.string(),
  amount: count,
})
export type XpGrant = z.infer<typeof XpGrantSchema>

/** Záznam historie XP (kolekce `xp-log`, zapisuje jen server) */
export const XpLogEntrySchema = z.object({
  createdAt: z.number(),
  kind: XpLogKindSchema,
  total: count,
  grants: z.array(XpGrantSchema),
  note: z.string(),
  revertedAt: z.number().nullable(),
})
export type XpLogEntry = z.infer<typeof XpLogEntrySchema>
export interface XpLogItem {
  id: string
  data: XpLogEntry
}

/** Cíl přidání XP: jedna postava nebo aktivní družina (dělení rovným dílem, §4) */
export const XpTargetSchema = z.union([z.literal('party'), z.object({ characterId: z.string().min(1) })])
export type XpTarget = z.infer<typeof XpTargetSchema>

/** `POST /xp/grant`; postava → `kind: 'character'`, družina → `'party'` nebo `'encounter'` */
export const XpGrantRequestSchema = z
  .object({
    target: XpTargetSchema,
    total: z.number().int().positive(),
    kind: XpLogKindSchema,
    note: z.string().max(500).default(''),
  })
  .refine((r) => (r.target === 'party') === (r.kind !== 'character'), {
    message: 'Druh záznamu neodpovídá cíli (postava → character, družina → party nebo encounter).',
  })
export type XpGrantRequest = z.input<typeof XpGrantRequestSchema>

/** Odpověď `/xp/grant` i `/xp/revert/:logId`: změněné listy (podle id postavy) a záznam historie */
export interface XpChangeResult {
  sheets: Record<string, Sheet>
  entry: XpLogItem
}

/** Nestvůra načtená ze souborů (§5); `key` = `source + '/' + name` */
export const MonsterSchema = z.object({
  key: z.string(),
  name: z.string(),
  cr: ChallengeRatingSchema,
  xp: count,
  source: z.string(),
  /** Krátká značka zdroje velkými písmeny; null = zobrazit plný název zdroje */
  tag: z.string().nullable(),
  type: z.string().optional(),
  size: z.string().optional(),
  ac: z.number().optional(),
  hp: z.number().optional(),
  page: z.union([z.number(), z.string()]).optional(),
  notes: z.string().optional(),
})
export type Monster = z.infer<typeof MonsterSchema>

/** Problém při načítání nestvůr; `item` = pořadí položky v souboru od 1 */
export const MonsterProblemSchema = z.object({
  file: z.string().nullable(),
  item: z.number().int().nullable(),
  message: z.string(),
})
export type MonsterProblem = z.infer<typeof MonsterProblemSchema>

/** Odpověď `GET /monsters` a `POST /monsters/reload` */
export interface MonstersResponse {
  /** Absolutní cesta ke složce se soubory (pro hlášku „prázdná složka“) */
  folder: string
  /** Načtené soubory `*.json` podle abecedy */
  files: string[]
  monsters: Monster[]
  problems: MonsterProblem[]
}
