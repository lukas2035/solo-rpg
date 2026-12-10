/** Typy modulu „Kontext z grafu“ sdílené serverovou a klientskou částí */
import { z } from 'zod'

export const MODULE_ID = 'context-graph'

export const ContextGraphSettingsSchema = z.object({
  /** Entita s více vazbami se do kontextu vypíše, ale její sousedé už ne */
  hubThreshold: z.number().int().min(3).max(100).default(15),
  /** Nejvýš kolik posledních scén linky (jejich shrnutí) */
  sceneSummaries: z.number().int().min(0).max(30).default(8),
  /** Posílat tajemství zahrnutých entit (sekce „Co ví jen vypravěč“) */
  includeSecrets: z.boolean().default(true),
})
export type ContextGraphSettings = z.infer<typeof ContextGraphSettingsSchema>

export const DEFAULT_SETTINGS: ContextGraphSettings = { hubThreshold: 15, sceneSummaries: 8, includeSecrets: true }
