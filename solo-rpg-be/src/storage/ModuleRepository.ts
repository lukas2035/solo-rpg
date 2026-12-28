import { and, eq, isNotNull, isNull, sql } from 'drizzle-orm'
import { gameModulesStateFrom, type EntityKind, type GameModulesState, type ModuleState } from '@solo-rpg/shared'
import { NotFoundError } from '../vault/StorageProvider.js'
import type { Db } from './db.js'
import { DEFAULT_TENANT, entities, events, games, generationRuns, moduleAppData, moduleData, type GameRow } from './schema.js'

/** Surový řádek `module_data` (bez validace – tu dělá host podle manifestu modulu) */
export interface ModuleDataRow {
  entityId: string | null
  key: string
  data: unknown
  schemaVersion: number
}

/**
 * Úložiště modulů v Postgresu (docs/ARCHITECTURE_MODULES.md §4.2, §5): stav modulů kampaně v `games.modules`
 * a vlastní data modulů v tabulce `module_data`. O manifestech nic neví – klíče a schémata hlídá host.
 */
export class ModuleRepository {
  constructor(
    private readonly db: Db,
    /** Řádek hry podle názvu (case-insensitive, v rámci tenanta) – `PostgresProvider.getGameRow` */
    private readonly findGame: (name: string) => Promise<GameRow | null>,
    private readonly tenantId: string = DEFAULT_TENANT,
  ) {}

  async gameId(name: string): Promise<string> {
    const row = await this.findGame(name)
    if (!row) throw new NotFoundError(`Hra „${name}“ neexistuje.`)
    return row.id
  }

  /** Stav modulů kampaně; neplatné záznamy se vynechají */
  async state(name: string): Promise<GameModulesState> {
    const row = await this.findGame(name)
    if (!row) throw new NotFoundError(`Hra „${name}“ neexistuje.`)
    return gameModulesStateFrom(row.modules)
  }

  /**
   * Atomicky upraví stav modulů kampaně: `change` dostane platný stav a vrátí změněné záznamy (null = klíč smazat).
   * Záznamy, které se nemění (i neznámé či neplatné – např. modul dočasně odebraný z kódu), zůstanou beze změny.
   */
  async updateModules(name: string, change: (state: GameModulesState) => Record<string, ModuleState | null>): Promise<GameModulesState> {
    const id = await this.gameId(name)
    return this.db.transaction(async tx => {
      const [row] = await tx.select({ modules: games.modules }).from(games).where(eq(games.id, id)).for('update')
      if (!row) throw new NotFoundError(`Hra „${name}“ neexistuje.`)
      const raw: Record<string, unknown> = row.modules && typeof row.modules === 'object' && !Array.isArray(row.modules) ? { ...(row.modules as Record<string, unknown>) } : {}
      const changes = change(gameModulesStateFrom(raw))
      for (const [moduleId, value] of Object.entries(changes)) {
        if (value === null) delete raw[moduleId]
        else raw[moduleId] = value
      }
      await tx.update(games).set({ modules: raw }).where(eq(games.id, id))
      return gameModulesStateFrom(raw)
    })
  }

  private target(gameId: string, moduleId: string, key: string, entityId: string | null) {
    return and(eq(moduleData.gameId, gameId), eq(moduleData.moduleId, moduleId), eq(moduleData.key, key), entityId === null ? isNull(moduleData.entityId) : eq(moduleData.entityId, entityId))
  }

  async getData(gameId: string, moduleId: string, key: string, entityId: string | null): Promise<ModuleDataRow | null> {
    const [row] = await this.db
      .select({ entityId: moduleData.entityId, key: moduleData.key, data: moduleData.data, schemaVersion: moduleData.schemaVersion })
      .from(moduleData)
      .where(this.target(gameId, moduleId, key, entityId))
      .limit(1)
    return row ?? null
  }

  async setData(gameId: string, moduleId: string, key: string, entityId: string | null, data: unknown, schemaVersion: number): Promise<void> {
    // Unikátní index je nad výrazem `coalesce(entity_id, '')` – drizzle `onConflictDoUpdate` na výraz neumí cílit
    await this.db.execute(sql`
      insert into module_data (game_id, module_id, entity_id, key, data, schema_version)
      values (${gameId}, ${moduleId}, ${entityId}, ${key}, ${JSON.stringify(data)}::jsonb, ${schemaVersion})
      on conflict (game_id, module_id, coalesce(entity_id, ''), key)
      do update set data = excluded.data, schema_version = excluded.schema_version, updated_at = now()
    `)
  }

  async deleteData(gameId: string, moduleId: string, key: string, entityId: string | null): Promise<void> {
    await this.db.delete(moduleData).where(this.target(gameId, moduleId, key, entityId))
  }

