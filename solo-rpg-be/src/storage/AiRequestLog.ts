import { and, desc, eq, gte, lt, sql } from 'drizzle-orm'
import type { AiRequest, AiRequestsResponse, AiUsageTotals } from '@solo-rpg/shared'
import type { AiRequestRecord } from '../ai/usage.js'
import type { Db } from './db.js'
import { DEFAULT_TENANT, aiRequests } from './schema.js'

type Row = typeof aiRequests.$inferSelect

const toRequest = (row: Row): AiRequest => ({
  id: row.id,
  createdAt: row.createdAt.getTime(),
  provider: row.provider,
  model: row.model,
  purpose: row.purpose,
  game: row.gameName,
  scene: row.sceneTitle,
  status: row.status === 'ok' ? 'ok' : row.status === 'rejected' ? 'rejected' : 'error',
  error: row.error,
  responseText: row.responseText,
  durationMs: row.durationMs,
  promptTokens: row.promptTokens,
  completionTokens: row.completionTokens,
  reasoningTokens: row.reasoningTokens,
  costUsd: row.costUsd,
  maxTokens: row.maxTokens,
  promptChars: row.promptChars,
  responseChars: row.responseChars,
  generationRunId: row.generationRunId,
})

/** Součty přes řádky; `::int` / `::float8`, aby node-postgres vracel čísla, ne řetězce */
const totalsColumns = {
  requests: sql<number>`count(*)::int`,
  errors: sql<number>`count(*) filter (where ${aiRequests.status} <> 'ok')::int`,
  promptTokens: sql<number>`coalesce(sum(${aiRequests.promptTokens}), 0)::float8`,
  completionTokens: sql<number>`coalesce(sum(${aiRequests.completionTokens}), 0)::float8`,
  costUsd: sql<number>`coalesce(sum(${aiRequests.costUsd}), 0)::float8`,
  pricedRequests: sql<number>`count(${aiRequests.costUsd})::int`,
}

/** Historie požadavků na AI (tabulka `ai_requests`) – společná pro všechny hry */
export class AiRequestLog {
  constructor(private readonly db: Db) {}

  async record(record: AiRequestRecord): Promise<number> {
    const int = (value: number | null) => (value === null ? null : Math.round(value))
    const [row] = await this.db
      .insert(aiRequests)
      .values({
        provider: record.provider,
        model: record.model,
        purpose: record.meta?.purpose ?? 'other',
        gameName: record.meta?.game ?? null,
        sceneTitle: record.meta?.scene ?? null,
        status: record.status,
        error: record.error,
        responseText: record.responseText,
        durationMs: Math.round(record.durationMs),
        promptTokens: int(record.usage.promptTokens),
        completionTokens: int(record.usage.completionTokens),
        reasoningTokens: int(record.usage.reasoningTokens),
        costUsd: record.usage.costUsd,
        maxTokens: Math.round(record.maxTokens),
        promptChars: record.promptChars,
        responseChars: record.responseChars,
        generationRunId: record.meta?.generationRunId ?? null,
      })
      .returning({ id: aiRequests.id })
    return row.id
  }

  /** Stránka historie od nejnovějšího (`before` = id, od kterého pokračovat ke starším) + souhrny */
  async list(options: { limit?: number; before?: number; now?: Date } = {}): Promise<AiRequestsResponse> {
    const limit = Math.min(Math.max(options.limit ?? 100, 1), 500)
    const tenant = eq(aiRequests.tenantId, DEFAULT_TENANT)
    const rows = await this.db
      .select()
      .from(aiRequests)
      .where(options.before === undefined ? tenant : and(tenant, lt(aiRequests.id, options.before)))
      .orderBy(desc(aiRequests.id))
      .limit(limit + 1)

    const midnight = new Date(options.now ?? new Date())
    midnight.setHours(0, 0, 0, 0)
    const [total] = await this.db.select(totalsColumns).from(aiRequests).where(tenant)
    const [today] = await this.db.select(totalsColumns).from(aiRequests).where(and(tenant, gte(aiRequests.createdAt, midnight)))
    const byModel = await this.db
      .select({ provider: aiRequests.provider, model: aiRequests.model, ...totalsColumns })
      .from(aiRequests)
      .where(tenant)
      .groupBy(aiRequests.provider, aiRequests.model)
      .orderBy(desc(sql`count(*)`))

    return {
      items: rows.slice(0, limit).map(toRequest),
      hasMore: rows.length > limit,
      today: today satisfies AiUsageTotals,
      total: total satisfies AiUsageTotals,
      byModel,
    }
  }
}
