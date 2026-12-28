import { z } from 'zod'
import { ComboSchema, LibraryTableSchema, type Combo, type LibraryTable, type WithId } from './schemas.js'
import { dieSize, rangeLabel, rowRanges } from './tables.js'

const IdSchema = z.string().regex(/^[\w-]{1,80}$/)

/** Soubor s celou knihovnou – id zůstávají, aby po obnově platily kombinace */
export const LibraryFileSchema = z.object({
  format: z.literal('solo-rpg-tables'),
  version: z.literal(1),
  tables: z.array(LibraryTableSchema.extend({ id: IdSchema })),
  combos: z.array(ComboSchema.extend({ id: IdSchema })).default([]),
})
export type LibraryFile = z.infer<typeof LibraryFileSchema>

export const libraryFile = (tables: WithId<LibraryTable>[], combos: WithId<Combo>[]): LibraryFile => ({
  format: 'solo-rpg-tables', version: 1, tables, combos,
})

/** Text souboru → knihovna; null = není to export knihovny (jiný JSON nebo prostý text) */
export function parseLibraryFile(text: string): LibraryFile | null {
  if (!text.trimStart().startsWith('{')) return null
  try {
    const parsed = LibraryFileSchema.safeParse(JSON.parse(text))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

const cell = (text: string) => text.trim().replace(/\s+/g, ' ').replace(/\|/g, '\\|')

/** Tabulka jako Markdown (Notion, Obsidian); import ji přečte zpátky */
export function tableMarkdown(table: LibraryTable): string {
  const ranges = rowRanges(table.rows)
  return [
    `# ${table.name}`,
    '',
    `| k${dieSize(table.rows)} | Možnost |`,
    '|---:|:---|',
    ...table.rows.map((row, i) => `| ${rangeLabel(ranges[i])} | ${cell(row.text)} |`),
  ].join('\n')
}