  /** Řádky s klíčem začínajícím `prefix` (položky kolekce) */
  async listData(gameId: string, moduleId: string, prefix: string, entityId: string | null): Promise<ModuleDataRow[]> {
    return this.db
      .select({ entityId: moduleData.entityId, key: moduleData.key, data: moduleData.data, schemaVersion: moduleData.schemaVersion })
      .from(moduleData)
      .where(and(eq(moduleData.gameId, gameId), eq(moduleData.moduleId, moduleId), sql`starts_with(${moduleData.key}, ${prefix})`, entityId === null ? isNull(moduleData.entityId) : eq(moduleData.entityId, entityId)))
      .orderBy(moduleData.key)
  }

  /** Hodnota klíče u všech entit, které ji mají */
  async byEntity(gameId: string, moduleId: string, key: string): Promise<ModuleDataRow[]> {
    return this.db
      .select({ entityId: moduleData.entityId, key: moduleData.key, data: moduleData.data, schemaVersion: moduleData.schemaVersion })
      .from(moduleData)
      .where(and(eq(moduleData.gameId, gameId), eq(moduleData.moduleId, moduleId), eq(moduleData.key, key), isNotNull(moduleData.entityId)))
  }

  // ---------- data společná pro celou aplikaci (`scope: 'app'`) ----------

  private readonly appColumns = { entityId: sql<null>`null`, key: moduleAppData.key, data: moduleAppData.data, schemaVersion: moduleAppData.schemaVersion }

  private appTarget(moduleId: string, key: string) {
    return and(eq(moduleAppData.tenantId, this.tenantId), eq(moduleAppData.moduleId, moduleId), eq(moduleAppData.key, key))
  }

  async getAppData(moduleId: string, key: string): Promise<ModuleDataRow | null> {
    const [row] = await this.db.select(this.appColumns).from(moduleAppData).where(this.appTarget(moduleId, key)).limit(1)
    return row ?? null
  }

  async setAppData(moduleId: string, key: string, data: unknown, schemaVersion: number): Promise<void> {
    await this.db
      .insert(moduleAppData)
      .values({ tenantId: this.tenantId, moduleId, key, data, schemaVersion })
      .onConflictDoUpdate({ target: [moduleAppData.tenantId, moduleAppData.moduleId, moduleAppData.key], set: { data, schemaVersion, updatedAt: sql`now()` } })
  }

  async deleteAppData(moduleId: string, key: string): Promise<void> {
    await this.db.delete(moduleAppData).where(this.appTarget(moduleId, key))
  }

  async listAppData(moduleId: string, prefix: string): Promise<ModuleDataRow[]> {
    return this.db
      .select(this.appColumns)
      .from(moduleAppData)
      .where(and(eq(moduleAppData.tenantId, this.tenantId), eq(moduleAppData.moduleId, moduleId), sql`starts_with(${moduleAppData.key}, ${prefix})`))
      .orderBy(moduleAppData.key)
  }

  /** Smaže všechna data modulu v kampani včetně jeho událostí (`module.<id>.*`) a záznamů běhů generátorů; skrytou paměť scén nechá */
  async deleteAll(gameId: string, moduleId: string): Promise<void> {
    await this.db.transaction(async tx => {
      await tx.delete(moduleData).where(and(eq(moduleData.gameId, gameId), eq(moduleData.moduleId, moduleId)))
      await tx.delete(events).where(and(eq(events.gameId, gameId), sql`starts_with(${events.kind}, ${`module.${moduleId}.`})`))
      await tx.delete(generationRuns).where(and(eq(generationRuns.gameId, gameId), eq(generationRuns.moduleId, moduleId)))
    })
  }

  /** Zda má modul v kampani nějaká data, události (`module.<id>.*`) nebo běhy generátorů – tedy co by smazal `deleteAll` */
  async hasData(gameId: string, moduleId: string): Promise<boolean> {
    const [data] = await this.db
      .select({ one: sql<number>`1` })
      .from(moduleData)
      .where(and(eq(moduleData.gameId, gameId), eq(moduleData.moduleId, moduleId)))
      .limit(1)
    if (data) return true
    const [run] = await this.db
      .select({ one: sql<number>`1` })
      .from(generationRuns)
      .where(and(eq(generationRuns.gameId, gameId), eq(generationRuns.moduleId, moduleId)))
      .limit(1)
    if (run) return true
    const [event] = await this.db
      .select({ one: sql<number>`1` })
      .from(events)
      .where(and(eq(events.gameId, gameId), sql`starts_with(${events.kind}, ${`module.${moduleId}.`})`))
      .limit(1)
    return event !== undefined
  }

  /** Druh entity v kampani; null = entita v kampani není */
  async entityKind(gameId: string, entityId: string): Promise<EntityKind | null> {
    const [row] = await this.db.select({ kind: entities.kind }).from(entities).where(and(eq(entities.gameId, gameId), eq(entities.id, entityId))).limit(1)
    return (row?.kind as EntityKind | undefined) ?? null
  }
}
