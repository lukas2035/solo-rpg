import { and, asc, desc, eq, inArray, isNotNull, ne, sql } from 'drizzle-orm'
import { z } from 'zod'
import type {
  Character,
  CharacterInput,
  GameDetail,
  GameMeta,
  GameSession,
  GameSessionInput,
  GameSettings,
  GameSetup,
  LocationInput,
  Narrator,
  NarratorInput,
  Note,
  NoteInput,
  ProseDoc,
  ProseImage,
  ProseSound,
  SoundKind,
  ImageUse,
  SceneInput,
  SceneMeta,
  SessionDraft,
  GameAiConfig,
  GraphAuthor,
  GraphChange,
  GraphChangesQuery,
  GraphEntity,
  GraphEntityCreateInput,
  GraphEntityKind,
  GraphEntityUpdateInput,
  GraphLink,
  GraphLinkInput,
  GraphOrigin,
  GraphSnapshot,
  GraphWriteResult,
  StoryEntry,
  StoryLocation,
} from '@solo-rpg/shared'
import { GraphChangesQuerySchema, GraphEntityCreateInputSchema, GraphEntityUpdateInputSchema, GraphLinkInputSchema, GraphOriginSchema } from '@solo-rpg/shared'
import { campaignNarratorName, campaignPreferencesFrom, DEFAULT_PROSE_BACKGROUND, defaultGameAiConfig, GameAiConfigSchema, gameModulesStateFrom, pruneModuleUsage, upgradeGameAiConfig, validateGameAiConfig, fullName, isRemoteImage, isValidGameName, PROSE_FONT_LIGHT, ProseFontPresetSchema, proseImageRefs, proseSoundRefs, remapProseImages, SessionDraftSchema, SOUND_KINDS, SoundKindSchema, updateProseSounds } from '@solo-rpg/shared'
import { ConflictError, NotFoundError, ValidationError, type AssetInput, type GameEvent, type GameEventInput, type StorageProvider } from '../vault/StorageProvider.js'
import { audioExtension, audioMimeType, imageExtension, safeFileName } from '../vault/fsUtils.js'
import { assetKey, sha256, type AssetStore } from './AssetStore.js'
import type { Db } from './db.js'
import { ENTITY_KINDS, newId, type EntityKind } from './ids.js'
import { currentVersion, EMPTY_GRAPH_FIELDS, GRAPH_KINDS, parseFields, RelatedLinkData, type FieldsOf } from './kinds.js'
import { EntitySnapshotSchema, GRAPH_CHANGE_EVENT, GraphChangePayload, joinNotes, LinkInfoSchema, normalizeAliases, splitCharacterName, toGraphChange, type ChangeDraft, type EntitySnapshot } from './graph.js'
import { assets, DEFAULT_TENANT, entities, events, games, links, sceneDocuments, sceneEntries, type EntityRow, type GameRow, type LinkRow } from './schema.js'

/** Veřejná cesta lokálního obrázku (`ImageRef`) – FE ji skládá do URL `/vault/<hra>/assets/<id><ext>` */
export const ASSET_PATH_PREFIX = 'assets/'

/** Stejný klíč jako v1 (bez znaků nepovolených v názvu souboru, bez rozlišení velikosti) – kvůli chování importovaných dat */
export function nameKey(name: string): string {
  return safeFileName(name).toLocaleLowerCase('cs')
}

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]
type Executor = Db | Tx

function isGraphKind(kind: EntityKind): kind is GraphEntityKind {
  return (GRAPH_KINDS as readonly EntityKind[]).includes(kind)
}

/** Vstup z API přes Zod; chyba → ValidationError (400) */
function parseInput<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value)
  if (!parsed.success) throw new ValidationError(parsed.error.issues.map(i => i.message).join('; '))
  return parsed.data
}

/** Přepsaná `fields` mají vždy aktuální tvar → zapsat k nim i aktuální verzi podle `kind` řádku (jinak by se migrace pouštěla znovu) */
const CURRENT_VERSION_BY_KIND = sql<number>`CASE ${entities.kind} ${sql.join(
  ENTITY_KINDS.map(k => sql`WHEN ${k} THEN ${currentVersion(k)}::int`),
  sql` `,
)} END`

interface Entity<K extends EntityKind = EntityKind> {
  row: EntityRow
  kind: K
  fields: FieldsOf<K>
  /** Odchozí hrany podle druhu, seřazené podle `position` */
  out: Map<string, LinkRow[]>
}

/** Celá hra načtená do paměti – hry jsou malé (stovky entit), překlad jméno ↔ id je pak triviální. */
class Snapshot {
  readonly byId = new Map<string, Entity>()
  readonly byKind = new Map<EntityKind, Entity[]>()

  constructor(
    readonly game: GameRow,
    rows: EntityRow[],
    /** Všechny hrany hry */
    readonly links: LinkRow[],
    /** Počet záznamů per scéna (id scény → počet) */
    readonly entryCounts: ReadonlyMap<string, number> = new Map(),
    /** Postavy s replikou per scéna (id scény → id postav v pořadí první repliky) */
    readonly speakers: ReadonlyMap<string, readonly string[]> = new Map(),
  ) {
    for (const row of rows) {
      const kind = row.kind as EntityKind
      const entity: Entity = { row, kind, fields: parseFields(kind, row.fields, row.schemaVersion), out: new Map() }
      this.byId.set(row.id, entity)
      const list = this.byKind.get(kind) ?? []
      list.push(entity)
      this.byKind.set(kind, list)
    }
    for (const list of this.byKind.values()) list.sort((a, b) => a.row.sortOrder - b.row.sortOrder || a.row.createdAt.getTime() - b.row.createdAt.getTime())
    for (const link of [...links].sort((a, b) => a.position - b.position)) {
      const from = this.byId.get(link.fromId)
      if (!from) continue
      const list = from.out.get(link.kind) ?? []
      list.push(link)
      from.out.set(link.kind, list)
    }
  }

  list<K extends EntityKind>(kind: K): Entity<K>[] {
    return (this.byKind.get(kind) ?? []) as Entity<K>[]
  }

  get<K extends EntityKind>(kind: K, id: string): Entity<K> | undefined {
    const e = this.byId.get(id)
    return e && e.kind === kind ? (e as Entity<K>) : undefined
  }

  require<K extends EntityKind>(kind: K, id: string): Entity<K> {
    const e = this.get(kind, id)
    if (!e) throw new NotFoundError(`${KIND_LABEL[kind]} „${id}“ neexistuje.`)
    return e
  }

  /** Entity grafu (postavy, dějové linky, místa, ostatní) */
  graphEntities(): Entity<GraphEntityKind>[] {
    return GRAPH_KINDS.flatMap(kind => this.list(kind)) as Entity<GraphEntityKind>[]
  }

  requireGraph(id: string): Entity<GraphEntityKind> {
    const e = this.byId.get(id)
    if (!e || !isGraphKind(e.kind)) throw new NotFoundError(`Entita grafu „${id}“ neexistuje.`)
    return e as Entity<GraphEntityKind>
  }

  /** Vazba `related` mezi dvojicí entit bez ohledu na směr */
  relatedBetween(aId: string, bId: string): LinkRow | undefined {
    return this.byId.get(aId)?.out.get('related')?.find(l => l.toId === bId) ?? this.byId.get(bId)?.out.get('related')?.find(l => l.toId === aId)
  }

  /** Nadřazená linka / místo podle id: musí být stejného druhu, ne sama sebou a bez cyklu. Vrací id nebo null */
  resolveGraphParent(selfId: string | undefined, kind: 'storyline' | 'location', parentId: string | null | undefined): string | null {
    if (!parentId) return null
    const parent = this.get(kind, parentId)
    if (!parent) throw new NotFoundError(`${KIND_LABEL[kind]} „${parentId}“ neexistuje.`)
    if (parent.row.id === selfId) throw new ValidationError('Entita nemůže být nadřazená sama sobě.')
    const seen = new Set<string>()
    let cursor: Entity | null = parent
    while (cursor && !seen.has(cursor.row.id)) {
      seen.add(cursor.row.id)
      const next = this.one(cursor, 'parent')
      if (next && next.row.id === selfId) throw new ValidationError(`„${parent.row.name}“ leží uvnitř této entity – vznikl by cyklus.`)
      cursor = next
    }
    return parent.row.id
  }

  /** Najde entitu podle jména (klíč jako v1) */
  byName<K extends EntityKind>(kind: K, name: string): Entity<K> | undefined {
    const key = nameKey(name)
    return this.list(kind).find(e => nameKey(e.row.name) === key)
  }

  /** Jediná cílová entita hrany `kind`, nebo null */
  one(entity: Entity, kind: string): Entity | null {
    const link = entity.out.get(kind)?.[0]
    return link ? (this.byId.get(link.toId) ?? null) : null
  }

  /** Cílové entity hrany `kind` v pořadí */
  many(entity: Entity, kind: string): Entity[] {
    return (entity.out.get(kind) ?? []).flatMap(l => this.byId.get(l.toId) ?? [])
  }

  oneName(entity: Entity, kind: string): string | null {
    return this.one(entity, kind)?.row.name ?? null
  }

  manyNames(entity: Entity, kind: string): string[] {
    return this.many(entity, kind).map(e => e.row.name)
  }

  assertNameFree(kind: EntityKind, name: string, exceptId?: string): void {
    const key = nameKey(name)
    if (this.list(kind).some(e => e.row.id !== exceptId && nameKey(e.row.name) === key)) {
      throw new ConflictError(CONFLICT_MESSAGE[kind](name))
    }
  }

  /** Jména → id existujících entit daného druhu; neznámá vypustí, duplicity sloučí, případně vynechá `selfId` */
  resolveMany(kind: EntityKind, names: readonly string[] | undefined, selfId?: string): string[] {
    const result: string[] = []
    for (const raw of names ?? []) {
      const match = this.byName(kind, raw)
      if (match && match.row.id !== selfId && !result.includes(match.row.id)) result.push(match.row.id)
    }
    return result
  }

  resolveOne(kind: EntityKind, name: string | null | undefined): string | null {
    if (!name) return null
    return this.byName(kind, name)?.row.id ?? null
  }

  /**
   * Nadřazené místo: musí existovat, nesmí být místo samo a nesmí vzniknout cyklus. Vrací id rodiče nebo null.
   */
  resolveParentLocation(selfId: string | undefined, selfName: string, parentName: string | null | undefined): string | null {
    if (!parentName) return null
    const parent = this.byName('location', parentName)
    if (!parent) return null
    if (parent.row.id === selfId || nameKey(parent.row.name) === nameKey(selfName)) throw new ValidationError('Místo nemůže být nadřazené samo sobě.')
    const seen = new Set<string>()
    let cursor: Entity | null = parent
    while (cursor) {
      if (seen.has(cursor.row.id)) break
      seen.add(cursor.row.id)
      const next = this.one(cursor, 'parent')
      if (next && next.row.id === selfId) throw new ValidationError(`Místo „${parent.row.name}“ leží uvnitř tohoto místa – vznikl by cyklus.`)
      cursor = next
    }
    return parent.row.id
  }
}

const KIND_LABEL: Record<EntityKind, string> = {
  character: 'Postava',
  narrator: 'Vypravěč',
  scene: 'Scéna',
  location: 'Místo',
  session: 'Sezení',
  note: 'Poznámkový list',
  storyline: 'Dějová linka',
  other: 'Entita',
}

const CONFLICT_MESSAGE: Record<EntityKind, (name: string) => string> = {
  character: n => `Postava „${n}“ už existuje. Změň jméno nebo příjmení.`,
  narrator: n => `Vypravěč „${n}“ už existuje. Zvol jiné jméno.`,
  scene: n => `Scéna „${n}“ už existuje. Zvol jiný název.`,
  location: n => `Místo „${n}“ už existuje. Zvol jiný název.`,
  session: () => 'Sezení se stejným začátkem už existuje.',
  note: n => `Poznámkový list „${n}“ už existuje. Zvol jiný název.`,
  storyline: n => `Dějová linka „${n}“ už existuje. Zvol jiný název.`,
  other: n => `Entita „${n}“ už existuje. Zvol jiný název.`,
}

/** Lokální obrázek = asset uložený přes `saveAsset`; vzdálená URL se ukládá zvlášť */
interface ImageColumns {
  imageAssetId: string | null
  imageUrl: string | null
}

function imageRef(row: { imageAssetId: string | null; imageUrl: string | null }, assetPaths: Map<string, string>): string | null {
  if (row.imageUrl) return row.imageUrl
  if (row.imageAssetId) return assetPaths.get(row.imageAssetId) ?? null
  return null
}

function ms(date: Date): number {
  return date.getTime()
}

/**
 * Úložiště her v Postgresu (docs/ARCHITECTURE_V2.md §3). Implementuje v1 rozhraní `StorageProvider`, aby FE
 * zůstal beze změny; uvnitř jsou entity identifikované id a vazby jsou v tabulce `links`.
 */
export class PostgresProvider implements StorageProvider {
  constructor(
    private readonly db: Db,
    private readonly assetStore: AssetStore,
    private readonly tenantId: string = DEFAULT_TENANT,
  ) {}

  // ---------- načítání ----------

  private async findGameRow(exec: Executor, name: string): Promise<GameRow | null> {
    if (!isValidGameName(name)) throw new ValidationError(`Neplatný název hry: „${name}“`)
    const rows = await exec
      .select()
      .from(games)
      .where(and(eq(games.tenantId, this.tenantId), sql`lower(${games.name}) = lower(${name.trim()})`))
      .limit(1)
    return rows[0] ?? null
  }

  private async requireGameRow(exec: Executor, name: string): Promise<GameRow> {
    const row = await this.findGameRow(exec, name)
    if (!row) throw new NotFoundError(`Hra „${name}“ neexistuje.`)
    return row
  }

  private async loadSnapshot(exec: Executor, game: GameRow): Promise<Snapshot> {
    // Sekvenčně – uvnitř transakce je jeden klient a pg paralelní dotazy na něm nepodporuje
    const rows = await exec.select().from(entities).where(eq(entities.gameId, game.id))
    const linkRows = await exec.select().from(links).where(eq(links.gameId, game.id))
    // Změny pozadí (`background`) nejsou obsah scény – do počtu záznamů („má co shrnout“) se nepočítají
    const counts = await exec
      .select({ sceneId: sceneEntries.sceneId, count: sql<number>`count(*)::int` })
      .from(sceneEntries)
      .where(and(eq(sceneEntries.gameId, game.id), ne(sceneEntries.speakerKind, 'background')))
      .groupBy(sceneEntries.sceneId)
    const speakerRows = await exec
      .select({ sceneId: sceneEntries.sceneId, speakerId: sceneEntries.speakerId })
      .from(sceneEntries)
      .where(and(eq(sceneEntries.gameId, game.id), eq(sceneEntries.speakerKind, 'character'), isNotNull(sceneEntries.speakerId)))
      .groupBy(sceneEntries.sceneId, sceneEntries.speakerId)
      .orderBy(sql`min(${sceneEntries.position})`)
    const speakers = new Map<string, string[]>()
    for (const { sceneId, speakerId } of speakerRows) speakers.set(sceneId, [...(speakers.get(sceneId) ?? []), speakerId!])
    // Scény v režimu próza nemají záznamy – jako „má co shrnout“ se počítá dokument s textem
    const proseDocs = await exec
      .select({ sceneId: sceneDocuments.sceneId })
      .from(sceneDocuments)
      .where(and(eq(sceneDocuments.gameId, game.id), sql`${sceneDocuments.doc}::text like '%"text"%'`))
    const entryCounts = new Map(counts.map(c => [c.sceneId, c.count]))
    for (const { sceneId } of proseDocs) if (!entryCounts.has(sceneId)) entryCounts.set(sceneId, 1)
    return new Snapshot(game, rows, linkRows, entryCounts, speakers)
  }

