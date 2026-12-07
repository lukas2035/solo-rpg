import { and, asc, desc, eq, sql } from 'drizzle-orm'
import type { GenerationRun, GenerationRunStatus, GenerationRunSummary, GenerationTrace, SceneMemoryItem } from '@solo-rpg/shared'
import { NotFoundError } from '../vault/StorageProvider.js'
import type { Db } from './db.js'
import { entities, generationRuns, sceneMemory, type GameRow } from './schema.js'

type RunRow = typeof generationRuns.$inferSelect
type MemoryRow = typeof sceneMemory.$inferSelect

export interface NewGenerationRun {
  id: string
  gameId: string
  sceneId: string
  moduleId: string
  generatorId: string
  parentRunId: string | null
  status: GenerationRunStatus
  error: string | null
  secret: boolean
  input: unknown
  output: unknown
  trace: GenerationTrace
  durationMs: number
}

export interface NewSceneMemoryItem {
  id: string
  gameId: string
  sceneId: string
  moduleId: string
  generatorId: string
  runId: string | null
  title: string
  markdown: string
  data: unknown
}

const toSummary = (row: Pick<RunRow, keyof GenerationRunSummary>): GenerationRunSummary => ({
  id: row.id,
  sceneId: row.sceneId,
  moduleId: row.moduleId,
  generatorId: row.generatorId,
  parentRunId: row.parentRunId,
  status: row.status as GenerationRunStatus,
  error: row.error,
  secret: row.secret,
  durationMs: row.durationMs,
  createdAt: row.createdAt.getTime(),
})

const toRun = (row: RunRow): GenerationRun => ({
  ...toSummary(row),
  input: row.input,
  output: row.output ?? null,
  trace: row.trace as GenerationTrace,
})

const toMemory = (row: MemoryRow): SceneMemoryItem => ({
  id: row.id,
  sceneId: row.sceneId,
  moduleId: row.moduleId,
  generatorId: row.generatorId,
  runId: row.runId,
  title: row.title,
  markdown: row.markdown,
  data: row.data ?? undefined,
  revealed: row.revealed,
  createdAt: row.createdAt.getTime(),
})

const summaryColumns = {
  id: generationRuns.id,
  sceneId: generationRuns.sceneId,
  moduleId: generationRuns.moduleId,
  generatorId: generationRuns.generatorId,
  parentRunId: generationRuns.parentRunId,
  status: generationRuns.status,
  error: generationRuns.error,
  secret: generationRuns.secret,
  durationMs: generationRuns.durationMs,
  createdAt: generationRuns.createdAt,
}

/**
 * Záznamy běhů generátorů a skrytá paměť scén v Postgresu (docs/ARCHITECTURE_AI_GENERATION.md §6, §7).
 * O modulech nic neví – oprávnění (který modul smí co) hlídá host.
 */
export class GenerationRepository {
  constructor(
    private readonly db: Db,
    /** Řádek hry podle názvu (case-insensitive, v rámci tenanta) – `PostgresProvider.getGameRow` */
    private readonly findGame: (name: string) => Promise<GameRow | null>,
  ) {}

  async gameId(name: string): Promise<string> {
    const row = await this.findGame(name)
    if (!row) throw new NotFoundError(`Hra „${name}“ neexistuje.`)
    return row.id
  }

  /** Zda je `sceneId` scéna kampaně */
  async sceneExists(gameId: string, sceneId: string): Promise<boolean> {
    const [row] = await this.db
      .select({ one: sql<number>`1` })
      .from(entities)
      .where(and(eq(entities.gameId, gameId), eq(entities.id, sceneId), eq(entities.kind, 'scene')))
      .limit(1)
    return row !== undefined
  }

  async insertRun(run: NewGenerationRun): Promise<void> {
    await this.db.insert(generationRuns).values({ ...run, output: run.output ?? null })
  }

  /** Smaže běhy kampaně starší než nejnovějších `keep` */
  async pruneRuns(gameId: string, keep: number): Promise<void> {
    await this.db.execute(sql`
      delete from generation_runs where id in (
        select id from generation_runs where game_id = ${gameId} order by created_at desc, id desc offset ${keep}
      )
    `)
  }

  async countRuns(gameId: string): Promise<number> {
    const [row] = await this.db.select({ count: sql<number>`count(*)::int` }).from(generationRuns).where(eq(generationRuns.gameId, gameId))
    return row?.count ?? 0
  }

  /** Celý běh kampaně; null = neexistuje */
  async getRun(gameId: string, runId: string): Promise<GenerationRun | null> {
    const [row] = await this.db
      .select()
      .from(generationRuns)
      .where(and(eq(generationRuns.gameId, gameId), eq(generationRuns.id, runId)))
      .limit(1)
    return row ? toRun(row) : null
  }

  /** Metadata běhů kampaně od nejnovějšího, volitelně jen jedné scény */
  async listRuns(gameId: string, options: { sceneId?: string; limit: number }): Promise<GenerationRunSummary[]> {
    const rows = await this.db
      .select(summaryColumns)
      .from(generationRuns)
      .where(options.sceneId ? and(eq(generationRuns.gameId, gameId), eq(generationRuns.sceneId, options.sceneId)) : eq(generationRuns.gameId, gameId))
      .orderBy(desc(generationRuns.createdAt), desc(generationRuns.id))
      .limit(options.limit)
    return rows.map(toSummary)
  }

  async addMemory(item: NewSceneMemoryItem): Promise<SceneMemoryItem> {
    const [row] = await this.db
      .insert(sceneMemory)
      .values({ ...item, data: item.data ?? null })
      .returning()
    return toMemory(row!)
  }

  /** Položky skryté paměti scény od nejstarší, včetně obsahu */
  async listMemory(gameId: string, sceneId: string): Promise<SceneMemoryItem[]> {
    const rows = await this.db
      .select()
      .from(sceneMemory)
      .where(and(eq(sceneMemory.gameId, gameId), eq(sceneMemory.sceneId, sceneId)))
      .orderBy(asc(sceneMemory.createdAt), asc(sceneMemory.id))
    return rows.map(toMemory)
  }

  async getMemory(gameId: string, itemId: string): Promise<SceneMemoryItem | null> {
    const [row] = await this.db
      .select()
      .from(sceneMemory)
      .where(and(eq(sceneMemory.gameId, gameId), eq(sceneMemory.id, itemId)))
      .limit(1)
    return row ? toMemory(row) : null
  }

  /** Označí položku scény jako odkrytou; null = ve scéně taková není */
  async revealMemory(gameId: string, sceneId: string, itemId: string): Promise<SceneMemoryItem | null> {
    const [row] = await this.db
      .update(sceneMemory)
      .set({ revealed: true })
      .where(and(eq(sceneMemory.gameId, gameId), eq(sceneMemory.sceneId, sceneId), eq(sceneMemory.id, itemId)))
      .returning()
    return row ? toMemory(row) : null
  }

  /** Smaže položku; `scope` omezí mazání na scénu nebo modul. Vrací, zda něco smazal */
  async deleteMemory(gameId: string, itemId: string, scope: { sceneId: string } | { moduleId: string }): Promise<boolean> {
    const rows = await this.db
      .delete(sceneMemory)
      .where(
        and(
          eq(sceneMemory.gameId, gameId),
          eq(sceneMemory.id, itemId),
          'sceneId' in scope ? eq(sceneMemory.sceneId, scope.sceneId) : eq(sceneMemory.moduleId, scope.moduleId),
        ),
      )
      .returning({ id: sceneMemory.id })
    return rows.length > 0
  }
}
