/** Typy a čisté funkce modulu „Náhodná tabulka“ sdílené serverovou a klientskou částí */
import { z } from 'zod'

export const MODULE_ID = 'random-table'
/** Generátor tabulky (dialog) */
export const TABLE_GENERATOR_ID = 'table'
/** Výklad hodu – navazující běh nad tabulkou, bez vlastního dialogu */
export const INTERPRET_GENERATOR_ID = 'interpret'

export const TABLE_SIZES = [6, 10, 20] as const
export const TableSizeSchema = z.union([z.literal(6), z.literal(10), z.literal(20)])
export type TableSize = z.infer<typeof TableSizeSchema>

/** Nastavení modulu per kampaň: poslední volby dialogu */
export const TableSettingsSchema = z.object({
  size: TableSizeSchema.default(20),
  hidden: z.boolean().default(false),
})
export type TableSettings = z.infer<typeof TableSettingsSchema>

export const DEFAULT_SETTINGS: TableSettings = { size: 20, hidden: false }

export const PROMPT_MAX_LENGTH = 2000

// ---------- API modulu ----------

/** POST /scenes/:scene/table */
export const TableRequestSchema = z.object({
  /** Na co se tabulka ptá („co vidí detektiv s pracovnicí skladu v noci ve skladu“) */
  prompt: z.string().trim().min(1).max(PROMPT_MAX_LENGTH),
  size: TableSizeSchema,
  /** Skrytá tabulka – hráč uvidí jen vyprávění */
  hidden: z.boolean(),
})
export type TableRequest = z.infer<typeof TableRequestSchema>

export interface TableResponse {
  runId: string
  size: TableSize
  hidden: boolean
  /** Řádky tabulky; u skryté tabulky vždy null */
  rows: string[] | null
}

/** POST /scenes/:scene/roll */
export const RollRequestSchema = z.object({
  tableRunId: z.string().min(1),
  /** Číslo zadané hráčem; null = vylosuje server */
  roll: z.number().int().min(1).max(20).nullable(),
})
export type RollRequest = z.infer<typeof RollRequestSchema>

export interface RollResponse {
  /** Padlé číslo; u skryté tabulky null */
  roll: number | null
  /** Vybraný řádek; u skryté tabulky null */
  row: string | null
  /** Položka skryté paměti s výsledkem; u viditelné tabulky null */
  memoryItemId: string | null
}

/** POST /scenes/:scene/interpret */
export const InterpretRequestSchema = z.object({
  tableRunId: z.string().min(1),
  /** Padlé číslo u viditelné tabulky; u skryté se ignoruje (výsledek je ve skryté paměti) */
  roll: z.number().int().min(1).max(20).nullable(),
})
export type InterpretRequest = z.infer<typeof InterpretRequestSchema>

export interface InterpretResponse {
  runId: string
  /** Vyprávění, co postavy vnímají */
  text: string
}

// ---------- Záznamy ----------

/** Vstup běhu tabulky (`GenerationRun.input`) */
export const TableInputSchema = TableRequestSchema
/** Výstup běhu tabulky (`GenerationRun.output`) */
export const TableOutputSchema = z.object({ rows: z.array(z.string()) })
export type TableOutput = z.infer<typeof TableOutputSchema>

/** `data` položky skryté paměti se skrytým hodem */
export const HiddenRollSchema = z.object({
  tableRunId: z.string(),
  prompt: z.string(),
  size: TableSizeSchema,
  roll: z.number().int(),
  row: z.string(),
  rows: z.array(z.string()),
})
export type HiddenRoll = z.infer<typeof HiddenRollSchema>

/** Název položky skryté paměti – vidí ho hráč; obsahuje jen jeho vlastní otázku */
export function memoryTitle(prompt: string): string {
  const text = prompt.trim().replace(/\s+/g, ' ')
  return `Náhodná tabulka: ${text.length > 60 ? `${text.slice(0, 59).trimEnd()}…` : text}`
}