  private async snapshot(exec: Executor, name: string): Promise<Snapshot> {
    return this.loadSnapshot(exec, await this.requireGameRow(exec, name))
  }

  /** Mapa id assetu → veřejná cesta `assets/<id><ext>` pro všechny assety hry */
  private async assetPaths(exec: Executor, gameId: string): Promise<Map<string, string>> {
    const rows = await exec.select({ id: assets.id, ext: assets.ext }).from(assets).where(eq(assets.gameId, gameId))
    return new Map(rows.map(r => [r.id, `${ASSET_PATH_PREFIX}${r.id}${r.ext}`]))
  }

  private async touchGame(exec: Executor, gameId: string): Promise<void> {
    await exec.update(games).set({ updatedAt: new Date() }).where(eq(games.id, gameId))
  }

  /** Spustí práci v transakci nad načtenou hrou, na konci aktualizuje `updated_at` hry */
  private async mutate<T>(name: string, work: (tx: Tx, snap: Snapshot, paths: Map<string, string>) => Promise<T>): Promise<T> {
    return this.db.transaction(async tx => {
      const game = await this.requireGameRow(tx, name)
      const snap = await this.loadSnapshot(tx, game)
      const paths = await this.assetPaths(tx, game.id)
      const result = await work(tx, snap, paths)
      await this.touchGame(tx, game.id)
      return result
    })
  }

  // ---------- obrázky ----------

  /**
   * Převede `ImageRef` z API na sloupce: vzdálená URL → `imageUrl`, `assets/<id><ext>` → `imageAssetId`
   * (asset musí patřit hře), jinak null. `undefined` = beze změny oproti `previous`.
   */
  private imageColumns(ref: string | null | undefined, paths: Map<string, string>, previous?: ImageColumns): ImageColumns {
    if (ref === undefined) return previous ?? { imageAssetId: null, imageUrl: null }
    if (ref === null) return { imageAssetId: null, imageUrl: null }
    if (isRemoteImage(ref)) return { imageAssetId: null, imageUrl: ref }
    for (const [id, p] of paths) if (p === ref) return { imageAssetId: id, imageUrl: null }
    // Cesta ve stylu v1 (`portraits/…`), kterou neznáme – ponechat beze změny, ať se nic neztratí
    return previous ?? { imageAssetId: null, imageUrl: null }
  }

  async saveAsset(name: string, asset: AssetInput): Promise<string> {
    const game = await this.requireGameRow(this.db, name)
    const path = await this.insertAsset(this.db, game.id, asset)
    await this.touchGame(this.db, game.id)
    return path
  }

  /** Druh assetu souborů modulu – mimo knihovny obrázků a zvuků (ty filtrují podle svých druhů) */
  private static moduleFileKind = (moduleId: string) => `module:${moduleId}`

  async saveModuleFile(name: string, moduleId: string, file: { filename: string; mimeType: string; data: Buffer }): Promise<string> {
    const game = await this.requireGameRow(this.db, name)
    return this.insertAsset(this.db, game.id, { ...file, kind: PostgresProvider.moduleFileKind(moduleId) })
  }

  async deleteModuleFile(name: string, moduleId: string, ref: string): Promise<void> {
    const game = await this.findGameRow(this.db, name)
    if (!game || !ref.startsWith(ASSET_PATH_PREFIX)) return
    const id = ref.slice(ASSET_PATH_PREFIX.length).replace(/\.[a-z0-9]+$/i, '')
    const rows = await this.db
      .select({ id: assets.id, storageKey: assets.storageKey })
      .from(assets)
      .where(and(eq(assets.gameId, game.id), eq(assets.id, id), eq(assets.kind, PostgresProvider.moduleFileKind(moduleId))))
      .limit(1)
    if (rows[0]) await this.deleteAssetRow(this.db, rows[0].id, rows[0].storageKey)
  }

  async deleteModuleFiles(name: string, moduleId: string): Promise<void> {
    const game = await this.findGameRow(this.db, name)
    if (!game) return
    const rows = await this.db
      .select({ id: assets.id, storageKey: assets.storageKey })
      .from(assets)
      .where(and(eq(assets.gameId, game.id), eq(assets.kind, PostgresProvider.moduleFileKind(moduleId))))
    for (const row of rows) await this.deleteAssetRow(this.db, row.id, row.storageKey)
  }

  /**
   * Uloží data do AssetStore a založí řádek v `assets`; vrací veřejnou cestu `assets/<id><ext>`.
   * `kind` = druh obrázku / zvuku, nebo `module:<id>` u souborů modulu (zvuk se pozná podle MIME typu).
   */
  private async insertAsset(exec: Executor, gameId: string, asset: Omit<AssetInput, 'kind'> & { kind: string }): Promise<string> {
    const sound = SoundKindSchema.safeParse(asset.kind).success || Boolean(asset.mimeType?.toLowerCase().startsWith('audio/'))
    const ext = sound ? audioExtension(asset.filename, asset.mimeType) : imageExtension(asset.filename, asset.mimeType)
    const hash = sha256(asset.data)
    const key = assetKey(hash, ext)
    const mime = sound ? audioMimeType(ext, asset.mimeType) : (asset.mimeType ?? 'application/octet-stream')
    await this.assetStore.put(key, asset.data, { contentType: mime })
    const id = newId('asset')
    await exec.insert(assets).values({
      id,
      tenantId: this.tenantId,
      gameId,
      kind: asset.kind,
      mime,
      ext,
      size: asset.data.byteLength,
      sha256: hash,
      storageKey: key,
      originalName: asset.filename,
    })
    return `${ASSET_PATH_PREFIX}${id}${ext}`
  }

  /** Smaže řádek assetu; soubor v AssetStore jen pokud stejný obsah nepoužívá jiný asset (klíč = hash obsahu) */
  private async deleteAssetRow(exec: Executor, assetId: string, storageKey: string): Promise<void> {
    await exec.delete(assets).where(eq(assets.id, assetId))
    const stillUsed = await exec.select({ id: assets.id }).from(assets).where(eq(assets.storageKey, storageKey)).limit(1)
    if (stillUsed.length === 0) await this.assetStore.delete(storageKey)
  }

  /** Metadata assetu podle veřejného názvu souboru `<id><ext>` (pro servírování přes HTTP) */
  async getAsset(name: string, file: string): Promise<{ id: string; mime: string; size: number; storageKey: string } | null> {
    const game = await this.findGameRow(this.db, name)
    if (!game) return null
    const id = file.replace(/\.[a-z0-9]+$/i, '')
    const rows = await this.db
      .select({ id: assets.id, mime: assets.mime, size: assets.size, storageKey: assets.storageKey, ext: assets.ext })
      .from(assets)
      .where(and(eq(assets.gameId, game.id), eq(assets.id, id)))
      .limit(1)
    const row = rows[0]
    return row && `${row.id}${row.ext}` === file ? row : null
  }

  /** Veřejná cesta assetu (`assets/<id><ext>`) podle id, null pokud neexistuje */
  async getAssetFile(name: string, assetId: string): Promise<string | null> {
    const game = await this.findGameRow(this.db, name)
    if (!game) return null
    const rows = await this.db.select({ ext: assets.ext }).from(assets).where(and(eq(assets.gameId, game.id), eq(assets.id, assetId))).limit(1)
    return rows[0] ? `${ASSET_PATH_PREFIX}${assetId}${rows[0].ext}` : null
  }

  // ---------- knihovna obrázků kampaně (portréty, próza, poznámky, pozadí scén) ----------

  /** Druhy assetů, které tvoří knihovnu obrázků: ilustrace v textu, pozadí stránky prózy, obrázky (pozadí) scén a portréty postav */
  private static readonly PROSE_ASSET_KINDS = ['illustration', 'texture', 'scene', 'portrait'] as const

  /**
   * Všechna místa v kampani, která odkazují na obrázek (včetně duplicit): portréty postav, obrázky v textech prózy
   * a poznámkových listů, pozadí stránek prózy, obrázky scén a změny pozadí uvnitř scén. Počítá se z aktuálního stavu,
   * takže použití v knihovně nemůže zastarat.
   */
  private async imageReferences(exec: Executor, snap: Snapshot, paths: ReadonlyMap<string, string>): Promise<{ ref: string; use: ImageUse; place: string }[]> {
    const refs: { ref: string; use: ImageUse; place: string }[] = []
    for (const character of snap.list('character')) {
      const image = character.row.imageAssetId ? paths.get(character.row.imageAssetId) : undefined
      if (image) refs.push({ ref: image, use: 'portrait', place: `Portrét: ${character.row.name}` })
    }
    // Dokumenty editoru: próza scény, nebo obsah poznámkového listu (podle druhu entity)
    const docs = await exec.select({ ownerId: sceneDocuments.sceneId, doc: sceneDocuments.doc }).from(sceneDocuments).where(eq(sceneDocuments.gameId, snap.game.id))
    for (const row of docs) {
      const owner = snap.byId.get(row.ownerId)
      const isNote = owner?.row.kind === 'note'
      const place = `${isNote ? 'Poznámky' : 'Próza'}: ${owner?.row.name ?? '?'}`
      for (const ref of proseImageRefs(row.doc as ProseDoc)) refs.push({ ref, use: isNote ? 'notes' : 'prose', place })
    }
    for (const scene of snap.list('scene')) {
      if (scene.fields.proseBackground.image) refs.push({ ref: scene.fields.proseBackground.image, use: 'background', place: `Pozadí stránky prózy: ${scene.row.name}` })
      const image = scene.row.imageAssetId ? paths.get(scene.row.imageAssetId) : undefined
      if (image) refs.push({ ref: image, use: 'background', place: `Pozadí scény: ${scene.row.name}` })
      for (const ref of scene.fields.gallery) refs.push({ ref, use: 'gallery', place: `Galerie fotopříběhu: ${scene.row.name}` })
    }
    // Změny pozadí uvnitř hraných scén (záznam `background`, text = ImageRef)
    const backgrounds = await exec
      .select({ sceneId: sceneEntries.sceneId, text: sceneEntries.text })
      .from(sceneEntries)
      .where(and(eq(sceneEntries.gameId, snap.game.id), eq(sceneEntries.speakerKind, 'background')))
    for (const row of backgrounds) refs.push({ ref: row.text, use: 'background', place: `Změna pozadí ve scéně: ${snap.byId.get(row.sceneId)?.row.name ?? '?'}` })
    return refs
  }

  async listProseImages(name: string): Promise<ProseImage[]> {
    const snap = await this.snapshot(this.db, name)
    const rows = await this.db
      .select({ id: assets.id, ext: assets.ext, size: assets.size, originalName: assets.originalName, createdAt: assets.createdAt })
      .from(assets)
      .where(and(eq(assets.gameId, snap.game.id), inArray(assets.kind, [...PostgresProvider.PROSE_ASSET_KINDS])))
      .orderBy(desc(assets.createdAt))
    const paths = await this.assetPaths(this.db, snap.game.id)
    const byRef = new Map<string, { uses: Record<ImageUse, number>; places: string[] }>()
    for (const { ref, use, place } of await this.imageReferences(this.db, snap, paths)) {
      const entry = byRef.get(ref) ?? { uses: { portrait: 0, background: 0, prose: 0, gallery: 0, notes: 0 }, places: [] }
      entry.uses[use]++
      if (!entry.places.includes(place)) entry.places.push(place)
      byRef.set(ref, entry)
    }
    return rows.map(r => {
      const path = `${ASSET_PATH_PREFIX}${r.id}${r.ext}`
      const found = byRef.get(path)
      const uses = found?.uses ?? { portrait: 0, background: 0, prose: 0, gallery: 0, notes: 0 }
      return { path, name: r.originalName ?? `${r.id}${r.ext}`, size: r.size, createdAt: ms(r.createdAt), usage: uses.portrait + uses.background + uses.prose + uses.gallery + uses.notes, uses, places: found?.places ?? [] }
    })
  }

  /**
   * Přepíše odkazy na obrázky v celé hře podle `map` (starý ImageRef → nový; null = odstranit): uzly v dokumentech
   * prózy a poznámek, pozadí prózy, galerie fotopříběhů, obrázky scén, změny pozadí uvnitř scén i portréty postav. Vrací počet zasažených odkazů.
   */
  private async remapProseReferences(tx: Tx, snap: Snapshot, paths: ReadonlyMap<string, string>, map: ReadonlyMap<string, string | null>): Promise<number> {
    let changed = 0
    const now = new Date()
    const docs = await tx.select({ sceneId: sceneDocuments.sceneId, doc: sceneDocuments.doc }).from(sceneDocuments).where(eq(sceneDocuments.gameId, snap.game.id))
    for (const row of docs) {
      const result = remapProseImages(row.doc as ProseDoc, map)
      if (result.changed === 0) continue
      changed += result.changed
      await tx.update(sceneDocuments).set({ doc: result.doc, updatedAt: now }).where(eq(sceneDocuments.sceneId, row.sceneId))
      await tx.update(entities).set({ updatedAt: now }).where(eq(entities.id, row.sceneId))
    }
    for (const scene of snap.list('scene')) {
      const image = scene.fields.proseBackground.image
      const background = image && map.has(image) ? { ...scene.fields.proseBackground, image: map.get(image) ?? null } : null
      const inGallery = scene.fields.gallery.filter(ref => map.has(ref)).length
      if (!background && inGallery === 0) continue
      changed += (background ? 1 : 0) + inGallery
      const gallery = scene.fields.gallery.flatMap(ref => (map.has(ref) ? (map.get(ref) ?? []) : ref))
      await this.updateEntity(tx, scene.row.id, { fields: { ...scene.fields, proseBackground: background ?? scene.fields.proseBackground, gallery } })
    }
    // Obrázek scény (pozadí hrané scény) je ve sloupci `image_asset_id`
    for (const scene of snap.list('scene')) {
      const image = scene.row.imageAssetId ? paths.get(scene.row.imageAssetId) : undefined
      if (!image || !map.has(image)) continue
      changed++
      const next = map.get(image) ?? null
      const imageAssetId = next ? next.slice(ASSET_PATH_PREFIX.length).replace(/\.[a-z0-9]+$/i, '') : null
      await this.updateEntity(tx, scene.row.id, { image: { imageAssetId, imageUrl: null } })
    }
    // Změny pozadí uvnitř scén: nahrazený obrázek přepsat, smazaný obrázek = smazat i záznam
    const backgrounds = await tx
      .select({ id: sceneEntries.id, sceneId: sceneEntries.sceneId, text: sceneEntries.text })
      .from(sceneEntries)
      .where(and(eq(sceneEntries.gameId, snap.game.id), eq(sceneEntries.speakerKind, 'background')))
    for (const row of backgrounds) {
      if (!map.has(row.text)) continue
      changed++
      const next = map.get(row.text) ?? null
      const target = and(eq(sceneEntries.sceneId, row.sceneId), eq(sceneEntries.id, row.id))
      if (next) await tx.update(sceneEntries).set({ text: next }).where(target)
      else await tx.delete(sceneEntries).where(target)
      await tx.update(entities).set({ updatedAt: now }).where(eq(entities.id, row.sceneId))
    }
    // Portréty postav (sloupec `image_asset_id`): nahrazený obrázek přepsat, smazaný odebrat
    for (const character of snap.list('character')) {
      const image = character.row.imageAssetId ? paths.get(character.row.imageAssetId) : undefined
      if (!image || !map.has(image)) continue
      changed++
      const next = map.get(image) ?? null
      const imageAssetId = next ? next.slice(ASSET_PATH_PREFIX.length).replace(/\.[a-z0-9]+$/i, '') : null
      await this.updateEntity(tx, character.row.id, { image: { imageAssetId, imageUrl: null } })
    }
    return changed
  }

