import { sql } from 'drizzle-orm'
import { boolean, doublePrecision, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core'

/**
 * Schéma Postgresu (v2, viz docs/ARCHITECTURE_V2.md §3).
 *
 * - `entities` je jedna tabulka pro všechny druhy entit (postava, vypravěč, scéna, místo, sezení, poznámkový list);
 *   společné věci jsou sloupce, zbytek je `fields` (JSONB) validovaný Zod schématem per `kind` (viz kinds.ts).
 * - `links` jsou generické hrany mezi entitami; `kind` hrany = název pole v API (`characters`, `location`, `parent`, …).
 * - `tenant_id` je zatím konstanta – připravuje multi-tenant SaaS.
 */

export const DEFAULT_TENANT = 'local'

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
}

export const games = pgTable(
  'games',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id').notNull().default(DEFAULT_TENANT),
    name: text('name').notNull(),
    /** Volné poznámky hráče (tělo game.md v1) – aplikace je nemění */
    notes: text('notes').notNull().default(''),
    /** Popis pravidel hry pod příběhem (GameSettings.rules) */
    rules: text('rules').notNull().default(''),
    /** Jednotný název vypravěče kampaně (GameSettings.narratorName); prázdné = výchozí „Vypravěč“ */
    narratorName: text('narrator_name').notNull().default(''),
    /** Knihovna písem prózy kampaně (GameSettings.proseFonts – pole ProseFontPreset) */
    proseFonts: jsonb('prose_fonts').notNull().default([]),
    /** Nastavení zobrazení a výchozích hodnot kampaně (GameSettings.preferences – CampaignPreferences; chybějící klíč = výchozí) */
    preferences: jsonb('preferences').notNull().default({}),
    /** Rozepsané herní sezení (SessionDraft – historie stopek, hodnocení, popis); null = žádné */
    sessionDraft: jsonb('session_draft'),
    /** Nastavení AI kampaně (GameAiConfig – seznam AI a jejich přiřazení k použitím); null = výchozí dvě AI */
    aiConfig: jsonb('ai_config'),
    /** Stav modulů kampaně (GameModulesState – id modulu → { enabled, settings }); záznamy neznámých modulů se nemažou */
    modules: jsonb('modules').notNull().default({}),
    /** Pozadí hry: buď lokální asset, nebo vzdálená URL (nejvýš jedno) */
    backgroundAssetId: text('background_asset_id'),
    backgroundUrl: text('background_url'),
    ...timestamps,
  },
  table => [uniqueIndex('games_tenant_name_idx').on(table.tenantId, sql`lower(${table.name})`)],
)

export const entities = pgTable(
  'entities',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id').notNull().default(DEFAULT_TENANT),
    gameId: text('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    /** Zobrazované jméno / název; u sezení String(startedAt) */
    name: text('name').notNull(),
    aliases: text('aliases').array().notNull().default(sql`'{}'::text[]`),
    /** Data specifická pro `kind`, tvar určuje Zod schéma dané verze */
    fields: jsonb('fields').notNull().default({}),
    schemaVersion: integer('schema_version').notNull().default(1),
    /** Obrázek entity (portrét, obrázek scény/místa): lokální asset nebo vzdálená URL */
    imageAssetId: text('image_asset_id'),
    imageUrl: text('image_url'),
    /** Text vlastněný uživatelem (poznámky) – AI do něj nezasahuje */
    notes: text('notes').notNull().default(''),
    /** Text vlastněný AI („aktuální stav“ entity; u místa jeho stav) */
    aiState: text('ai_state').notNull().default(''),
    /** Pořadí v seznamu (postavy/vypravěči v pásu, scény 1..n) */
    sortOrder: integer('sort_order').notNull().default(0),
    ...timestamps,
  },
  table => [
    index('entities_game_kind_idx').on(table.gameId, table.kind),
    uniqueIndex('entities_game_kind_name_idx').on(table.gameId, table.kind, sql`lower(${table.name})`),
  ],
)

