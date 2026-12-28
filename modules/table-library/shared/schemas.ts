import { z } from 'zod'

export const MODULE_ID = 'table-library'
export const TABLES_KEY = 'tables'
export const COMBOS_KEY = 'combos'

export const NAME_MAX = 120
export const TAG_MAX = 40
export const ROWS_MAX = 1000
export const ROW_TEXT_MAX = 1000
export const SPAN_MAX = 1000
export const COMBO_TABLES_MAX = 30
/** Maximální délka zadání scény – stejná jako `SceneInputSchema.aiPrompt` v jádru */
export const BRIEF_MAX_LENGTH = 5000

const TagsSchema = z.array(z.string().trim().min(1).max(TAG_MAX)).max(20)

export const TableRowSchema = z.object({
  text: z.string().trim().min(1).max(ROW_TEXT_MAX),
  /** Kolik čísel na kostce řádek zabírá („1–3“ = 3); čísla samotná se neukládají, plynou z pořadí */
  span: z.number().int().min(1).max(SPAN_MAX).default(1),
})
export type TableRow = z.infer<typeof TableRowSchema>

export const LibraryTableSchema = z.object({
  name: z.string().trim().min(1).max(NAME_MAX),
  note: z.string().max(2000).default(''),
  /** Bez štítku = univerzální tabulka, nabízí se v každé kampani */
  tags: TagsSchema.default([]),
  rows: z.array(TableRowSchema).min(1).max(ROWS_MAX),
})
export type LibraryTable = z.infer<typeof LibraryTableSchema>

/** Kombinace = na kterých tabulkách hodit najednou (táž tabulka v ní může být víckrát) */
export const ComboSchema = z.object({
  name: z.string().trim().min(1).max(NAME_MAX),
  tags: TagsSchema.default([]),
  tableIds: z.array(z.string().min(1)).min(1).max(COMBO_TABLES_MAX),
})
export type Combo = z.infer<typeof ComboSchema>

/** Položka kolekce i s id, jak ji vrací datové API */
export type WithId<T> = T & { id: string }

/** Nastavení v kampani: štítky, které se nabízejí; prázdné = všechny tabulky */
export const LibrarySettingsSchema = z.object({ tags: TagsSchema.default([]) })
export type LibrarySettings = z.infer<typeof LibrarySettingsSchema>
export const DEFAULT_SETTINGS: LibrarySettings = { tags: [] }

/** POST /scenes/:scene/brief připíše text na konec zadání scény, …/brief/undo ho zase odebere */
export const BriefTextSchema = z.object({ text: z.string().trim().min(1).max(BRIEF_MAX_LENGTH) })