  private async requireProseAsset(exec: Executor, gameId: string, assetId: string) {
    const rows = await exec
      .select({ id: assets.id, ext: assets.ext, storageKey: assets.storageKey })
      .from(assets)
      .where(and(eq(assets.gameId, gameId), eq(assets.id, assetId), inArray(assets.kind, [...PostgresProvider.PROSE_ASSET_KINDS])))
      .limit(1)
    if (!rows[0]) throw new NotFoundError(`Obrázek „${assetId}“ v knihovně není.`)
    return rows[0]
  }

  async replaceProseImage(name: string, assetId: string, asset: AssetInput): Promise<string> {
    return this.mutate(name, async (tx, snap, paths) => {
      const old = await this.requireProseAsset(tx, snap.game.id, assetId)
      const next = await this.insertAsset(tx, snap.game.id, asset)
      await this.remapProseReferences(tx, snap, paths, new Map([[`${ASSET_PATH_PREFIX}${old.id}${old.ext}`, next]]))
      await this.deleteAssetRow(tx, old.id, old.storageKey)
      return next
    })
  }

  async deleteProseImage(name: string, assetId: string): Promise<number> {
    return this.mutate(name, async (tx, snap, paths) => {
      const old = await this.requireProseAsset(tx, snap.game.id, assetId)
      const removed = await this.remapProseReferences(tx, snap, paths, new Map([[`${ASSET_PATH_PREFIX}${old.id}${old.ext}`, null]]))
      await this.deleteAssetRow(tx, old.id, old.storageKey)
      return removed
    })
  }

  // ---------- knihovna zvuků kampaně (zvuky v textech prózy) ----------

  async listProseSounds(name: string): Promise<ProseSound[]> {
    const game = await this.requireGameRow(this.db, name)
    const rows = await this.db
      .select({ id: assets.id, ext: assets.ext, size: assets.size, kind: assets.kind, originalName: assets.originalName, createdAt: assets.createdAt })
      .from(assets)
      .where(and(eq(assets.gameId, game.id), inArray(assets.kind, [...SOUND_KINDS])))
      .orderBy(desc(assets.createdAt))
    // Vložení zvuků v dokumentech prózy a poznámek (počítá se z aktuálního stavu)
    const docs = await this.db
      .select({ doc: sceneDocuments.doc, kind: entities.kind, ownerName: entities.name })
      .from(sceneDocuments)
      .innerJoin(entities, eq(entities.id, sceneDocuments.sceneId))
      .where(eq(sceneDocuments.gameId, game.id))
      // Pevné pořadí míst použití: nejdřív scény (v pořadí příběhu), pak poznámky
      .orderBy(desc(entities.kind), asc(entities.sortOrder), asc(entities.name))
    const byRef = new Map<string, { usage: number; places: string[] }>()
    for (const row of docs) {
      const place = `${row.kind === 'note' ? 'Poznámky' : 'Próza'}: ${row.ownerName}`
      for (const ref of proseSoundRefs(row.doc as ProseDoc)) {
        const entry = byRef.get(ref) ?? { usage: 0, places: [] }
        entry.usage++
        if (!entry.places.includes(place)) entry.places.push(place)
        byRef.set(ref, entry)
      }
    }
    return rows.map(r => {
      const path = `${ASSET_PATH_PREFIX}${r.id}${r.ext}`
      const found = byRef.get(path)
      return { path, name: r.originalName ?? `${r.id}${r.ext}`, size: r.size, createdAt: ms(r.createdAt), kind: SoundKindSchema.parse(r.kind), usage: found?.usage ?? 0, places: found?.places ?? [] }
    })
  }

  private async requireProseSound(exec: Executor, gameId: string, assetId: string) {
    const rows = await exec
      .select({ id: assets.id, ext: assets.ext, kind: assets.kind, storageKey: assets.storageKey })
      .from(assets)
      .where(and(eq(assets.gameId, gameId), eq(assets.id, assetId), inArray(assets.kind, [...SOUND_KINDS])))
      .limit(1)
    if (!rows[0]) throw new NotFoundError(`Zvuk „${assetId}“ v knihovně není.`)
    return { ...rows[0], kind: SoundKindSchema.parse(rows[0].kind) }
  }

  /** Upraví zvuky ve všech dokumentech hry (próza i poznámky); vrací počet zasažených vložení */
  private async updateSoundsInDocs(tx: Tx, gameId: string, update: Parameters<typeof updateProseSounds>[1]): Promise<number> {
    let changed = 0
    const now = new Date()
    const docs = await tx.select({ sceneId: sceneDocuments.sceneId, doc: sceneDocuments.doc }).from(sceneDocuments).where(eq(sceneDocuments.gameId, gameId))
    for (const row of docs) {
      const result = updateProseSounds(row.doc as ProseDoc, update)
      if (result.changed === 0) continue
      changed += result.changed
      await tx.update(sceneDocuments).set({ doc: result.doc, updatedAt: now }).where(eq(sceneDocuments.sceneId, row.sceneId))
      await tx.update(entities).set({ updatedAt: now }).where(eq(entities.id, row.sceneId))
    }
    return changed
  }

  async setProseSoundKind(name: string, assetId: string, kind: SoundKind): Promise<void> {
    await this.mutate(name, async (tx, snap) => {
      const sound = await this.requireProseSound(tx, snap.game.id, assetId)
      if (sound.kind === kind) return
      await tx.update(assets).set({ kind }).where(eq(assets.id, sound.id))
      const path = `${ASSET_PATH_PREFIX}${sound.id}${sound.ext}`
      await this.updateSoundsInDocs(tx, snap.game.id, audio => (audio.src === path ? { kind } : undefined))
    })
  }

  /** Přejmenuje zvuk v knihovně – mění jen zobrazovaný název (`original_name`), ne uložený soubor ani ikonky v textech */
  async renameProseSound(name: string, assetId: string, soundName: string): Promise<void> {
    await this.mutate(name, async (tx, snap) => {
      const sound = await this.requireProseSound(tx, snap.game.id, assetId)
      await tx.update(assets).set({ originalName: soundName.trim() }).where(eq(assets.id, sound.id))
    })
  }

  async replaceProseSound(name: string, assetId: string, asset: AssetInput): Promise<string> {
    return this.mutate(name, async (tx, snap) => {
      const old = await this.requireProseSound(tx, snap.game.id, assetId)
      // Druh zůstává podle původního zvuku
      const next = await this.insertAsset(tx, snap.game.id, { ...asset, kind: old.kind })
      const path = `${ASSET_PATH_PREFIX}${old.id}${old.ext}`
      await this.updateSoundsInDocs(tx, snap.game.id, audio => (audio.src === path ? { src: next } : undefined))
      await this.deleteAssetRow(tx, old.id, old.storageKey)
      return next
    })
  }

  async deleteProseSound(name: string, assetId: string): Promise<number> {
    return this.mutate(name, async (tx, snap) => {
      const old = await this.requireProseSound(tx, snap.game.id, assetId)
      const path = `${ASSET_PATH_PREFIX}${old.id}${old.ext}`
      const removed = await this.updateSoundsInDocs(tx, snap.game.id, audio => (audio.src === path ? null : undefined))
      await this.deleteAssetRow(tx, old.id, old.storageKey)
      return removed
    })
  }

  // ---------- mapování entit → API ----------

  private toCharacter(e: Entity<'character'>, paths: Map<string, string>): Character {
    return {
      id: e.row.id,
      name: e.row.name,
      firstName: e.fields.firstName,
      lastName: e.fields.lastName,
      nickname: e.fields.nickname,
      image: imageRef(e.row, paths),
      link: e.fields.link,
      sceneAddedAt: e.fields.sceneAddedAt,
      player: e.fields.player,
      notes: e.row.notes,
    }
  }

  private toNarrator(e: Entity<'narrator'>, paths: Map<string, string>): Narrator {
    return { id: e.row.id, name: e.row.name, description: e.fields.description, image: imageRef(e.row, paths) }
  }

  /** Jediný vypravěč kampaně; chybí-li entita (nemělo by nastat – vzniká s kampaní), náhradní bez portrétu */
  private setupNarrator(snap: Snapshot, paths: Map<string, string>): Narrator {
    const entity = snap.list('narrator')[0]
    return entity ? this.toNarrator(entity, paths) : { id: 'narrator', name: campaignNarratorName(snap.game.narratorName), description: '', image: null }
  }

  /** Zajistí, že kampaň má právě svého vypravěče se jménem podle `games.narrator_name`; vrací jeho id */
  private async ensureNarrator(tx: Tx, snap: Snapshot, narratorName: string = snap.game.narratorName): Promise<string> {
    const name = campaignNarratorName(narratorName)
    const existing = snap.list('narrator')[0]
    if (!existing) return this.insertEntity(tx, snap.game.id, 'narrator', { name, fields: { description: '' } })
    if (existing.row.name !== name) await this.updateEntity(tx, existing.row.id, { name })
    return existing.row.id
  }

  private toScene(snap: Snapshot, e: Entity<'scene'>, paths: Map<string, string>): SceneMeta {
    return {
      id: e.row.id,
      title: e.row.name,
      order: e.row.sortOrder,
      description: e.fields.description,
      image: imageRef(e.row, paths),
      characters: snap.manyNames(e, 'characters'),
      location: snap.oneName(e, 'location'),
      storylineId: snap.one(e, 'storyline')?.row.id ?? null,
      aiCharacters: snap.manyNames(e, 'aiCharacters'),
      remoteCharacters: snap.manyNames(e, 'remoteCharacters'),
      speakers: (snap.speakers.get(e.row.id) ?? []).flatMap(id => snap.byId.get(id)?.row.name ?? []),
      aiPrompt: e.fields.aiPrompt,
      darkBackground: e.fields.darkBackground,
      adult: e.fields.adult,
      offStory: e.fields.offStory,
      mode: e.fields.mode,
      photoStory: e.fields.photoStory,
      gallery: e.fields.gallery,
      proseBackground: e.fields.proseBackground,
      proseFont: e.fields.proseFont,
      prosePrompts: e.fields.prosePrompts,
      summary: e.fields.summary,
      summaryStale: e.fields.summaryStale,
      entryCount: snap.entryCounts.get(e.row.id) ?? 0,
      notes: snap.manyNames(e, 'notes'),
      createdAt: ms(e.row.createdAt),
      updatedAt: ms(e.row.updatedAt),
    }
  }

  private toLocation(snap: Snapshot, e: Entity<'location'>, paths: Map<string, string>): StoryLocation {
    return {
      id: e.row.id,
      title: e.row.name,
      parentLocation: snap.oneName(e, 'parent'),
      image: imageRef(e.row, paths),
      state: e.row.aiState,
      createdAt: ms(e.row.createdAt),
      updatedAt: ms(e.row.updatedAt),
    }
  }

  private toNote(e: Entity<'note'>): Note {
    return { id: e.row.id, title: e.row.name, createdAt: ms(e.row.createdAt), updatedAt: ms(e.row.updatedAt) }
  }

  private toSession(e: Entity<'session'>, snap: Snapshot): GameSession {
    return {
      id: e.row.id,
      startedAt: e.fields.startedAt,
      endedAt: e.fields.endedAt,
      durationSeconds: e.fields.durationSeconds,
      ...(e.fields.customDurationSeconds !== undefined ? { customDurationSeconds: e.fields.customDurationSeconds } : {}),
      fun: e.fields.fun,
      description: e.fields.description,
      adult: e.fields.adult ?? false,
      scenes: snap.manyNames(e, 'scenes'),
    }
  }

  private toMeta(game: GameRow): GameMeta {
    return { name: game.name, createdAt: ms(game.createdAt), updatedAt: ms(game.updatedAt) }
  }

  private toSetup(snap: Snapshot, paths: Map<string, string>): GameSetup {
    const g = snap.game
    return {
      characters: snap.list('character').map(c => this.toCharacter(c, paths)),
      narrator: this.setupNarrator(snap, paths),
      backgroundImage: g.backgroundUrl ?? (g.backgroundAssetId ? (paths.get(g.backgroundAssetId) ?? null) : null),
      rules: g.rules,
      narratorName: g.narratorName,
      proseFonts: z.array(ProseFontPresetSchema).catch([]).parse(g.proseFonts),
      preferences: campaignPreferencesFrom(g.preferences),
      modules: gameModulesStateFrom(g.modules),
    }
  }

  private toDetail(snap: Snapshot, paths: Map<string, string>): GameDetail {
    return {
      meta: this.toMeta(snap.game),
      setup: this.toSetup(snap, paths),
      scenes: snap.list('scene').map(s => this.toScene(snap, s, paths)),
      locations: snap.list('location').map(l => this.toLocation(snap, l, paths)),
      notes: snap.list('note').map(n => this.toNote(n)),
    }
  }

  // ---------- zápis entit a hran ----------

  private async insertEntity<K extends EntityKind>(
    tx: Tx,
    gameId: string,
    kind: K,
    data: { id?: string; name: string; fields: FieldsOf<K>; aliases?: string[]; notes?: string; aiState?: string; sortOrder?: number; image?: ImageColumns; createdAt?: Date; updatedAt?: Date },
  ): Promise<string> {
    const id = data.id ?? newId(kind)
    const now = new Date()
    await tx.insert(entities).values({
      id,
      tenantId: this.tenantId,
      gameId,
      kind,
      name: data.name,
      fields: data.fields,
      schemaVersion: currentVersion(kind),
      aliases: data.aliases ?? [],
      notes: data.notes ?? '',
      aiState: data.aiState ?? '',
      sortOrder: data.sortOrder ?? 0,
      imageAssetId: data.image?.imageAssetId ?? null,
      imageUrl: data.image?.imageUrl ?? null,
      createdAt: data.createdAt ?? now,
      updatedAt: data.updatedAt ?? data.createdAt ?? now,
    })
    return id
  }