export const links = pgTable(
  'links',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    gameId: text('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    fromId: text('from_id')
      .notNull()
      .references(() => entities.id, { onDelete: 'cascade' }),
    toId: text('to_id')
      .notNull()
      .references(() => entities.id, { onDelete: 'cascade' }),
    /** Význam hrany z pohledu zdrojové entity (`characters`, `aiCharacters`, `remoteCharacters`, `location`, `parent`, …) */
    kind: text('kind').notNull(),
    /** Pořadí v rámci (from, kind) – seznamy postav scény apod. */
    position: integer('position').notNull().default(0),
    /** Doplňková data hrany – věta vazby `related` (`RelatedLinkData` v `kinds.ts`) */
    data: jsonb('data'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  table => [
    uniqueIndex('links_from_kind_to_idx').on(table.fromId, table.kind, table.toId),
    index('links_to_idx').on(table.toId),
  ],
)

export const sceneEntries = pgTable(
  'scene_entries',
  {
    /** Id záznamu (generuje FE / import); unikátní v rámci scény */
    id: text('id').notNull(),
    gameId: text('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    sceneId: text('scene_id')
      .notNull()
      .references(() => entities.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    /** 'character' | 'narrator' | 'background' (změna pozadí scény, `text` = ImageRef, bez mluvčího) */
    speakerKind: text('speaker_kind').notNull(),
    /** Entita mluvčího; null = mluvčí bez entity (dočasná postava / starý zápis bez vypravěče) */
    speakerId: text('speaker_id').references(() => entities.id, { onDelete: 'set null' }),
    /** Snímek jména mluvčího – použije se, když `speakerId` chybí nebo byla entita smazána */
    speakerName: text('speaker_name'),
    text: text('text').notNull(),
    markdown: boolean('markdown').notNull().default(false),
    /** Text vygenerovala AI */
    ai: boolean('ai').notNull().default(false),
    /** Neposílat AI (`StoryEntry.noAi`) */
    noAi: boolean('no_ai').notNull().default(false),
    timestamp: timestamp('timestamp', { withTimezone: true, mode: 'date' }).notNull(),
  },
  table => [uniqueIndex('scene_entries_scene_id_idx').on(table.sceneId, table.id), index('scene_entries_scene_pos_idx').on(table.sceneId, table.position)],
)

/**
 * Dokument editoru (TipTap/ProseMirror JSON strom bloků), jeden řádek na entitu: próza scény v režimu `prose`
 * a obsah poznámkového listu (`kind = 'note'`). `scene_id` je tedy id scény nebo poznámky (historický název sloupce).
 */
export const sceneDocuments = pgTable('scene_documents', {
  sceneId: text('scene_id')
    .primaryKey()
    .references(() => entities.id, { onDelete: 'cascade' }),
  gameId: text('game_id')
    .notNull()
    .references(() => games.id, { onDelete: 'cascade' }),
  doc: jsonb('doc').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
})

export const assets = pgTable(
  'assets',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id').notNull().default(DEFAULT_TENANT),
    gameId: text('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    mime: text('mime').notNull(),
    /** Přípona včetně tečky (`.png`) – součást veřejné cesty `assets/<id><ext>` */
    ext: text('ext').notNull(),
    size: integer('size').notNull(),
    sha256: text('sha256').notNull(),
    /** Klíč v AssetStore (`ab/cd/<sha256><ext>`) */
    storageKey: text('storage_key').notNull(),
    /** Původní název souboru (informativně) */
    originalName: text('original_name'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  table => [index('assets_game_idx').on(table.gameId)],
)

export const events = pgTable(
  'events',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    tenantId: text('tenant_id').notNull().default(DEFAULT_TENANT),
    gameId: text('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    sceneId: text('scene_id'),
    kind: text('kind').notNull(),
    payload: jsonb('payload').notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  // Historie grafu (`graph.change`) se čte podle druhu události a filtruje nad `payload`
  table => [index('events_game_created_idx').on(table.gameId, table.createdAt), index('events_game_kind_idx').on(table.gameId, table.kind, table.id)],
)

/**
 * Vlastní data modulů (docs/ARCHITECTURE_MODULES.md §5.2). `entity_id` null = data kampaně, jinak rozšíření entity;
 * kolekce mají `key = '<kolekce>/<id>'`. Tvar `data` určuje specifikace z manifestu modulu (verze + migrace + Zod).
 */
export const moduleData = pgTable(
  'module_data',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    tenantId: text('tenant_id').notNull().default(DEFAULT_TENANT),
    gameId: text('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    moduleId: text('module_id').notNull(),
    entityId: text('entity_id').references(() => entities.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    data: jsonb('data').notNull(),
    schemaVersion: integer('schema_version').notNull().default(1),
    ...timestamps,
  },
  table => [
    uniqueIndex('module_data_game_module_entity_key_idx').on(table.gameId, table.moduleId, sql`coalesce(${table.entityId}, '')`, table.key),
    index('module_data_game_module_key_idx').on(table.gameId, table.moduleId, table.key),
  ],
)

/** Data modulů společná pro celou aplikaci (`scope: 'app'`) – mimo kampaně, takže přežijí smazání kterékoli z nich */
export const moduleAppData = pgTable(
  'module_app_data',
  {
    tenantId: text('tenant_id').notNull().default(DEFAULT_TENANT),
    moduleId: text('module_id').notNull(),
    key: text('key').notNull(),
    data: jsonb('data').notNull(),
    schemaVersion: integer('schema_version').notNull().default(1),
    ...timestamps,
  },
  table => [uniqueIndex('module_app_data_tenant_module_key_idx').on(table.tenantId, table.moduleId, table.key)],
)

/**
 * Historie všech požadavků na AI (úspěšných i neúspěšných) – jen metadata; text odpovědi se ukládá pouze u neúspěšných
 * požadavků (`response_text`), texty promptů nikdy.
 * Hra a scéna jsou zapsané názvem (ne cizím klíčem), aby historie přežila jejich přejmenování či smazání.
 */
export const aiRequests = pgTable(
  'ai_requests',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    tenantId: text('tenant_id').notNull().default(DEFAULT_TENANT),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    provider: text('provider').notNull(),
    model: text('model').notNull(),
    /** K čemu požadavek sloužil (AiRequestPurpose) */
    purpose: text('purpose').notNull(),
    gameName: text('game_name'),
    sceneTitle: text('scene_title'),
    /** `ok` | `error` (požadavek selhal) | `rejected` (odpověď přišla, ale nešla použít) */
    status: text('status').notNull(),
    error: text('error'),
    /** Celá odpověď providera / modelu u neúspěšného požadavku (tělo chyby, odmítnutí, nezpracovatelný text); u úspěšného null */
    responseText: text('response_text'),
    durationMs: integer('duration_ms').notNull(),
    /** Spotřeba hlášená providerem; null = provider ji neuvedl (např. požadavek selhal) */
    promptTokens: integer('prompt_tokens'),
    completionTokens: integer('completion_tokens'),
    /** Část výstupních tokenů spotřebovaná uvažováním modelu */
    reasoningTokens: integer('reasoning_tokens'),
    /** Cena v USD hlášená providerem; null = provider cenu neposílá */
    costUsd: doublePrecision('cost_usd'),
    /** Limit délky odpovědi poslaný s požadavkem */
    maxTokens: integer('max_tokens').notNull(),
    promptChars: integer('prompt_chars').notNull(),
    responseChars: integer('response_chars').notNull(),
    /** Běh generování, ze kterého požadavek vznikl (bez FK – běhy se ořezávají) */
    generationRunId: text('generation_run_id'),
  },
  table => [index('ai_requests_created_idx').on(table.createdAt)],
)

/**
 * Záznamy běhů generátorů (docs/ARCHITECTURE_AI_GENERATION.md §6) – pracovní stopa, ořezává se na posledních N běhů
 * kampaně. `trace` = `GenerationTrace` z `@solo-rpg/shared`.
 */
export const generationRuns = pgTable(
  'generation_runs',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id').notNull().default(DEFAULT_TENANT),
    gameId: text('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    sceneId: text('scene_id')
      .notNull()
      .references(() => entities.id, { onDelete: 'cascade' }),
    moduleId: text('module_id').notNull(),
    generatorId: text('generator_id').notNull(),
    /** Bez FK – rodič může zmizet ořezem */
    parentRunId: text('parent_run_id'),
    /** `ok` | `error` | `rejected` */
    status: text('status').notNull(),
    error: text('error'),
    secret: boolean('secret').notNull().default(false),
    input: jsonb('input').notNull(),
    output: jsonb('output'),
    trace: jsonb('trace').notNull(),
    durationMs: integer('duration_ms').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  table => [index('generation_runs_game_created_idx').on(table.gameId, table.createdAt.desc()), index('generation_runs_scene_created_idx').on(table.sceneId, table.createdAt.desc())],
)

/** Skrytá paměť scény – „co ví jen vypravěč“ (docs/ARCHITECTURE_AI_GENERATION.md §7); data jádra, přežije vypnutí modulu */
export const sceneMemory = pgTable(
  'scene_memory',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id').notNull().default(DEFAULT_TENANT),
    gameId: text('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    sceneId: text('scene_id')
      .notNull()
      .references(() => entities.id, { onDelete: 'cascade' }),
    moduleId: text('module_id').notNull(),
    generatorId: text('generator_id').notNull(),
    /** Běh, ze kterého položka vznikla (bez FK) */
    runId: text('run_id'),
    /** Smí vidět hráč – nesmí nic prozradit */
    title: text('title').notNull(),
    /** To, co dostane AI */
    markdown: text('markdown').notNull(),
    /** Strukturovaná podoba pro modul, který položku zapsal */
    data: jsonb('data'),
    revealed: boolean('revealed').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  table => [index('scene_memory_scene_created_idx').on(table.sceneId, table.createdAt)],
)

export type GameRow = typeof games.$inferSelect
export type EntityRow = typeof entities.$inferSelect
export type LinkRow = typeof links.$inferSelect
export type SceneEntryRow = typeof sceneEntries.$inferSelect
export type SceneDocumentRow = typeof sceneDocuments.$inferSelect
export type AssetRow = typeof assets.$inferSelect

/** Nastavení společná pro celou aplikaci (ne pro kampaň) – jeden JSON per klíč, tvar hlídá Zod schéma klíče */
export const appSettings = pgTable(
  'app_settings',
  {
    tenantId: text('tenant_id').notNull().default(DEFAULT_TENANT),
    key: text('key').notNull(),
    data: jsonb('data').notNull(),
    ...timestamps,
  },
  table => [uniqueIndex('app_settings_tenant_key_idx').on(table.tenantId, table.key)],
)