  private async updateEntity<K extends EntityKind>(
    tx: Tx,
    id: string,
    data: { name?: string; fields?: FieldsOf<K>; aliases?: string[]; notes?: string; aiState?: string; sortOrder?: number; image?: ImageColumns; updatedAt?: Date },
  ): Promise<void> {
    await tx
      .update(entities)
      .set({
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.fields !== undefined ? { fields: data.fields, schemaVersion: CURRENT_VERSION_BY_KIND } : {}),
        ...(data.aliases !== undefined ? { aliases: data.aliases } : {}),
        ...(data.notes !== undefined ? { notes: data.notes } : {}),
        ...(data.aiState !== undefined ? { aiState: data.aiState } : {}),
        ...(data.sortOrder !== undefined ? { sortOrder: data.sortOrder } : {}),
        ...(data.image ? { imageAssetId: data.image.imageAssetId, imageUrl: data.image.imageUrl } : {}),
        updatedAt: data.updatedAt ?? new Date(),
      })
      .where(eq(entities.id, id))
  }

  /** Nahradí hrany `(from, kind)` zadaným seznamem cílů (v pořadí); `data[i]` jsou volitelná data hrany */
  private async setLinks(tx: Tx, gameId: string, fromId: string, kind: string, toIds: readonly string[], data?: readonly unknown[]): Promise<void> {
    await tx.delete(links).where(and(eq(links.fromId, fromId), eq(links.kind, kind)))
    if (toIds.length === 0) return
    await tx.insert(links).values(toIds.map((toId, position) => ({ gameId, fromId, toId, kind, position, data: data?.[position] ?? null })))
  }

  private async setLink(tx: Tx, gameId: string, fromId: string, kind: string, toId: string | null): Promise<void> {
    await this.setLinks(tx, gameId, fromId, kind, toId ? [toId] : [])
  }

  // ---------- hry ----------

  async listGames(): Promise<GameMeta[]> {
    const rows = await this.db.select().from(games).where(eq(games.tenantId, this.tenantId))
    return rows.map(g => this.toMeta(g)).sort((a, b) => b.updatedAt - a.updatedAt)
  }

  async createGame(name: string): Promise<GameDetail> {
    const trimmed = name.trim()
    if (!isValidGameName(trimmed)) throw new ValidationError(`Neplatný název hry: „${trimmed}“`)
    return this.db.transaction(async tx => {
      if (await this.findGameRow(tx, trimmed)) throw new ConflictError(`Hra „${trimmed}“ už existuje.`)
      const [row] = await tx.insert(games).values({ id: newId('game'), tenantId: this.tenantId, name: trimmed }).returning()
      // Každá kampaň má právě jednoho vypravěče – vzniká s ní
      await this.ensureNarrator(tx, new Snapshot(row, [], []))
      return this.toDetail(await this.loadSnapshot(tx, row), new Map())
    })
  }

  async getGame(name: string): Promise<GameDetail | null> {
    const game = await this.findGameRow(this.db, name)
    if (!game) return null
    const [snap, paths] = await Promise.all([this.loadSnapshot(this.db, game), this.assetPaths(this.db, game.id)])
    return this.toDetail(snap, paths)
  }

  async renameGame(oldName: string, newName: string): Promise<GameMeta> {
    const trimmed = newName.trim()
    if (!isValidGameName(trimmed)) throw new ValidationError(`Neplatný název hry: „${trimmed}“`)
    return this.db.transaction(async tx => {
      const game = await this.requireGameRow(tx, oldName)
      const clash = await this.findGameRow(tx, trimmed)
      if (clash && clash.id !== game.id) throw new ConflictError(`Hra „${trimmed}“ už existuje.`)
      const [row] = await tx.update(games).set({ name: trimmed, updatedAt: new Date() }).where(eq(games.id, game.id)).returning()
      return this.toMeta(row)
    })
  }

  async deleteGame(name: string): Promise<void> {
    const game = await this.requireGameRow(this.db, name)
    const files = await this.db.select({ storageKey: assets.storageKey }).from(assets).where(eq(assets.gameId, game.id))
    await this.db.delete(games).where(eq(games.id, game.id))
    // Soubory sdílené s jinou hrou (stejný obsah) zůstávají
    for (const { storageKey } of files) {
      const stillUsed = await this.db.select({ id: assets.id }).from(assets).where(eq(assets.storageKey, storageKey)).limit(1)
      if (stillUsed.length === 0) await this.assetStore.delete(storageKey)
    }
  }

  async saveSetup(name: string, settings: GameSettings): Promise<GameSetup> {
    return this.mutate(name, async (tx, snap, paths) => {
      const bg = this.imageColumns(settings.backgroundImage, paths, { imageAssetId: snap.game.backgroundAssetId, imageUrl: snap.game.backgroundUrl })
      const [row] = await tx
        .update(games)
        .set({
          backgroundAssetId: bg.imageAssetId,
          backgroundUrl: bg.imageUrl,
          rules: settings.rules,
          narratorName: settings.narratorName.trim(),
          proseFonts: settings.proseFonts,
          preferences: settings.preferences,
        })
        .where(eq(games.id, snap.game.id))
        .returning()
      // Jméno entity vypravěče drží krok s názvem vypravěče kampaně
      await this.ensureNarrator(tx, snap, row.narratorName)
      return this.toSetup(await this.loadSnapshot(tx, row), paths)
    })
  }

  // ---------- postavy ----------

  async createCharacter(gameName: string, input: CharacterInput): Promise<Character> {
    return this.mutate(gameName, async (tx, snap, paths) => {
      const name = fullName(input.firstName, input.lastName)
      snap.assertNameFree('character', name)
      const sortOrder = snap.list('character').reduce((max, c) => Math.max(max, c.row.sortOrder), -1) + 1
      const id = await this.insertEntity(tx, snap.game.id, 'character', {
        name,
        fields: { firstName: input.firstName.trim(), lastName: input.lastName.trim(), nickname: input.nickname.trim(), link: input.link ?? null, sceneAddedAt: null, player: input.player ?? false, ...EMPTY_GRAPH_FIELDS },
        notes: input.notes ?? '',
        sortOrder,
        image: this.imageColumns(input.image ?? null, paths),
      })
      return this.toCharacter((await this.loadSnapshot(tx, snap.game)).require('character', id), paths)
    })
  }

  async updateCharacter(gameName: string, characterId: string, input: CharacterInput): Promise<Character> {
    return this.mutate(gameName, async (tx, snap, paths) => {
      const current = snap.require('character', characterId)
      const name = fullName(input.firstName, input.lastName)
      snap.assertNameFree('character', name, characterId)
      await this.updateEntity(tx, characterId, {
        name,
        fields: {
          ...current.fields,
          firstName: input.firstName.trim(),
          lastName: input.lastName.trim(),
          nickname: input.nickname.trim(),
          link: input.link === undefined ? current.fields.link : input.link,
          player: input.player ?? current.fields.player,
        },
        notes: input.notes ?? current.row.notes,
        image: this.imageColumns(input.image, paths, current.row),
      })
      return this.toCharacter((await this.loadSnapshot(tx, snap.game)).require('character', characterId), paths)
    })
  }

  async deleteCharacter(gameName: string, characterId: string): Promise<void> {
    await this.mutate(gameName, async (tx, snap) => {
      snap.require('character', characterId)
      // Hrany ze scén zmizí kaskádou, repliky si ponechají snímek jména
      await tx.delete(entities).where(eq(entities.id, characterId))
    })
  }

  // ---------- vypravěč ----------

  async updateNarrator(gameName: string, input: NarratorInput): Promise<Narrator> {
    return this.mutate(gameName, async (tx, snap, paths) => {
      const id = await this.ensureNarrator(tx, snap)
      const current = (await this.loadSnapshot(tx, snap.game)).require('narrator', id)
      await this.updateEntity(tx, id, {
        fields: { ...current.fields, description: input.description ?? current.fields.description },
        image: this.imageColumns(input.image, paths, current.row),
      })
      return this.toNarrator((await this.loadSnapshot(tx, snap.game)).require('narrator', id), paths)
    })
  }

  // ---------- scény ----------

  async listScenes(name: string): Promise<SceneMeta[]> {
    const game = await this.requireGameRow(this.db, name)
    const [snap, paths] = await Promise.all([this.loadSnapshot(this.db, game), this.assetPaths(this.db, game.id)])
    return snap.list('scene').map(s => this.toScene(snap, s, paths))
  }

  /** Požadovaná pozice omezená na 1..max */
  private clampPosition(requested: number | undefined, max: number, fallback: number): number {
    if (requested === undefined) return fallback
    return Math.min(Math.max(1, Math.trunc(requested)), max)
  }

  /** Přečísluje scény podle pořadí v `ordered` na souvislou řadu 1..n */
  private async renumberScenes(tx: Tx, ordered: readonly Entity<'scene'>[]): Promise<void> {
    for (const [index, scene] of ordered.entries()) {
      const order = index + 1
      if (scene.row.sortOrder !== order) await tx.update(entities).set({ sortOrder: order }).where(eq(entities.id, scene.row.id))
    }
  }

  /** Zapíše postavám čas přidání do scény (historie „naposledy použitých“ postav) */
  private async markAddedToScene(tx: Tx, snap: Snapshot, characterIds: readonly string[]): Promise<void> {
    const now = Date.now()
    for (const id of characterIds) {
      const character = snap.require('character', id)
      await this.updateEntity(tx, id, { fields: { ...character.fields, sceneAddedAt: now } })
    }
  }

  /**
   * Postavy nově přidané do scény, které nejsou postavou hráče – AI je hraje, dokud to hráč ve scéně nevypne
   * (rozhodl Lukáš 13. 12. 2026). Platí jen bez výslovného seznamu `aiCharacters` (dialog scény si výchozí stav řeší sám).
   * Stejně se filtruje 🤖 převzaté do nové scény: postava hráče ho nepřebírá (14. 12. 2026).
   */
  private aiByDefault(snap: Snapshot, addedIds: readonly string[]): string[] {
    return addedIds.filter(id => snap.require('character', id).fields.player !== true)
  }

  async createScene(name: string, input: SceneInput): Promise<SceneMeta> {
    return this.mutate(name, async (tx, snap, paths) => {
      const scenes = snap.list('scene')
      const title = input.title.trim()
      snap.assertNameFree('scene', title)
      const position = this.clampPosition(input.order, scenes.length + 1, scenes.length + 1)
      // Bez explicitního seznamu převzít postavy (a postavy hrané AI) ze scény, za kterou se nová vkládá; na začátku z dosavadní první
      const neighbor = position > 1 ? scenes[position - 2] : scenes[0]
      const characterIds = input.characters ? snap.resolveMany('character', input.characters) : neighbor ? snap.many(neighbor, 'characters').map(c => c.row.id) : []
      // Ztmavení pozadí se také dědí; první scéna má původní jas
      const darkBackground = input.darkBackground ?? neighbor?.fields.darkBackground ?? false
      // Režim scény se nedědí (výchozí hraná scéna); vzhled prózy (pozadí, písmo) ano
      const mode = input.mode ?? 'play'
      const proseBackground = input.proseBackground ?? neighbor?.fields.proseBackground ?? DEFAULT_PROSE_BACKGROUND
      const proseFont = input.proseFont ?? neighbor?.fields.proseFont ?? PROSE_FONT_LIGHT
      // Převzaté postavy si nesou volbu 🤖 ze sousední scény, kromě postav hráče (mohly jimi být označené až po ní);
      // postavy, které v ní nebyly, hraje AI, nejsou‑li hráčovy
      const neighborIds = new Set(neighbor ? snap.many(neighbor, 'characters').map(c => c.row.id) : [])
      const aiCandidates = input.aiCharacters
        ? snap.resolveMany('character', input.aiCharacters)
        : [...this.aiByDefault(snap, neighbor ? snap.many(neighbor, 'aiCharacters').map(c => c.row.id) : []), ...this.aiByDefault(snap, characterIds.filter(id => !neighborIds.has(id)))]
      const aiCharacterIds = [...new Set(aiCandidates)].filter(id => characterIds.includes(id))

      const id = await this.insertEntity(tx, snap.game.id, 'scene', {
        name: title,
        // Doplňující popis situace (aiPrompt) je specifický pro scénu – nedědí se
        fields: { description: input.description ?? '', aiPrompt: input.aiPrompt ?? '', darkBackground, adult: input.adult ?? false, offStory: input.offStory ?? false, mode, photoStory: input.photoStory ?? false, gallery: [...new Set(input.gallery ?? [])], proseBackground, proseFont, prosePrompts: input.prosePrompts ?? [], summary: input.summary ?? '', summaryStale: false },
        sortOrder: position,
        image: this.imageColumns(input.image ?? null, paths),
      })
      await this.setLinks(tx, snap.game.id, id, 'characters', characterIds)
      // Převzetí postav do nové scény se počítá jako jejich přidání
      await this.markAddedToScene(tx, snap, characterIds)
      await this.setLinks(tx, snap.game.id, id, 'aiCharacters', aiCharacterIds)
      // „Na dálku“ platí pro konkrétní scénu – nedědí se
      if (input.remoteCharacters) await this.setLinks(tx, snap.game.id, id, 'remoteCharacters', snap.resolveMany('character', input.remoteCharacters))
      await this.setLink(tx, snap.game.id, id, 'location', snap.resolveOne('location', input.location))
      // Připnuté poznámkové listy se dědí ze sousední scény
      const noteIds = input.notes ? snap.resolveMany('note', input.notes) : neighbor ? snap.many(neighbor, 'notes').map(n => n.row.id) : []
      await this.setLinks(tx, snap.game.id, id, 'notes', noteIds)
      // Bez výslovné linky převezme neuzavřenou linku scény, za kterou se vkládá (na začátku žádnou)
      let storylineId: string | null
      if (input.storylineId === undefined) {
        const previousId = position > 1 && neighbor ? snap.one(neighbor, 'storyline')?.row.id : undefined
        const previous = previousId ? snap.get('storyline', previousId) : undefined
        storylineId = previous && previous.fields.status !== 'closed' ? previous.row.id : null
      } else storylineId = input.storylineId === null ? null : snap.require('storyline', input.storylineId).row.id
      await this.setLink(tx, snap.game.id, id, 'storyline', storylineId)

      const after = await this.loadSnapshot(tx, snap.game)
      const created = after.require('scene', id)
      const others = after.list('scene').filter(s => s.row.id !== id)
      await this.renumberScenes(tx, [...others.slice(0, position - 1), created, ...others.slice(position - 1)])
      const final = await this.loadSnapshot(tx, snap.game)
      return this.toScene(final, final.require('scene', id), paths)
    })
  }

  async updateScene(name: string, sceneId: string, input: SceneInput): Promise<SceneMeta> {
    return this.mutate(name, async (tx, snap, paths) => {
      const scenes = snap.list('scene')
      const current = snap.require('scene', sceneId)
      const title = input.title.trim()
      snap.assertNameFree('scene', title, sceneId)

      const characterIds = input.characters ? snap.resolveMany('character', input.characters) : snap.many(current, 'characters').map(c => c.row.id)
      const previousIds = new Set(snap.many(current, 'characters').map(c => c.row.id))
      const aiCandidates = input.aiCharacters
        ? snap.resolveMany('character', input.aiCharacters)
        : [...snap.many(current, 'aiCharacters').map(c => c.row.id), ...this.aiByDefault(snap, characterIds.filter(id => !previousIds.has(id)))]
      // AI může hrát jen postavy, které ve scéně jsou
      const aiCharacterIds = [...new Set(aiCandidates)].filter(id => characterIds.includes(id))

      const description = input.description ?? current.fields.description
      const summary = input.summary ?? current.fields.summary
      // Nové shrnutí příznak vynuluje; změna popisu (bez nového shrnutí) ho nastaví
      const summaryStale = summary !== current.fields.summary ? false : description !== current.fields.description ? true : current.fields.summaryStale

      await this.updateEntity(tx, sceneId, {
        name: title,
        fields: {
          ...current.fields,
          description,
          summary,
          summaryStale,
          aiPrompt: input.aiPrompt ?? current.fields.aiPrompt,
          darkBackground: input.darkBackground ?? current.fields.darkBackground,
          adult: input.adult ?? current.fields.adult,
          offStory: input.offStory ?? current.fields.offStory,
          mode: input.mode ?? current.fields.mode,
          photoStory: input.photoStory ?? current.fields.photoStory,
          gallery: input.gallery ? [...new Set(input.gallery)] : current.fields.gallery,
          proseBackground: input.proseBackground ?? current.fields.proseBackground,
          proseFont: input.proseFont ?? current.fields.proseFont,
          prosePrompts: input.prosePrompts ?? current.fields.prosePrompts,
        },
        image: this.imageColumns(input.image, paths, current.row),
      })
      await this.setLinks(tx, snap.game.id, sceneId, 'characters', characterIds)
      await this.markAddedToScene(tx, snap, characterIds.filter(id => !previousIds.has(id)))
      await this.setLinks(tx, snap.game.id, sceneId, 'aiCharacters', aiCharacterIds)
      if (input.remoteCharacters) await this.setLinks(tx, snap.game.id, sceneId, 'remoteCharacters', snap.resolveMany('character', input.remoteCharacters))
      // Změna místa a dějové linky scény je změna grafu – jde do historie jako úprava hráče
      const player: GraphOrigin = { by: 'player' }
      if (input.location !== undefined) {
        const before = snap.one(current, 'location')?.row.id ?? null
        const after = snap.resolveOne('location', input.location)
        if (after !== before) {
          await this.setLink(tx, snap.game.id, sceneId, 'location', after)
          await this.logChange(tx, snap, player, { op: 'scene.location', entityId: sceneId, before, after })
        }
      }
      if (input.storylineId !== undefined) {
        const before = snap.one(current, 'storyline')?.row.id ?? null
        const after = input.storylineId === null ? null : snap.require('storyline', input.storylineId).row.id
        if (after !== before) {
          await this.setLink(tx, snap.game.id, sceneId, 'storyline', after)
          await this.logChange(tx, snap, player, { op: 'scene.storyline', entityId: sceneId, before, after })
        }
      }
      if (input.notes) await this.setLinks(tx, snap.game.id, sceneId, 'notes', snap.resolveMany('note', input.notes))

      // Přesun na jinou pozici: přeskládat a přečíslovat
      const currentIndex = scenes.indexOf(current)
      const targetIndex = this.clampPosition(input.order, scenes.length, currentIndex + 1) - 1
      const others = scenes.filter(s => s !== current)
      await this.renumberScenes(tx, [...others.slice(0, targetIndex), current, ...others.slice(targetIndex)])

      const final = await this.loadSnapshot(tx, snap.game)
      return this.toScene(final, final.require('scene', sceneId), paths)
    })
  }

  async getSceneEntries(name: string, sceneId: string): Promise<StoryEntry[] | null> {
    const snap = await this.snapshot(this.db, name)
    if (!snap.get('scene', sceneId)) return null
    const rows = await this.db.select().from(sceneEntries).where(eq(sceneEntries.sceneId, sceneId)).orderBy(asc(sceneEntries.position))
    return rows.map(r => {
      const speaker = r.speakerId ? snap.byId.get(r.speakerId) : undefined
      const speakerName = speaker?.row.name ?? r.speakerName ?? null
      const entry: StoryEntry = {
        id: r.id,
        characterName: r.speakerKind === 'character' ? speakerName : null,
        text: r.text,
        timestamp: ms(r.timestamp),
      }
      if (r.speakerKind === 'narrator') entry.narratorName = speakerName
      if (r.speakerKind === 'background') {
        entry.narratorName = null
        entry.kind = 'background'
      }
      if (r.markdown) entry.markdown = true
      if (r.ai) entry.ai = true
      if (r.noAi) entry.noAi = true
      return entry
    })
  }

  async saveSceneEntries(name: string, sceneId: string, entries: StoryEntry[]): Promise<void> {
    await this.mutate(name, async (tx, snap) => {
      const scene = snap.require('scene', sceneId)
      // Porovnat obsah před přepisem – no‑op uložení nemá zneplatnit shrnutí; změny pozadí se do obsahu nepočítají
      const before = await tx
        .select({ id: sceneEntries.id, text: sceneEntries.text, noAi: sceneEntries.noAi })
        .from(sceneEntries)
        .where(and(eq(sceneEntries.sceneId, sceneId), ne(sceneEntries.speakerKind, 'background')))
        .orderBy(asc(sceneEntries.position))
      const content = entries.filter(e => e.kind !== 'background')
      const changed = before.length !== content.length || before.some((b, i) => b.id !== content[i].id || b.text !== content[i].text || b.noAi !== (content[i].noAi === true))
      await tx.delete(sceneEntries).where(eq(sceneEntries.sceneId, sceneId))
      // Repliky vypravěče patří vždy jedinému vypravěči kampaně
      const narrator = snap.list('narrator')[0]
      const seen = new Set<string>()
      const values = entries.flatMap((entry, position) => {
        if (seen.has(entry.id)) return []
        seen.add(entry.id)
        // Změna pozadí nemá mluvčího
        const special = entry.kind ?? null
        const isCharacter = !special && entry.characterName !== null
        // Dočasné postavy (`tmp-…`) a neznámí mluvčí nemají entitu – zůstane jen jméno
        const speaker = special ? undefined : isCharacter ? (entry.characterName ? snap.byName('character', entry.characterName) : undefined) : narrator
        const speakerName = special ? null : isCharacter ? entry.characterName : (narrator?.row.name ?? entry.narratorName ?? campaignNarratorName(snap.game.narratorName))
        return [
          {
            id: entry.id,
            gameId: snap.game.id,
            sceneId,
            position,
            speakerKind: special ?? (isCharacter ? 'character' : 'narrator'),
            speakerId: speaker?.row.id ?? null,
            speakerName,
            text: entry.text,
            markdown: entry.markdown === true,
            ai: entry.ai === true,
            noAi: entry.noAi === true,
            timestamp: new Date(entry.timestamp),
          },
        ]
      })
      if (values.length > 0) await tx.insert(sceneEntries).values(values)
      await this.updateEntity(tx, sceneId, changed && !scene.fields.summaryStale ? { fields: { ...scene.fields, summaryStale: true } } : {})
    })
  }

  async deleteScene(name: string, sceneId: string): Promise<void> {
    await this.mutate(name, async (tx, snap) => {
      snap.require('scene', sceneId)
      await tx.delete(entities).where(eq(entities.id, sceneId))
      await this.renumberScenes(
        tx,
        snap.list('scene').filter(s => s.row.id !== sceneId),
      )
    })
  }

  async getSceneDocument(name: string, sceneId: string): Promise<ProseDoc | null> {
    const snap = await this.snapshot(this.db, name)
    snap.require('scene', sceneId)
    return this.readDocument(sceneId)
  }

  async saveSceneDocument(name: string, sceneId: string, doc: ProseDoc): Promise<void> {
    await this.mutate(name, async (tx, snap) => {
      const scene = snap.require('scene', sceneId)
      const changed = JSON.stringify(await this.readDocument(sceneId)) !== JSON.stringify(doc)
      await this.writeDocument(tx, snap.game.id, sceneId, doc)
      // Změna textu prózy dělá shrnutí zastaralým (stejně jako změna záznamů hrané scény)
      if (changed && !scene.fields.summaryStale) await this.updateEntity(tx, sceneId, { fields: { ...scene.fields, summaryStale: true } })
    })
  }

  /** Dokument editoru vlastněný entitou (scéna v režimu próza nebo poznámkový list) */
  private async readDocument(ownerId: string): Promise<ProseDoc | null> {
    const rows = await this.db.select({ doc: sceneDocuments.doc }).from(sceneDocuments).where(eq(sceneDocuments.sceneId, ownerId)).limit(1)
    return rows[0] ? (rows[0].doc as ProseDoc) : null
  }

  private async writeDocument(tx: Tx, gameId: string, ownerId: string, doc: ProseDoc): Promise<void> {
    const now = new Date()
    await tx
      .insert(sceneDocuments)
      .values({ sceneId: ownerId, gameId, doc, updatedAt: now })
      .onConflictDoUpdate({ target: sceneDocuments.sceneId, set: { doc, updatedAt: now } })
    await tx.update(entities).set({ updatedAt: now }).where(eq(entities.id, ownerId))
  }

  // ---------- místa ----------

  async listLocations(name: string): Promise<StoryLocation[]> {
    const game = await this.requireGameRow(this.db, name)
    const [snap, paths] = await Promise.all([this.loadSnapshot(this.db, game), this.assetPaths(this.db, game.id)])
    return snap.list('location').map(l => this.toLocation(snap, l, paths))
  }

  async createLocation(gameName: string, input: LocationInput): Promise<StoryLocation> {
    return this.mutate(gameName, async (tx, snap, paths) => {
      const title = input.title.trim()
      snap.assertNameFree('location', title)
      const parentId = snap.resolveParentLocation(undefined, title, input.parentLocation)
      const id = await this.insertEntity(tx, snap.game.id, 'location', {
        name: title,
        fields: { ...EMPTY_GRAPH_FIELDS, stateSceneId: input.state ? (snap.list('scene').at(-1)?.row.id ?? null) : null },
        aiState: input.state ?? '',
        image: this.imageColumns(input.image ?? null, paths),
      })
      await this.setLink(tx, snap.game.id, id, 'parent', parentId)
      const final = await this.loadSnapshot(tx, snap.game)
      return this.toLocation(final, final.require('location', id), paths)
    })
  }

  async updateLocation(gameName: string, locationId: string, input: LocationInput): Promise<StoryLocation> {
    return this.mutate(gameName, async (tx, snap, paths) => {
      const current = snap.require('location', locationId)
      const title = input.title.trim()
      snap.assertNameFree('location', title, locationId)
      await this.updateEntity(tx, locationId, {
        name: title,
        // Ruční úprava stavu = stav z nejnovější scény (ochrana před návratem děje)
        fields: input.state !== undefined && input.state !== current.row.aiState ? { ...current.fields, stateSceneId: snap.list('scene').at(-1)?.row.id ?? null } : current.fields,
        aiState: input.state ?? current.row.aiState,
        image: this.imageColumns(input.image, paths, current.row),
      })
      if (input.parentLocation !== undefined) {
        await this.setLink(tx, snap.game.id, locationId, 'parent', snap.resolveParentLocation(locationId, title, input.parentLocation))
      }
      const final = await this.loadSnapshot(tx, snap.game)
      return this.toLocation(final, final.require('location', locationId), paths)
    })
  }

  async deleteLocation(gameName: string, locationId: string): Promise<void> {
    await this.mutate(gameName, async (tx, snap) => {
      snap.require('location', locationId)
      await tx.delete(entities).where(eq(entities.id, locationId))
    })
  }

  // ---------- poznámkové listy ----------

  async listNotes(name: string): Promise<Note[]> {
    const snap = await this.snapshot(this.db, name)
    return snap.list('note').map(n => this.toNote(n))
  }

  async createNote(gameName: string, input: NoteInput): Promise<Note> {
    return this.mutate(gameName, async (tx, snap) => {
      const title = input.title.trim()
      snap.assertNameFree('note', title)
      const id = await this.insertEntity(tx, snap.game.id, 'note', { name: title, fields: {} })
      const final = await this.loadSnapshot(tx, snap.game)
      return this.toNote(final.require('note', id))
    })
  }

  async updateNote(gameName: string, noteId: string, input: NoteInput): Promise<Note> {
    return this.mutate(gameName, async (tx, snap) => {
      const current = snap.require('note', noteId)
      const title = input.title.trim()
      snap.assertNameFree('note', title, noteId)
      await this.updateEntity(tx, noteId, { name: title, fields: current.fields })
      const final = await this.loadSnapshot(tx, snap.game)
      return this.toNote(final.require('note', noteId))
    })
  }

  /** Obsah (`scene_documents`) i připnutí ke scénám (`links`) zmizí kaskádou přes FK na entitu */
  async deleteNote(gameName: string, noteId: string): Promise<void> {
    await this.mutate(gameName, async (tx, snap) => {
      snap.require('note', noteId)
      await tx.delete(entities).where(eq(entities.id, noteId))
    })
  }

  async getNoteDocument(name: string, noteId: string): Promise<ProseDoc | null> {
    const snap = await this.snapshot(this.db, name)
    snap.require('note', noteId)
    return this.readDocument(noteId)
  }

  async saveNoteDocument(name: string, noteId: string, doc: ProseDoc): Promise<void> {
    await this.mutate(name, async (tx, snap) => {
      snap.require('note', noteId)
      await this.writeDocument(tx, snap.game.id, noteId, doc)
    })
  }

  // ---------- sezení ----------

  async listSessions(name: string): Promise<GameSession[]> {
    const snap = await this.snapshot(this.db, name)
    return snap
      .list('session')
      .map(s => this.toSession(s, snap))
      .sort((a, b) => b.startedAt - a.startedAt)
  }

  async createSession(gameName: string, input: GameSessionInput): Promise<GameSession> {
    return this.mutate(gameName, async (tx, snap) => {
      const existing = snap.list('session')
      // Začátek je identita sezení; při kolizi (dvě sezení ve stejné ms) posunout o 1 ms
      let startedAt = input.startedAt
      while (existing.some(s => s.fields.startedAt === startedAt)) startedAt++
      const id = await this.insertEntity(tx, snap.game.id, 'session', {
        name: String(startedAt),
        fields: { startedAt, endedAt: Date.now(), durationSeconds: input.durationSeconds, customDurationSeconds: input.customDurationSeconds, fun: input.fun, description: input.description?.trim() ?? '', adult: input.adult ?? false },
      })
      await this.setLinks(tx, snap.game.id, id, 'scenes', snap.resolveMany('scene', input.scenes))
      const fresh = await this.loadSnapshot(tx, snap.game)
      return this.toSession(fresh.require('session', id), fresh)
    })
  }

  async updateSession(gameName: string, id: string, input: GameSessionInput): Promise<GameSession> {
    return this.mutate(gameName, async (tx, snap) => {
      const current = snap.require('session', id)
      if (input.startedAt !== current.fields.startedAt && snap.list('session').some(s => s.fields.startedAt === input.startedAt)) {
        throw new ConflictError('Sezení se stejným začátkem už existuje.')
      }
      await this.updateEntity(tx, id, {
        name: String(input.startedAt),
        fields: {
          ...current.fields,
          startedAt: input.startedAt,
          durationSeconds: input.durationSeconds,
          // Vynechání vlastní doby ve vstupu ji zruší
          customDurationSeconds: input.customDurationSeconds,
          fun: input.fun,
          description: input.description?.trim() ?? current.fields.description,
          adult: input.adult ?? current.fields.adult ?? false,
        },
      })
      if (input.scenes) await this.setLinks(tx, snap.game.id, id, 'scenes', snap.resolveMany('scene', input.scenes))
      const fresh = await this.loadSnapshot(tx, snap.game)
      return this.toSession(fresh.require('session', id), fresh)
    })
  }

  async deleteSession(gameName: string, id: string): Promise<void> {
    await this.mutate(gameName, async (tx, snap) => {
      snap.require('session', id)
      await tx.delete(entities).where(eq(entities.id, id))
    })
  }

  /** Poškozený / starý tvar v DB se bere jako žádné rozepsané sezení */
  async getSessionDraft(name: string): Promise<SessionDraft | null> {
    const game = await this.requireGameRow(this.db, name)
    const parsed = SessionDraftSchema.safeParse(game.sessionDraft)
    return parsed.success ? parsed.data : null
  }

  /** Průběžné ukládání při psaní – záměrně nemění `updated_at` hry */
  /** Kampaň bez uloženého (nebo s poškozeným) nastavení AI dostane výchozí dvě AI – starší i nově založené kampaně */
  async getGameAi(name: string): Promise<GameAiConfig> {
    const game = await this.requireGameRow(this.db, name)
    const parsed = GameAiConfigSchema.safeParse(upgradeGameAiConfig(game.aiConfig))
    if (!parsed.success) return defaultGameAiConfig()
    const config = pruneModuleUsage(parsed.data)
    return validateGameAiConfig(config) === null ? config : defaultGameAiConfig()
  }

  /** Přiřazení použití modulů k neexistující AI se tiše zahodí (docs/ARCHITECTURE_MODULES.md §7) */
  async saveGameAi(name: string, config: GameAiConfig): Promise<GameAiConfig> {
    const game = await this.requireGameRow(this.db, name)
    const pruned = pruneModuleUsage(config)
    const problem = validateGameAiConfig(pruned)
    if (problem) throw new ValidationError(problem)
    await this.db.update(games).set({ aiConfig: pruned }).where(eq(games.id, game.id))
    return pruned
  }

  async saveSessionDraft(name: string, draft: SessionDraft | null): Promise<void> {
    const game = await this.requireGameRow(this.db, name)
    await this.db.update(games).set({ sessionDraft: draft }).where(eq(games.id, game.id))
  }

  // ---------- události ----------

  async appendEvent(gameName: string, event: GameEventInput): Promise<void> {
    const game = await this.requireGameRow(this.db, gameName)
    await this.db.insert(events).values({ tenantId: this.tenantId, gameId: game.id, sceneId: event.sceneId, kind: event.kind, payload: event.payload ?? {} })
  }

  async listEvents(gameName: string, query: { kinds: readonly string[]; sceneId?: string; limit?: number }): Promise<GameEvent[]> {
    if (query.kinds.length === 0) return []
    const game = await this.requireGameRow(this.db, gameName)
    const limit = Math.min(Math.max(query.limit ?? 100, 1), 500)
    const where = [eq(events.gameId, game.id), inArray(events.kind, [...query.kinds])]
    if (query.sceneId) where.push(eq(events.sceneId, query.sceneId))
    const rows = await this.db
      .select()
      .from(events)
      .where(and(...where))
      .orderBy(desc(events.createdAt), desc(events.id))
      .limit(limit)
    return rows.map(r => ({ id: r.id, sceneId: r.sceneId, kind: r.kind, payload: r.payload, createdAt: ms(r.createdAt) }))
  }

  // ---------- graf entit (docs/TASK_GRAPH_2_CORE.md) ----------

  private toGraphEntity(snap: Snapshot, e: Entity<GraphEntityKind>, paths: Map<string, string>): GraphEntity {
    const f = e.fields
    return {
      id: e.row.id,
      kind: e.kind,
      name: e.row.name,
      aliases: e.row.aliases,
      state: e.row.aiState,
      stateSceneId: f.stateSceneId,
      notes: e.row.notes,
      hasSecret: f.secret.trim() !== '',
      image: imageRef(e.row, paths),
      ...('status' in f ? { status: f.status } : {}),
      ...('player' in f ? { player: f.player } : {}),
      ...(e.kind === 'storyline' || e.kind === 'location' ? { parentId: snap.one(e, 'parent')?.row.id ?? null } : {}),
      createdAt: ms(e.row.createdAt),
      updatedAt: ms(e.row.updatedAt),
    }
  }

  private toGraphLink(link: LinkRow): GraphLink {
    const data = RelatedLinkData.parse(link.data ?? {})
    return { id: link.id, fromId: link.fromId, toId: link.toId, note: data.note, by: data.by }
  }

  /** Původ změny musí být platný; scéna původu musí v kampani existovat */
  private checkOrigin(snap: Snapshot, origin: GraphOrigin): GraphOrigin {
    const parsed = parseInput(GraphOriginSchema, origin)
    if (parsed.sceneId) snap.require('scene', parsed.sceneId)
    return parsed
  }

  /** Scéna, ze které pochází nová hodnota: u AI scéna původu, u hráče poslední scéna kampaně */
  private sourceSceneId(snap: Snapshot, origin: GraphOrigin): string | null {
    return origin.by === 'ai' ? (origin.sceneId ?? null) : (snap.list('scene').at(-1)?.row.id ?? null)
  }

  /** Dosavadní hodnota pochází ze scény pozdější než `sceneId` (pořadí děje = pořadí scén) */
  private isNewer(snap: Snapshot, existingSceneId: string | null, sceneId: string | undefined): boolean {
    if (!existingSceneId || !sceneId) return false
    const existing = snap.get('scene', existingSceneId)
    const current = snap.get('scene', sceneId)
    return Boolean(existing && current && existing.row.sortOrder > current.row.sortOrder)
  }

  private assertGraphNameFree(snap: Snapshot, kind: GraphEntityKind, name: string, exceptId?: string): void {
    const existing = snap.byName(kind, name)
    if (existing && existing.row.id !== exceptId) throw new ConflictError(CONFLICT_MESSAGE[kind](name), existing.row.id)
  }

  /** Zapíše změnu grafu do historie (`events`) a vrátí ji ve tvaru API (bez textů tajemství) */
  private async logChange(tx: Tx, snap: Snapshot, origin: GraphOrigin, draft: ChangeDraft, result?: GraphWriteResult): Promise<GraphChange> {
    const payload: GraphChangePayload = {
      ...draft,
      by: origin.by,
      ...(origin.sceneId ? { sceneId: origin.sceneId } : {}),
      ...(origin.runId ? { runId: origin.runId } : {}),
      ...(origin.moduleId ? { moduleId: origin.moduleId } : {}),
    }
    const [row] = await tx
      .insert(events)
      .values({ tenantId: this.tenantId, gameId: snap.game.id, sceneId: origin.sceneId ?? null, kind: GRAPH_CHANGE_EVENT, payload })
      .returning({ id: events.id, createdAt: events.createdAt })
    const change = toGraphChange(row.id, row.createdAt, payload) as GraphChange
    if (result) (change.skipped ? result.skipped : result.applied).push(change)
    return change
  }

  /** Úplný snímek entity grafu (smazání, sloučení) – z něj jde entita obnovit */
  private entitySnapshot(snap: Snapshot, e: Entity<GraphEntityKind>): EntitySnapshot {
    const { secret, ...fields } = e.fields
    const related = snap.links
      .filter(l => l.kind === 'related' && (l.fromId === e.row.id || l.toId === e.row.id))
      .map(l => ({ otherId: l.fromId === e.row.id ? l.toId : l.fromId, outgoing: l.fromId === e.row.id, data: RelatedLinkData.parse(l.data ?? {}) }))
    return {
      id: e.row.id,
      kind: e.kind,
      name: e.row.name,
      aliases: e.row.aliases,
      state: e.row.aiState,
      notes: e.row.notes,
      secret,
      fields,
      schemaVersion: currentVersion(e.kind),
      imageAssetId: e.row.imageAssetId,
      imageUrl: e.row.imageUrl,
      sortOrder: e.row.sortOrder,
      parentId: snap.one(e, 'parent')?.row.id ?? null,
      related,
      children: snap.links.filter(l => l.kind === 'parent' && l.toId === e.row.id).map(l => l.fromId),
      sceneLinks: snap.links
        .filter(l => l.toId === e.row.id && snap.byId.get(l.fromId)?.kind === 'scene')
        .map(l => ({ sceneId: l.fromId, kind: l.kind, position: l.position })),
    }
  }

  /** Vynuluje aktuální linku kampaně (nebo ji nahradí), pokud je to `storylineId` */
  private async replaceCurrentStoryline(tx: Tx, gameId: string, storylineId: string, replacement: string | null): Promise<void> {
    const [game] = await tx.select({ preferences: games.preferences }).from(games).where(eq(games.id, gameId))
    const prefs = campaignPreferencesFrom(game?.preferences)
    if (prefs.currentStorylineId !== storylineId) return
    await tx.update(games).set({ preferences: { ...prefs, currentStorylineId: replacement } }).where(eq(games.id, gameId))
  }

  /** Založí nebo přepíše vazbu `related` a→b (existující vazbu opačného směru nahradí); vrací id vazby */
  private async writeRelated(tx: Tx, snap: Snapshot, aId: string, bId: string, data: RelatedLinkData, existing?: LinkRow): Promise<number> {
    if (existing && existing.fromId === aId) {
      await tx.update(links).set({ data }).where(eq(links.id, existing.id))
      return existing.id
    }
    if (existing) await tx.delete(links).where(eq(links.id, existing.id))
    const position = snap.byId.get(aId)?.out.get('related')?.length ?? 0
    const [row] = await tx.insert(links).values({ gameId: snap.game.id, fromId: aId, toId: bId, kind: 'related', position, data }).returning({ id: links.id })
    return row.id
  }

  private linkInfo(link: LinkRow): { note: string; by: GraphAuthor; sceneId: string | null; fromId: string; toId: string } {
    const data = RelatedLinkData.parse(link.data ?? {})
    return { ...data, fromId: link.fromId, toId: link.toId }
  }

  /**
   * Zapíše změny polí entity grafu; každé změněné pole = jedna změna v historii. `protect` = ochrana před návratem
   * děje u změn od AI; `sceneIds` = scéna původu stavu / tajemství místo výchozí (vrácení změny).
   */
  private async writeEntityFields(
    tx: Tx,
    snap: Snapshot,
    paths: Map<string, string>,
    e: Entity<GraphEntityKind>,
    input: GraphEntityUpdateInput,
    origin: GraphOrigin,
    result: GraphWriteResult,
    opts: { protect: boolean; revertOf?: number; sceneIds?: { state?: string | null; secret?: string | null } },
  ): Promise<void> {
    const f = e.fields
    const ai = origin.by === 'ai'
    const source = this.sourceSceneId(snap, origin)
    const columns: { name?: string; aliases?: string[]; aiState?: string; notes?: string; image?: ImageColumns } = {}
    let fields: FieldsOf<GraphEntityKind> = { ...f }
    let fieldsChanged = false
    const log = (draft: ChangeDraft) =>
      this.logChange(tx, snap, origin, { ...draft, entityId: e.row.id, ...(opts.revertOf !== undefined ? { revertOf: opts.revertOf } : {}) }, result)

    if (input.name !== undefined && input.name.trim() !== e.row.name) {
      if (e.kind === 'character') throw new ValidationError('Jméno postavy se mění v dialogu postavy.')
      const name = input.name.trim()
      this.assertGraphNameFree(snap, e.kind, name, e.row.id)
      columns.name = name
      await log({ op: 'entity.update', field: 'name', before: e.row.name, after: name })
    }
    if (input.aliases !== undefined) {
      const aliases = normalizeAliases(input.aliases, columns.name ?? e.row.name)
      if (JSON.stringify(aliases) !== JSON.stringify(e.row.aliases)) {
        columns.aliases = aliases
        await log({ op: 'entity.update', field: 'aliases', before: e.row.aliases, after: aliases })
      }
    }
    for (const field of ['state', 'secret'] as const) {
      const next = input[field]
      const current = field === 'state' ? e.row.aiState : f.secret
      if (next === undefined || next === current) continue
      const sceneKey = field === 'state' ? 'stateSceneId' : 'secretSceneId'
      const beforeSceneId = f[sceneKey]
      if (opts.protect && ai && this.isNewer(snap, beforeSceneId, origin.sceneId)) {
        await log({ op: 'entity.update', field, before: current, after: next, skipped: 'newer' })
        continue
      }
      const sceneOverride = opts.sceneIds?.[field]
      const afterSceneId = sceneOverride !== undefined ? sceneOverride : source
      if (field === 'state') columns.aiState = next
      else fields = { ...fields, secret: next }
      fields = { ...fields, [sceneKey]: afterSceneId }
      fieldsChanged = true
      await log({ op: 'entity.update', field, before: current, after: next, beforeSceneId, afterSceneId })
    }
    if (input.notes !== undefined && input.notes !== e.row.notes) {
      columns.notes = input.notes
      await log({ op: 'entity.update', field: 'notes', before: e.row.notes, after: input.notes })
    }
    if (input.status !== undefined) {
      if (!('status' in f)) throw new ValidationError('Uzavřít jde jen dějovou linku.')
      if (input.status !== f.status) {
        if (opts.protect && ai && this.isNewer(snap, f.stateSceneId, origin.sceneId)) {
          await log({ op: 'entity.update', field: 'status', before: f.status, after: input.status, skipped: 'newer' })
        } else {
          fields = { ...fields, status: input.status } as FieldsOf<GraphEntityKind>
          fieldsChanged = true
          await log({ op: 'entity.update', field: 'status', before: f.status, after: input.status })
        }
      }
    }
    if (input.parentId !== undefined) {
      if (e.kind !== 'storyline' && e.kind !== 'location') throw new ValidationError('Nadřazenou entitu má jen dějová linka a místo.')
      const before = snap.one(e, 'parent')?.row.id ?? null
      const after = snap.resolveGraphParent(e.row.id, e.kind, input.parentId)
      if (after !== before) {
        await this.setLink(tx, snap.game.id, e.row.id, 'parent', after)
        await log({ op: 'entity.update', field: 'parent', before, after })
      }
    }
    if (input.image !== undefined) {
      const image = this.imageColumns(input.image, paths, e.row)
      const before = imageRef(e.row, paths)
      const after = imageRef(image, paths)
      if (after !== before) {
        columns.image = image
        await log({ op: 'entity.update', field: 'image', before, after })
      }
    }
    if (fieldsChanged || Object.keys(columns).length > 0) {
      await this.updateEntity<GraphEntityKind>(tx, e.row.id, { ...columns, ...(fieldsChanged ? { fields } : {}) })
    }
  }

  /** Založí entitu grafu podle vstupu a zapíše `entity.create` (tajemství je v něm, klientovi se neposílá) */
  private async insertGraphEntity(tx: Tx, snap: Snapshot, paths: Map<string, string>, input: GraphEntityCreateInput, origin: GraphOrigin, result: GraphWriteResult): Promise<string> {
    const kind = input.kind
    if (input.status !== undefined && kind !== 'storyline') throw new ValidationError('Uzavřít jde jen dějovou linku.')
    if (input.parentId && kind !== 'storyline' && kind !== 'location') throw new ValidationError('Nadřazenou entitu má jen dějová linka a místo.')
    const parts = kind === 'character' ? splitCharacterName(input.name) : null
    const name = parts ? fullName(parts.firstName, parts.lastName) : input.name.trim()
    this.assertGraphNameFree(snap, kind, name)
    const source = this.sourceSceneId(snap, origin)
    const state = input.state ?? ''
    const secret = input.secret ?? ''
    const graphFields = { secret, stateSceneId: state ? source : null, secretSceneId: secret ? source : null }
    const fields: FieldsOf<GraphEntityKind> = parts
      ? { ...parts, link: null, sceneAddedAt: null, player: false, ...graphFields }
      : kind === 'storyline'
        ? { status: input.status ?? 'active', ...graphFields }
        : graphFields
    const parentId = kind === 'storyline' || kind === 'location' ? snap.resolveGraphParent(undefined, kind, input.parentId) : null
    const aliases = normalizeAliases(input.aliases ?? [], name)
    const image = this.imageColumns(input.image ?? null, paths)
    const sortOrder = kind === 'character' ? snap.list('character').reduce((max, c) => Math.max(max, c.row.sortOrder), -1) + 1 : 0
    const id = await this.insertEntity<GraphEntityKind>(tx, snap.game.id, kind, { name, fields, aliases, notes: input.notes ?? '', aiState: state, sortOrder, image })
    if (parentId) await this.setLink(tx, snap.game.id, id, 'parent', parentId)
    await this.logChange(
      tx,
      snap,
      origin,
      {
        op: 'entity.create',
        entityId: id,
        before: null,
        after: { kind, name, aliases, state, notes: input.notes ?? '', secret, ...('status' in fields ? { status: fields.status } : {}), parentId, image: imageRef(image, paths) },
      },
      result,
    )
    return id
  }

  /** Smaže entitu grafu a zapíše `entity.delete` se snímkem, ze kterého jde obnovit */
  private async removeGraphEntity(tx: Tx, snap: Snapshot, e: Entity<GraphEntityKind>, origin: GraphOrigin, result: GraphWriteResult, revertOf?: number): Promise<void> {
    const before = this.entitySnapshot(snap, e)
    if (e.kind === 'storyline') await this.replaceCurrentStoryline(tx, snap.game.id, e.row.id, null)
    // Vazby, rodičovství i přiřazení ke scénám zmizí kaskádou; repliky postavy si ponechají snímek jména
    await tx.delete(entities).where(eq(entities.id, e.row.id))
    await this.logChange(tx, snap, origin, { op: 'entity.delete', entityId: e.row.id, before, after: null, ...(revertOf !== undefined ? { revertOf } : {}) }, result)
  }

  /** Obnoví smazanou entitu ze snímku (vrácení smazání) – vazby a scény jen tam, kde to jde bez kolize */
  private async restoreGraphEntity(tx: Tx, snap: Snapshot, saved: EntitySnapshot, origin: GraphOrigin, result: GraphWriteResult, revertOf: number): Promise<void> {
    if (snap.byId.has(saved.id)) throw new ValidationError(`Entita „${saved.name}“ už existuje.`)
    this.assertGraphNameFree(snap, saved.kind, saved.name)
    const fields = parseFields(saved.kind, { ...(saved.fields as object), secret: saved.secret }, saved.schemaVersion)
    await this.insertEntity<GraphEntityKind>(tx, snap.game.id, saved.kind, {
      id: saved.id,
      name: saved.name,
      fields,
      aliases: saved.aliases,
      notes: saved.notes,
      aiState: saved.state,
      sortOrder: saved.sortOrder,
      image: { imageAssetId: saved.imageAssetId, imageUrl: saved.imageUrl },
    })
    if (saved.parentId && snap.byId.has(saved.parentId)) await this.setLink(tx, snap.game.id, saved.id, 'parent', saved.parentId)
    for (const childId of saved.children) {
      const child = snap.byId.get(childId)
      if (child && !child.out.get('parent')?.length) await tx.insert(links).values({ gameId: snap.game.id, fromId: childId, toId: saved.id, kind: 'parent', position: 0 })
    }
    for (const r of saved.related) {
      if (!snap.byId.has(r.otherId) || snap.relatedBetween(saved.id, r.otherId)) continue
      const [fromId, toId] = r.outgoing ? [saved.id, r.otherId] : [r.otherId, saved.id]
      await tx.insert(links).values({ gameId: snap.game.id, fromId, toId, kind: 'related', position: 0, data: r.data })
    }
    for (const s of saved.sceneLinks) {
      const scene = snap.byId.get(s.sceneId)
      if (!scene) continue
      const present = scene.out.get(s.kind) ?? []
      const single = s.kind === 'location' || s.kind === 'storyline'
      if (single ? present.length > 0 : present.some(l => l.toId === saved.id)) continue
      await tx.insert(links).values({ gameId: snap.game.id, fromId: s.sceneId, toId: saved.id, kind: s.kind, position: single ? 0 : present.length })
    }
    await this.logChange(tx, snap, origin, { op: 'entity.create', entityId: saved.id, before: null, after: { ...saved }, revertOf }, result)
  }

  /** Proč nejde vrátit založení entity (na entitu mezitím něco navázalo), nebo null */
  private async createRevertBlocker(tx: Tx, snap: Snapshot, e: Entity<GraphEntityKind>, changeId: number): Promise<string | null> {
    const id = e.row.id
    const later = await tx
      .select({ id: events.id, payload: events.payload })
      .from(events)
      .where(
        and(
          eq(events.gameId, snap.game.id),
          eq(events.kind, GRAPH_CHANGE_EVENT),
          sql`${events.id} > ${changeId}`,
          sql`(${events.payload}->>'entityId' = ${id} OR ${events.payload}->>'otherEntityId' = ${id} OR ${events.payload}->>'before' = ${id} OR ${events.payload}->>'after' = ${id})`,
        ),
      )
    const reverted = await this.revertedIds(tx, snap.game.id)
    const active = later.filter(r => {
      const p = GraphChangePayload.safeParse(r.payload)
      return p.success && !p.data.skipped && p.data.revertOf === undefined && !reverted.has(r.id)
    })
    if (active.length > 0) return `Na „${e.row.name}“ od založení navázaly další změny (${active.length}) – vrať nejdřív je, nebo entitu smaž.`
    const incoming = snap.links.filter(l => l.toId === id)
    if (incoming.some(l => snap.byId.get(l.fromId)?.kind === 'scene')) return `„${e.row.name}“ už je přiřazená ke scénám – entitu smaž, nebo ji nejdřív ze scén odeber.`
    if (incoming.length > 0) return `K „${e.row.name}“ už vede vazba nebo pod ni patří jiná entita.`
    if (e.kind === 'character') {
      const spoken = await tx.select({ id: sceneEntries.id }).from(sceneEntries).where(eq(sceneEntries.speakerId, id)).limit(1)
      if (spoken.length > 0) return `Postava „${e.row.name}“ už má repliky ve scénách.`
    }
    return null
  }

  /** Id změn grafu, které už někdo vrátil */
  private async revertedIds(exec: Executor, gameId: string): Promise<Set<number>> {
    const rows = await exec
      .select({ revertOf: sql<string>`${events.payload}->>'revertOf'` })
      .from(events)
      .where(and(eq(events.gameId, gameId), eq(events.kind, GRAPH_CHANGE_EVENT), sql`${events.payload} ? 'revertOf'`))
    return new Set(rows.map(r => Number(r.revertOf)))
  }

  private async requireChange(exec: Executor, gameId: string, changeId: number): Promise<GraphChangePayload> {
    const rows = await exec
      .select({ payload: events.payload })
      .from(events)
      .where(and(eq(events.gameId, gameId), eq(events.kind, GRAPH_CHANGE_EVENT), eq(events.id, changeId)))
      .limit(1)
    const parsed = rows[0] ? GraphChangePayload.safeParse(rows[0].payload) : null
    if (!parsed?.success) throw new NotFoundError(`Změna grafu „${changeId}“ neexistuje.`)
    return parsed.data
  }

  /** Vrátí jednu změnu: provede opačnou změnu jako novou (s `revertOf`) */
  private async revertOne(tx: Tx, game: GameRow, changeId: number, origin: GraphOrigin, result: GraphWriteResult): Promise<void> {
    const snap = await this.loadSnapshot(tx, game)
    const paths = await this.assetPaths(tx, game.id)
    const p = await this.requireChange(tx, game.id, changeId)
    if (p.skipped) throw new ValidationError('Přeskočená změna se neprovedla – není co vracet.')
    if ((await this.revertedIds(tx, game.id)).has(changeId)) throw new ValidationError('Tato změna už je vrácená.')
    const entity = p.entityId ? snap.byId.get(p.entityId) : undefined
    const graphEntity = entity && isGraphKind(entity.kind) ? (entity as Entity<GraphEntityKind>) : undefined
    switch (p.op) {
      case 'entity.update': {
        if (!graphEntity || !p.field) throw new NotFoundError('Entita, které se změna týká, už neexistuje.')
        const key = p.field === 'parent' ? 'parentId' : p.field
        const sceneIds = p.field === 'state' || p.field === 'secret' ? { [p.field]: p.beforeSceneId ?? null } : undefined
        const before = p.field === 'parent' && typeof p.before === 'string' && !snap.byId.has(p.before) ? null : p.before
        const input = parseInput(GraphEntityUpdateInputSchema, { [key]: before })
        await this.writeEntityFields(tx, snap, paths, graphEntity, input, origin, result, { protect: false, revertOf: changeId, sceneIds })
        return
      }
      case 'entity.create': {
        if (!graphEntity) throw new NotFoundError('Entita už neexistuje.')
        const blocker = await this.createRevertBlocker(tx, snap, graphEntity, changeId)
        if (blocker) throw new ValidationError(blocker)
        await this.removeGraphEntity(tx, snap, graphEntity, origin, result, changeId)
        return
      }
      case 'entity.delete': {
        const saved = EntitySnapshotSchema.safeParse(p.before)
        if (!saved.success) throw new ValidationError('Ze záznamu nejde entitu obnovit.')
        await this.restoreGraphEntity(tx, snap, saved.data, origin, result, changeId)
        return
      }
      case 'entity.merge':
        throw new ValidationError('Sloučení entit vrátit nejde.')
      case 'link.set':
      case 'link.remove': {
        const aId = p.entityId
        const bId = p.otherEntityId
        if (!aId || !bId || !snap.byId.has(aId) || !snap.byId.has(bId)) throw new NotFoundError('Entita vazby už neexistuje.')
        const existing = snap.relatedBetween(aId, bId)
        const restore = LinkInfoSchema.safeParse(p.before)
        if (!restore.success) {
          // Vazba před změnou neexistovala → vrácení ji odebere
          if (!existing) throw new ValidationError('Vazba už neexistuje.')
          await tx.delete(links).where(eq(links.id, existing.id))
          await this.logChange(tx, snap, origin, { op: 'link.remove', entityId: aId, otherEntityId: bId, linkId: existing.id, before: this.linkInfo(existing), after: null, revertOf: changeId }, result)
          return
        }
        if (p.op === 'link.remove' && existing) throw new ValidationError('Mezi entitami už vazba je.')
        const r = restore.data
        const [fromId, toId] = r.fromId && r.toId && snap.byId.has(r.fromId) && snap.byId.has(r.toId) ? [r.fromId, r.toId] : [aId, bId]
        const linkId = await this.writeRelated(tx, snap, fromId, toId, { note: r.note, by: r.by, sceneId: r.sceneId ?? null }, existing)
        await this.logChange(
          tx,
          snap,
          origin,
          { op: 'link.set', entityId: aId, otherEntityId: bId, linkId, before: existing ? this.linkInfo(existing) : null, after: { note: r.note, by: r.by }, revertOf: changeId },
          result,
        )
        return
      }
      case 'scene.storyline':
      case 'scene.location': {
        const scene = p.entityId ? snap.get('scene', p.entityId) : undefined
        if (!scene) throw new NotFoundError('Scéna už neexistuje.')
        const kind = p.op === 'scene.storyline' ? 'storyline' : 'location'
        const target = typeof p.before === 'string' && snap.get(kind, p.before) ? p.before : null
        const current = snap.one(scene, kind)?.row.id ?? null
        if (target === current) return
        await this.setLink(tx, snap.game.id, scene.row.id, kind, target)
        await this.logChange(tx, snap, origin, { op: p.op, entityId: scene.row.id, before: current, after: target, revertOf: changeId }, result)
        return
      }
    }
  }

  async getGraph(gameName: string): Promise<GraphSnapshot> {
    const game = await this.requireGameRow(this.db, gameName)
    const [snap, paths] = await Promise.all([this.loadSnapshot(this.db, game), this.assetPaths(this.db, game.id)])
    return {
      entities: snap.graphEntities().map(e => this.toGraphEntity(snap, e, paths)),
      links: snap.links.filter(l => l.kind === 'related').map(l => this.toGraphLink(l)),
    }
  }

  async getGraphSecrets(gameName: string, entityIds: readonly string[]): Promise<Record<string, string>> {
    const snap = await this.snapshot(this.db, gameName)
    const result: Record<string, string> = {}
    for (const id of entityIds) {
      const e = snap.byId.get(id)
      if (e && isGraphKind(e.kind)) result[id] = (e as Entity<GraphEntityKind>).fields.secret
    }
    return result
  }

  async createGraphEntity(gameName: string, input: GraphEntityCreateInput, origin: GraphOrigin): Promise<GraphWriteResult> {
    const parsed = parseInput(GraphEntityCreateInputSchema, input)
    return this.mutate(gameName, async (tx, snap, paths) => {
      const o = this.checkOrigin(snap, origin)
      const result: GraphWriteResult = { applied: [], skipped: [] }
      result.entityId = await this.insertGraphEntity(tx, snap, paths, parsed, o, result)
      return result
    })
  }

  async updateGraphEntity(gameName: string, entityId: string, input: GraphEntityUpdateInput, origin: GraphOrigin): Promise<GraphWriteResult> {
    const parsed = parseInput(GraphEntityUpdateInputSchema, input)
    return this.mutate(gameName, async (tx, snap, paths) => {
      let o = this.checkOrigin(snap, origin)
      const e = snap.requireGraph(entityId)
      if (o.by === 'ai') {
        if (parsed.notes !== undefined && parsed.notes !== e.row.notes) throw new ValidationError('AI nesmí měnit poznámky hráče.')
        // Uzavření linky bez scény původu: scénou původu je poslední scéna linky
        const closing = 'status' in e.fields && parsed.status === 'closed' && e.fields.status !== 'closed'
        if (!o.sceneId && closing) {
          const last = snap.list('scene').filter(s => snap.one(s, 'storyline')?.row.id === e.row.id).at(-1)
          if (last) o = { ...o, sceneId: last.row.id }
        }
        const protectedChange = (parsed.state !== undefined && parsed.state !== e.row.aiState) || (parsed.secret !== undefined && parsed.secret !== e.fields.secret)
        if (!o.sceneId && protectedChange) throw new ValidationError('Změna stavu nebo tajemství od AI musí uvést scénu, ze které vzešla.')
      }
      const result: GraphWriteResult = { applied: [], skipped: [] }
      await this.writeEntityFields(tx, snap, paths, e, parsed, o, result, { protect: true })
      return result
    })
  }

  async deleteGraphEntity(gameName: string, entityId: string, origin: GraphOrigin): Promise<GraphWriteResult> {
    return this.mutate(gameName, async (tx, snap) => {
      const o = this.checkOrigin(snap, origin)
      if (o.by === 'ai') throw new ValidationError('AI entity grafu nemaže.')
      const result: GraphWriteResult = { applied: [], skipped: [] }
      await this.removeGraphEntity(tx, snap, snap.requireGraph(entityId), o, result)
      return result
    })
  }

  async mergeGraphEntities(gameName: string, keepId: string, removeId: string, origin: GraphOrigin): Promise<GraphWriteResult> {
    return this.mutate(gameName, async (tx, snap) => {
      const o = this.checkOrigin(snap, origin)
      if (o.by === 'ai') throw new ValidationError('AI entity grafu neslučuje.')
      const keep = snap.requireGraph(keepId)
      const remove = snap.requireGraph(removeId)
      if (keep.row.id === remove.row.id) throw new ValidationError('Entitu nejde sloučit samu se sebou.')
      if (keep.kind !== remove.kind) throw new ValidationError('Sloučit jde jen entity stejného druhu.')
      const before = this.entitySnapshot(snap, remove)
      const gameId = snap.game.id

      // Další jména, stav, tajemství a poznámky: ponechaná entita má přednost, prázdné doplní ta odstraněná
      const aliases = normalizeAliases([...keep.row.aliases, remove.row.name, ...remove.row.aliases], keep.row.name)
      let fields: FieldsOf<GraphEntityKind> = { ...keep.fields }
      if (!fields.secret.trim() && remove.fields.secret.trim()) fields = { ...fields, secret: remove.fields.secret, secretSceneId: remove.fields.secretSceneId }
      const takeState = !keep.row.aiState.trim() && remove.row.aiState.trim() !== ''
      if (takeState) fields = { ...fields, stateSceneId: remove.fields.stateSceneId }
      const notes = [keep.row.notes.trim(), remove.row.notes.trim()].filter(Boolean).join('\n\n')
      await this.updateEntity<GraphEntityKind>(tx, keep.row.id, { aliases, fields, notes, ...(takeState ? { aiState: remove.row.aiState } : {}) })

      // Nadřazená entita a podřízené
      if (!snap.one(keep, 'parent')) {
        const parent = snap.one(remove, 'parent')
        if (parent && parent.row.id !== keep.row.id) await this.setLink(tx, gameId, keep.row.id, 'parent', parent.row.id)
      }
      for (const l of snap.links.filter(l => l.kind === 'parent' && l.toId === remove.row.id)) {
        if (l.fromId === keep.row.id) await tx.delete(links).where(eq(links.id, l.id))
        else await tx.update(links).set({ toId: keep.row.id }).where(eq(links.id, l.id))
      }

      // Vazby: kolizní spojit (věty za sebe), ostatní přepojit
      for (const l of snap.links.filter(l => l.kind === 'related' && (l.fromId === remove.row.id || l.toId === remove.row.id))) {
        const otherId = l.fromId === remove.row.id ? l.toId : l.fromId
        if (otherId === keep.row.id) {
          await tx.delete(links).where(eq(links.id, l.id))
          continue
        }
        const clash = snap.relatedBetween(keep.row.id, otherId)
        if (clash) {
          const a = RelatedLinkData.parse(clash.data ?? {})
          const b = RelatedLinkData.parse(l.data ?? {})
          const sceneId = this.isNewer(snap, b.sceneId, a.sceneId ?? undefined) ? b.sceneId : a.sceneId
          const by: GraphAuthor = a.by === 'player' || b.by === 'player' ? 'player' : 'ai'
          await tx.update(links).set({ data: { note: joinNotes(a.note, b.note), by, sceneId } }).where(eq(links.id, clash.id))
          await tx.delete(links).where(eq(links.id, l.id))
        } else if (l.fromId === remove.row.id) await tx.update(links).set({ fromId: keep.row.id }).where(eq(links.id, l.id))
        else await tx.update(links).set({ toId: keep.row.id }).where(eq(links.id, l.id))
      }

      // Scény: přiřazení přepojit (postava ve scéně dvakrát → jen jednou)
      for (const l of snap.links.filter(l => l.toId === remove.row.id && snap.byId.get(l.fromId)?.kind === 'scene')) {
        const scene = snap.byId.get(l.fromId) as Entity
        if ((scene.out.get(l.kind) ?? []).some(x => x.toId === keep.row.id)) await tx.delete(links).where(eq(links.id, l.id))
        else await tx.update(links).set({ toId: keep.row.id }).where(eq(links.id, l.id))
      }
      if (keep.kind === 'character') await tx.update(sceneEntries).set({ speakerId: keep.row.id, speakerName: keep.row.name }).where(eq(sceneEntries.speakerId, remove.row.id))
      if (keep.kind === 'storyline') await this.replaceCurrentStoryline(tx, gameId, remove.row.id, keep.row.id)

      await tx.delete(entities).where(eq(entities.id, remove.row.id))
      const result: GraphWriteResult = { applied: [], skipped: [] }
      await this.logChange(tx, snap, o, { op: 'entity.merge', entityId: keep.row.id, otherEntityId: remove.row.id, before, after: null }, result)
      return result
    })
  }

  async setGraphLink(gameName: string, aId: string, bId: string, input: GraphLinkInput, origin: GraphOrigin): Promise<GraphWriteResult> {
    const parsed = parseInput(GraphLinkInputSchema, input)
    return this.mutate(gameName, async (tx, snap) => {
      const o = this.checkOrigin(snap, origin)
      snap.requireGraph(aId)
      snap.requireGraph(bId)
      if (aId === bId) throw new ValidationError('Vazba musí spojovat dvě různé entity.')
      const result: GraphWriteResult = { applied: [], skipped: [] }
      const existing = snap.relatedBetween(aId, bId)
      const note = parsed.note
      const data: RelatedLinkData = { note, by: o.by, sceneId: this.sourceSceneId(snap, o) }
      const base = { op: 'link.set' as const, entityId: aId, otherEntityId: bId }
      if (!existing) {
        const linkId = await this.writeRelated(tx, snap, aId, bId, data)
        await this.logChange(tx, snap, o, { ...base, linkId, before: null, after: { note, by: o.by } }, result)
        return result
      }
      const old = this.linkInfo(existing)
      if (old.note === note) return result
      if (o.by === 'ai') {
        if (old.by === 'player') {
          await this.logChange(tx, snap, o, { ...base, linkId: existing.id, before: old, after: { note, by: o.by }, skipped: 'player' }, result)
          return result
        }
        if (!o.sceneId) throw new ValidationError('Přepsání věty vazby od AI musí uvést scénu, ze které vzešlo.')
        if (this.isNewer(snap, old.sceneId, o.sceneId)) {
          await this.logChange(tx, snap, o, { ...base, linkId: existing.id, before: old, after: { note, by: o.by }, skipped: 'newer' }, result)
          return result
        }
      }
      const linkId = await this.writeRelated(tx, snap, aId, bId, data, existing)
      await this.logChange(tx, snap, o, { ...base, linkId, before: old, after: { note, by: o.by } }, result)
      return result
    })
  }

  async removeGraphLink(gameName: string, aId: string, bId: string, origin: GraphOrigin): Promise<GraphWriteResult> {
    return this.mutate(gameName, async (tx, snap) => {
      const o = this.checkOrigin(snap, origin)
      if (o.by === 'ai') throw new ValidationError('AI vazby grafu nemaže.')
      const existing = snap.relatedBetween(aId, bId)
      if (!existing) throw new NotFoundError('Mezi entitami žádná vazba není.')
      await tx.delete(links).where(eq(links.id, existing.id))
      const result: GraphWriteResult = { applied: [], skipped: [] }
      await this.logChange(tx, snap, o, { op: 'link.remove', entityId: aId, otherEntityId: bId, linkId: existing.id, before: this.linkInfo(existing), after: null }, result)
      return result
    })
  }

  async setScenesStoryline(gameName: string, sceneIds: readonly string[], storylineId: string | null, origin: GraphOrigin): Promise<GraphWriteResult> {
    return this.mutate(gameName, async (tx, snap) => {
      const o = this.checkOrigin(snap, origin)
      const target = storylineId === null ? null : snap.require('storyline', storylineId).row.id
      const scenes = [...new Set(sceneIds)].map(id => snap.require('scene', id))
      const result: GraphWriteResult = { applied: [], skipped: [] }
      for (const scene of scenes) {
        const before = snap.one(scene, 'storyline')?.row.id ?? null
        if (before === target) continue
        await this.setLink(tx, snap.game.id, scene.row.id, 'storyline', target)
        await this.logChange(tx, snap, o, { op: 'scene.storyline', entityId: scene.row.id, before, after: target }, result)
      }
      return result
    })
  }

  async setSceneLocation(gameName: string, sceneId: string, locationId: string | null, origin: GraphOrigin): Promise<GraphWriteResult> {
    return this.mutate(gameName, async (tx, snap) => {
      const o = this.checkOrigin(snap, origin)
      const scene = snap.require('scene', sceneId)
      const target = locationId === null ? null : snap.require('location', locationId).row.id
      const before = snap.one(scene, 'location')?.row.id ?? null
      const result: GraphWriteResult = { applied: [], skipped: [] }
      if (before === target) return result
      await this.setLink(tx, snap.game.id, sceneId, 'location', target)
      await this.logChange(tx, snap, o, { op: 'scene.location', entityId: sceneId, before, after: target }, result)
      return result
    })
  }

  async listGraphChanges(gameName: string, query: GraphChangesQuery, options: { revealSecrets?: boolean } = {}): Promise<GraphChange[]> {
    const q = parseInput(GraphChangesQuerySchema, query)
    const game = await this.requireGameRow(this.db, gameName)
    const where = [eq(events.gameId, game.id), eq(events.kind, GRAPH_CHANGE_EVENT)]
    if (q.beforeId !== undefined) where.push(sql`${events.id} < ${q.beforeId}`)
    if (q.entityId) {
      const id = q.entityId
      where.push(sql`(${events.payload}->>'entityId' = ${id} OR ${events.payload}->>'otherEntityId' = ${id} OR ${events.payload}->>'before' = ${id} OR ${events.payload}->>'after' = ${id})`)
    }
    if (q.sceneId) where.push(sql`(${events.sceneId} = ${q.sceneId} OR ${events.payload}->>'entityId' = ${q.sceneId})`)
    if (q.runId) where.push(sql`${events.payload}->>'runId' = ${q.runId}`)
    const rows = await this.db
      .select({ id: events.id, createdAt: events.createdAt, payload: events.payload })
      .from(events)
      .where(and(...where))
      .orderBy(desc(events.id))
      .limit(q.limit ?? 100)
    return rows.flatMap(r => toGraphChange(r.id, r.createdAt, r.payload, options.revealSecrets === true) ?? [])
  }

  async revertGraphChange(gameName: string, changeId: number, origin: GraphOrigin): Promise<GraphWriteResult> {
    return this.mutate(gameName, async (tx, snap) => {
      const o = this.checkOrigin(snap, origin)
      const result: GraphWriteResult = { applied: [], skipped: [] }
      await this.revertOne(tx, snap.game, changeId, o, result)
      return result
    })
  }

  async revertGraphRun(gameName: string, runId: string, origin: GraphOrigin): Promise<GraphWriteResult> {
    return this.mutate(gameName, async (tx, snap) => {
      const o = this.checkOrigin(snap, origin)
      const rows = await tx
        .select({ id: events.id, payload: events.payload })
        .from(events)
        .where(and(eq(events.gameId, snap.game.id), eq(events.kind, GRAPH_CHANGE_EVENT), sql`${events.payload}->>'runId' = ${runId}`))
        .orderBy(desc(events.id))
      const reverted = await this.revertedIds(tx, snap.game.id)
      const targets = rows.filter(r => {
        const p = GraphChangePayload.safeParse(r.payload)
        return p.success && !p.data.skipped && p.data.revertOf === undefined && !reverted.has(r.id)
      })
      if (targets.length === 0) throw new ValidationError('Běh nemá žádné změny, které by šlo vrátit.')
      const result: GraphWriteResult = { applied: [], skipped: [] }
      for (const row of targets) await this.revertOne(tx, snap.game, row.id, o, result)
      return result
    })
  }

  async restoreGraphChange(gameName: string, changeId: number, side: 'before' | 'after', origin: GraphOrigin): Promise<GraphWriteResult> {
    return this.mutate(gameName, async (tx, snap, paths) => {
      const o = this.checkOrigin(snap, origin)
      const p = await this.requireChange(tx, snap.game.id, changeId)
      const value = p[side]
      const result: GraphWriteResult = { applied: [], skipped: [] }
      if (p.op === 'entity.update' && p.field) {
        const e = p.entityId ? snap.byId.get(p.entityId) : undefined
        if (!e || !isGraphKind(e.kind)) throw new NotFoundError('Entita, které se změna týká, už neexistuje.')
        const key = p.field === 'parent' ? 'parentId' : p.field
        const input = parseInput(GraphEntityUpdateInputSchema, { [key]: value })
        await this.writeEntityFields(tx, snap, paths, e as Entity<GraphEntityKind>, input, o, result, { protect: true })
        return result
      }
      if (p.op === 'link.set' && p.entityId && p.otherEntityId) {
        const aId = p.entityId
        const bId = p.otherEntityId
        snap.requireGraph(aId)
        snap.requireGraph(bId)
        const existing = snap.relatedBetween(aId, bId)
        const info = LinkInfoSchema.safeParse(value)
        if (!info.success) {
          if (!existing) return result
          await tx.delete(links).where(eq(links.id, existing.id))
          await this.logChange(tx, snap, o, { op: 'link.remove', entityId: aId, otherEntityId: bId, linkId: existing.id, before: this.linkInfo(existing), after: null }, result)
          return result
        }
        const data: RelatedLinkData = { note: info.data.note, by: o.by, sceneId: this.sourceSceneId(snap, o) }
        if (existing && this.linkInfo(existing).note === data.note) return result
        const linkId = await this.writeRelated(tx, snap, aId, bId, data, existing)
        await this.logChange(tx, snap, o, { op: 'link.set', entityId: aId, otherEntityId: bId, linkId, before: existing ? this.linkInfo(existing) : null, after: { note: data.note, by: o.by } }, result)
        return result
      }
      throw new ValidationError('Tuto změnu nejde obnovit.')
    })
  }

  // ---------- import (hromadný zápis se zachováním časů) ----------

  /**
   * Vloží entitu s explicitními časy a vazbami – pro importér z vaultu. Vazby se zapisují až po vložení všech entit
   * (viz `importLinks`), aby nezáleželo na pořadí.
   */
  async importEntity<K extends EntityKind>(
    gameId: string,
    kind: K,
    data: { name: string; fields: FieldsOf<K>; notes?: string; aiState?: string; sortOrder?: number; image?: ImageColumns; createdAt: number; updatedAt: number },
  ): Promise<string> {
    return this.db.transaction(tx =>
      this.insertEntity(tx, gameId, kind, { ...data, createdAt: new Date(data.createdAt), updatedAt: new Date(data.updatedAt) }),
    )
  }

  async importLinks(gameId: string, fromId: string, kind: string, toIds: readonly string[], data?: readonly unknown[]): Promise<void> {
    await this.db.transaction(tx => this.setLinks(tx, gameId, fromId, kind, toIds, data))
  }

  /** Vytvoří hru s explicitními metadaty (import); vrací id */
  async importGame(data: {
    name: string
    notes: string
    rules: string
    background: ImageColumns
    createdAt: number
    updatedAt: number
  }): Promise<string> {
    if (await this.findGameRow(this.db, data.name)) throw new ConflictError(`Hra „${data.name}“ už existuje.`)
    const id = newId('game')
    await this.db.insert(games).values({
      id,
      tenantId: this.tenantId,
      name: data.name,
      notes: data.notes,
      rules: data.rules,
      backgroundAssetId: data.background.imageAssetId,
      backgroundUrl: data.background.imageUrl,
      createdAt: new Date(data.createdAt),
      updatedAt: new Date(data.updatedAt),
    })
    return id
  }

  /** Uloží asset pro hru podle id (import) a vrátí sloupce obrázku + veřejnou cestu */
  async importAsset(gameId: string, kind: string, filename: string, data: Buffer): Promise<{ columns: ImageColumns; path: string }> {
    const ext = imageExtension(filename)
    const hash = sha256(data)
    const key = assetKey(hash, ext)
    const mime = MIME_BY_EXT[ext] ?? 'application/octet-stream'
    await this.assetStore.put(key, data, { contentType: mime })
    const id = newId('asset')
    await this.db.insert(assets).values({ id, tenantId: this.tenantId, gameId, kind, mime, ext, size: data.byteLength, sha256: hash, storageKey: key, originalName: filename })
    return { columns: { imageAssetId: id, imageUrl: null }, path: `${ASSET_PATH_PREFIX}${id}${ext}` }
  }

  /** Interní řádek hry (export, import) */
  async getGameRow(name: string): Promise<GameRow | null> {
    return this.findGameRow(this.db, name)
  }
}

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
}
