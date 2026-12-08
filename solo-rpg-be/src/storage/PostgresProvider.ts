import { and, asc, desc, eq, inArray, ne, sql } from 'drizzle-orm'
import { z } from 'zod'
import type {
  Character,
  CharacterInput,
  Faction,
  FactionInput,
  FactionRelation,
  GameDetail,
  GameMeta,
  GameSession,
  GameSessionInput,
  GameSettings,
  GameSetup,
  LocationInput,
  LoreEntry,
  LoreInput,
  Narrator,
  NarratorInput,
  Note,
  NoteInput,
  ProseDoc,
  ProseImage,
  ProseSound,
  SoundKind,
  ImageUse,
  Quest,
  QuestInput,
  QuestObjective,
  SceneInput,
  SceneMeta,
  SessionDraft,
  GameAiConfig,
  StoryEntry,
  StoryLocation,
  StoryThread,
  ThreadInput,
} from '@solo-rpg/shared'
import { campaignPreferencesFrom, DEFAULT_PROSE_BACKGROUND, defaultGameAiConfig, GameAiConfigSchema, gameModulesStateFrom, pruneModuleUsage, upgradeGameAiConfig, validateGameAiConfig, fullName, isRemoteImage, isValidGameName, PROSE_FONT_LIGHT, ProseFontPresetSchema, proseImageRefs, proseSoundRefs, remapProseImages, SessionDraftSchema, SOUND_KINDS, SoundKindSchema, updateProseSounds } from '@solo-rpg/shared'
import { ConflictError, NotFoundError, ValidationError, type AssetInput, type GameEvent, type GameEventInput, type StorageProvider } from '../vault/StorageProvider.js'
import { audioExtension, audioMimeType, imageExtension, safeFileName } from '../vault/fsUtils.js'
import { assetKey, sha256, type AssetStore } from './AssetStore.js'
import type { Db } from './db.js'
import { ENTITY_KINDS, newId, type EntityKind } from './ids.js'
import { currentVersion, FactionRelationData, parseFields, type FieldsOf } from './kinds.js'
import { assets, DEFAULT_TENANT, entities, events, games, links, sceneDocuments, sceneEntries, type EntityRow, type GameRow, type LinkRow } from './schema.js'

/** Veřejná cesta lokálního obrázku (`ImageRef`) – FE ji skládá do URL `/vault/<hra>/assets/<id><ext>` */
export const ASSET_PATH_PREFIX = 'assets/'

/** Stejný klíč jako v1 (bez znaků nepovolených v názvu souboru, bez rozlišení velikosti) – kvůli chování importovaných dat */
export function nameKey(name: string): string {
  return safeFileName(name).toLocaleLowerCase('cs')
}

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]
type Executor = Db | Tx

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
    linkRows: LinkRow[],
    /** Počet záznamů per scéna (id scény → počet) */
    readonly entryCounts: ReadonlyMap<string, number> = new Map(),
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
    for (const link of linkRows.sort((a, b) => a.position - b.position)) {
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

  /** Jako `resolveOne`, ale neznámé jméno = 404 (vypravěč scény musí existovat) */
  requireOne(kind: EntityKind, name: string | null): string | null {
    if (!name) return null
    const match = this.byName(kind, name)
    if (!match) throw new NotFoundError(`${KIND_LABEL[kind]} „${name}“ neexistuje.`)
    return match.row.id
  }

  /**
   * Nadřazená entita stejného druhu (frakce/quest/lokace): musí existovat, nesmí být entita sama
   * a nesmí vzniknout cyklus. Vrací id rodiče nebo null.
   */
  resolveParent(kind: 'faction' | 'quest' | 'location', selfId: string | undefined, selfName: string, parentName: string | null | undefined): string | null {
    if (!parentName) return null
    const parent = this.byName(kind, parentName)
    if (!parent) return null
    if (parent.row.id === selfId || nameKey(parent.row.name) === nameKey(selfName)) throw new ValidationError(PARENT_SELF_MESSAGE[kind])
    const seen = new Set<string>()
    let cursor: Entity | null = parent
    while (cursor) {
      if (seen.has(cursor.row.id)) break
      seen.add(cursor.row.id)
      const next = this.one(cursor, 'parent')
      if (next && next.row.id === selfId) throw new ValidationError(PARENT_CYCLE_MESSAGE[kind](parent.row.name))
      cursor = next
    }
    return parent.row.id
  }
}

const KIND_LABEL: Record<EntityKind, string> = {
  character: 'Postava',
  narrator: 'Vypravěč',
  scene: 'Scéna',
  thread: 'Dějová nit',
  faction: 'Frakce',
  quest: 'Quest',
  location: 'Lokace',
  lore: 'Záznam lore',
  session: 'Sezení',
  note: 'Poznámkový list',
}

const CONFLICT_MESSAGE: Record<EntityKind, (name: string) => string> = {
  character: n => `Postava „${n}“ už existuje. Změň jméno nebo příjmení.`,
  narrator: n => `Vypravěč „${n}“ už existuje. Zvol jiné jméno.`,
  scene: n => `Scéna „${n}“ už existuje. Zvol jiný název.`,
  thread: n => `Dějová nit „${n}“ už existuje. Zvol jiný název.`,
  faction: n => `Frakce „${n}“ už existuje. Zvol jiný název.`,
  quest: n => `Quest „${n}“ už existuje. Zvol jiný název.`,
  location: n => `Lokace „${n}“ už existuje. Zvol jiný název.`,
  lore: n => `Záznam lore „${n}“ už existuje. Zvol jiný název.`,
  session: () => 'Sezení se stejným začátkem už existuje.',
  note: n => `Poznámkový list „${n}“ už existuje. Zvol jiný název.`,
}

const PARENT_SELF_MESSAGE = {
  faction: 'Frakce nemůže být nadřazená sama sobě.',
  quest: 'Quest nemůže být nadřazený sám sobě.',
  location: 'Lokace nemůže být nadřazená sama sobě.',
} as const

const PARENT_CYCLE_MESSAGE = {
  faction: (n: string) => `Frakce „${n}“ je podřízená této frakci – vznikl by cyklus.`,
  quest: (n: string) => `Quest „${n}“ je podřízený tomuto questu – vznikl by cyklus.`,
  location: (n: string) => `Lokace „${n}“ leží uvnitř této lokace – vznikl by cyklus.`,
} as const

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

function trimList(items: readonly string[] | undefined): string[] {
  return (items ?? []).map(i => i.trim()).filter(Boolean)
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
    // Scény v režimu próza nemají záznamy – jako „má co shrnout“ se počítá dokument s textem
    const proseDocs = await exec
      .select({ sceneId: sceneDocuments.sceneId })
      .from(sceneDocuments)
      .where(and(eq(sceneDocuments.gameId, game.id), sql`${sceneDocuments.doc}::text like '%"text"%'`))
    const entryCounts = new Map(counts.map(c => [c.sceneId, c.count]))
    for (const { sceneId } of proseDocs) if (!entryCounts.has(sceneId)) entryCounts.set(sceneId, 1)
    return new Snapshot(game, rows, linkRows, entryCounts)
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
      const entry = byRef.get(ref) ?? { uses: { portrait: 0, background: 0, prose: 0, notes: 0 }, places: [] }
      entry.uses[use]++
      if (!entry.places.includes(place)) entry.places.push(place)
      byRef.set(ref, entry)
    }
    return rows.map(r => {
      const path = `${ASSET_PATH_PREFIX}${r.id}${r.ext}`
      const found = byRef.get(path)
      const uses = found?.uses ?? { portrait: 0, background: 0, prose: 0, notes: 0 }
      return { path, name: r.originalName ?? `${r.id}${r.ext}`, size: r.size, createdAt: ms(r.createdAt), usage: uses.portrait + uses.background + uses.prose + uses.notes, uses, places: found?.places ?? [] }
    })
  }

  /**
   * Přepíše odkazy na obrázky v celé hře podle `map` (starý ImageRef → nový; null = odstranit): uzly v dokumentech
   * prózy a poznámek, pozadí prózy, obrázky scén, změny pozadí uvnitř scén i portréty postav. Vrací počet zasažených odkazů.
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
      if (!image || !map.has(image)) continue
      changed++
      await this.updateEntity(tx, scene.row.id, { fields: { ...scene.fields, proseBackground: { ...scene.fields.proseBackground, image: map.get(image) ?? null } } })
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
      notes: e.row.notes,
    }
  }

  private toNarrator(e: Entity<'narrator'>, paths: Map<string, string>): Narrator {
    return { id: e.row.id, name: e.row.name, description: e.fields.description, aiPrompt: e.fields.aiPrompt, image: imageRef(e.row, paths) }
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
      narrator: snap.oneName(e, 'narrator'),
      ai: e.fields.ai,
      aiCharacters: snap.manyNames(e, 'aiCharacters'),
      aiPrompt: e.fields.aiPrompt,
      rulesInAi: e.fields.rulesInAi,
      aiReview: e.fields.aiReview,
      darkBackground: e.fields.darkBackground,
      adult: e.fields.adult,
      mode: e.fields.mode,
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

  private toThread(snap: Snapshot, e: Entity<'thread'>): StoryThread {
    return {
      id: e.row.id,
      title: e.row.name,
      type: e.fields.type,
      status: e.fields.status,
      horizon: e.fields.horizon,
      certainty: e.fields.certainty,
      revealCondition: e.fields.revealCondition,
      clock: e.fields.clock,
      characters: snap.manyNames(e, 'characters'),
      scene: snap.oneName(e, 'scene'),
      factions: snap.manyNames(e, 'factions'),
      locations: snap.manyNames(e, 'locations'),
      description: e.fields.description,
      createdAt: ms(e.row.createdAt),
      updatedAt: ms(e.row.updatedAt),
    }
  }

  private toFaction(snap: Snapshot, e: Entity<'faction'>, paths: Map<string, string>): Faction {
    const relations: FactionRelation[] = (e.out.get('relation') ?? []).flatMap(link => {
      const target = snap.byId.get(link.toId)
      const data = FactionRelationData.safeParse(link.data)
      return target && data.success ? [{ faction: target.row.name, stance: data.data.stance, note: data.data.note }] : []
    })
    return {
      id: e.row.id,
      title: e.row.name,
      type: e.fields.type,
      status: e.fields.status,
      stance: e.fields.stance,
      leader: snap.oneName(e, 'leader'),
      parentFaction: snap.oneName(e, 'parent'),
      goals: e.fields.goals,
      characters: snap.manyNames(e, 'characters'),
      locations: snap.manyNames(e, 'locations'),
      relations,
      emblem: imageRef(e.row, paths),
      description: e.fields.description,
      secrets: e.fields.secrets,
      createdAt: ms(e.row.createdAt),
      updatedAt: ms(e.row.updatedAt),
    }
  }

  private toQuest(snap: Snapshot, e: Entity<'quest'>): Quest {
    return {
      id: e.row.id,
      title: e.row.name,
      type: e.fields.type,
      status: e.fields.status,
      objectives: e.fields.objectives,
      questGiver: snap.oneName(e, 'questGiver'),
      parentQuest: snap.oneName(e, 'parent'),
      rewards: e.fields.rewards,
      characters: snap.manyNames(e, 'characters'),
      threads: snap.manyNames(e, 'threads'),
      factions: snap.manyNames(e, 'factions'),
      locations: snap.manyNames(e, 'locations'),
      description: e.fields.description,
      outcome: e.fields.outcome,
      notes: e.row.notes,
      createdAt: ms(e.row.createdAt),
      updatedAt: ms(e.row.updatedAt),
    }
  }

  private toLocation(snap: Snapshot, e: Entity<'location'>, paths: Map<string, string>): StoryLocation {
    return {
      id: e.row.id,
      title: e.row.name,
      type: e.fields.type,
      status: e.fields.status,
      parentLocation: snap.oneName(e, 'parent'),
      image: imageRef(e.row, paths),
      description: e.fields.description,
      secrets: e.fields.secrets,
      createdAt: ms(e.row.createdAt),
      updatedAt: ms(e.row.updatedAt),
    }
  }

  private toLore(snap: Snapshot, e: Entity<'lore'>): LoreEntry {
    return {
      id: e.row.id,
      title: e.row.name,
      type: e.fields.type,
      truth: e.fields.truth,
      knowledge: e.fields.knowledge,
      characters: snap.manyNames(e, 'characters'),
      locations: snap.manyNames(e, 'locations'),
      factions: snap.manyNames(e, 'factions'),
      quests: snap.manyNames(e, 'quests'),
      threads: snap.manyNames(e, 'threads'),
      content: e.fields.content,
      secrets: e.fields.secrets,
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
      narrators: snap.list('narrator').map(n => this.toNarrator(n, paths)),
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
      threads: snap.list('thread').map(t => this.toThread(snap, t)),
      factions: snap.list('faction').map(f => this.toFaction(snap, f, paths)),
      quests: snap.list('quest').map(q => this.toQuest(snap, q)),
      locations: snap.list('location').map(l => this.toLocation(snap, l, paths)),
      lore: snap.list('lore').map(l => this.toLore(snap, l)),
      notes: snap.list('note').map(n => this.toNote(n)),
    }
  }

  // ---------- zápis entit a hran ----------

  private async insertEntity<K extends EntityKind>(
    tx: Tx,
    gameId: string,
    kind: K,
    data: { id?: string; name: string; fields: FieldsOf<K>; notes?: string; sortOrder?: number; image?: ImageColumns; createdAt?: Date; updatedAt?: Date },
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
      notes: data.notes ?? '',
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
    data: { name?: string; fields?: FieldsOf<K>; notes?: string; sortOrder?: number; image?: ImageColumns; updatedAt?: Date },
  ): Promise<void> {
    await tx
      .update(entities)
      .set({
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.fields !== undefined ? { fields: data.fields, schemaVersion: CURRENT_VERSION_BY_KIND } : {}),
        ...(data.notes !== undefined ? { notes: data.notes } : {}),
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
      return this.toDetail(new Snapshot(row, [], []), new Map())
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
      return this.toSetup(new Snapshot(row, [...snap.byId.values()].map(e => e.row), []), paths)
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
        fields: { firstName: input.firstName.trim(), lastName: input.lastName.trim(), nickname: input.nickname.trim(), link: input.link ?? null, sceneAddedAt: null },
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
      // Hrany ze scén/nití/frakcí/questů/lore zmizí kaskádou, repliky si ponechají snímek jména
      await tx.delete(entities).where(eq(entities.id, characterId))
    })
  }

  // ---------- vypravěči ----------

  async createNarrator(gameName: string, input: NarratorInput): Promise<Narrator> {
    return this.mutate(gameName, async (tx, snap, paths) => {
      const name = input.name.trim()
      snap.assertNameFree('narrator', name)
      const sortOrder = snap.list('narrator').reduce((max, n) => Math.max(max, n.row.sortOrder), -1) + 1
      const id = await this.insertEntity(tx, snap.game.id, 'narrator', {
        name,
        fields: { description: input.description ?? '', aiPrompt: input.aiPrompt ?? '' },
        sortOrder,
        image: this.imageColumns(input.image ?? null, paths),
      })
      return this.toNarrator((await this.loadSnapshot(tx, snap.game)).require('narrator', id), paths)
    })
  }

  async updateNarrator(gameName: string, narratorId: string, input: NarratorInput): Promise<Narrator> {
    return this.mutate(gameName, async (tx, snap, paths) => {
      const current = snap.require('narrator', narratorId)
      const name = input.name.trim()
      snap.assertNameFree('narrator', name, narratorId)
      await this.updateEntity(tx, narratorId, {
        name,
        fields: { ...current.fields, description: input.description ?? current.fields.description, aiPrompt: input.aiPrompt ?? current.fields.aiPrompt },
        image: this.imageColumns(input.image, paths, current.row),
      })
      return this.toNarrator((await this.loadSnapshot(tx, snap.game)).require('narrator', narratorId), paths)
    })
  }

  async deleteNarrator(gameName: string, narratorId: string): Promise<void> {
    await this.mutate(gameName, async (tx, snap) => {
      snap.require('narrator', narratorId)
      // Vazby `narrator` ze scén zmizí kaskádou (links.to_id ON DELETE CASCADE)
      await tx.delete(entities).where(eq(entities.id, narratorId))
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

  async createScene(name: string, input: SceneInput): Promise<SceneMeta> {
    return this.mutate(name, async (tx, snap, paths) => {
      const scenes = snap.list('scene')
      const title = input.title.trim()
      snap.assertNameFree('scene', title)
      const position = this.clampPosition(input.order, scenes.length + 1, scenes.length + 1)
      // Bez explicitního seznamu převzít postavy (a AI nastavení) ze scény, za kterou se nová vkládá; na začátku z dosavadní první
      const neighbor = position > 1 ? scenes[position - 2] : scenes[0]
      const characterIds = input.characters ? snap.resolveMany('character', input.characters) : neighbor ? snap.many(neighbor, 'characters').map(c => c.row.id) : []
      const ai = input.ai ?? neighbor?.fields.ai ?? false
      // Přepínač pravidel se dědí ze sousední scény; první scéna hry začíná bez pravidel
      const rulesInAi = input.rulesInAi ?? neighbor?.fields.rulesInAi ?? false
      // Ztmavení pozadí se také dědí; první scéna má původní jas
      const darkBackground = input.darkBackground ?? neighbor?.fields.darkBackground ?? false
      const aiReview = input.aiReview ?? neighbor?.fields.aiReview ?? 'panel'
      // Režim scény se nedědí (výchozí hraná scéna); vzhled prózy (pozadí, písmo) ano
      const mode = input.mode ?? 'play'
      const proseBackground = input.proseBackground ?? neighbor?.fields.proseBackground ?? DEFAULT_PROSE_BACKGROUND
      const proseFont = input.proseFont ?? neighbor?.fields.proseFont ?? PROSE_FONT_LIGHT
      // Vypravěč scény se dědí ze sousední; explicitní null = scéna bez vypravěče
      const narratorId = input.narrator !== undefined ? snap.requireOne('narrator', input.narrator) : neighbor ? (snap.one(neighbor, 'narrator')?.row.id ?? null) : null
      const aiCandidates = input.aiCharacters ? snap.resolveMany('character', input.aiCharacters) : neighbor ? snap.many(neighbor, 'aiCharacters').map(c => c.row.id) : []
      const aiCharacterIds = aiCandidates.filter(id => characterIds.includes(id))

      const id = await this.insertEntity(tx, snap.game.id, 'scene', {
        name: title,
        // Doplňující popis situace (aiPrompt) je specifický pro scénu – nedědí se
        fields: { description: input.description ?? '', ai, aiPrompt: input.aiPrompt ?? '', rulesInAi, aiReview, darkBackground, adult: input.adult ?? false, mode, proseBackground, proseFont, prosePrompts: input.prosePrompts ?? [], summary: input.summary ?? '', summaryStale: false },
        sortOrder: position,
        image: this.imageColumns(input.image ?? null, paths),
      })
      await this.setLinks(tx, snap.game.id, id, 'characters', characterIds)
      // Převzetí postav do nové scény se počítá jako jejich přidání
      await this.markAddedToScene(tx, snap, characterIds)
      await this.setLinks(tx, snap.game.id, id, 'aiCharacters', aiCharacterIds)
      await this.setLink(tx, snap.game.id, id, 'location', snap.resolveOne('location', input.location))
      await this.setLink(tx, snap.game.id, id, 'narrator', narratorId)
      // Připnuté poznámkové listy se dědí ze sousední scény
      const noteIds = input.notes ? snap.resolveMany('note', input.notes) : neighbor ? snap.many(neighbor, 'notes').map(n => n.row.id) : []
      await this.setLinks(tx, snap.game.id, id, 'notes', noteIds)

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
      const aiCandidates = input.aiCharacters ? snap.resolveMany('character', input.aiCharacters) : snap.many(current, 'aiCharacters').map(c => c.row.id)
      // AI může hrát jen postavy, které ve scéně jsou
      const aiCharacterIds = aiCandidates.filter(id => characterIds.includes(id))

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
          ai: input.ai ?? current.fields.ai,
          aiPrompt: input.aiPrompt ?? current.fields.aiPrompt,
          rulesInAi: input.rulesInAi ?? current.fields.rulesInAi,
          aiReview: input.aiReview ?? current.fields.aiReview,
          darkBackground: input.darkBackground ?? current.fields.darkBackground,
          adult: input.adult ?? current.fields.adult,
          mode: input.mode ?? current.fields.mode,
          proseBackground: input.proseBackground ?? current.fields.proseBackground,
          proseFont: input.proseFont ?? current.fields.proseFont,
          prosePrompts: input.prosePrompts ?? current.fields.prosePrompts,
        },
        image: this.imageColumns(input.image, paths, current.row),
      })
      await this.setLinks(tx, snap.game.id, sceneId, 'characters', characterIds)
      const previousIds = new Set(snap.many(current, 'characters').map(c => c.row.id))
      await this.markAddedToScene(tx, snap, characterIds.filter(id => !previousIds.has(id)))
      await this.setLinks(tx, snap.game.id, sceneId, 'aiCharacters', aiCharacterIds)
      if (input.location !== undefined) await this.setLink(tx, snap.game.id, sceneId, 'location', snap.resolveOne('location', input.location))
      if (input.narrator !== undefined) await this.setLink(tx, snap.game.id, sceneId, 'narrator', snap.requireOne('narrator', input.narrator))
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
      if (r.speakerKind === 'prompt' || r.speakerKind === 'background') {
        entry.narratorName = null
        entry.kind = r.speakerKind
      }
      if (r.markdown) entry.markdown = true
      if (r.ai) entry.ai = true
      if (r.promptId) entry.promptId = r.promptId
      return entry
    })
  }

  async saveSceneEntries(name: string, sceneId: string, entries: StoryEntry[]): Promise<void> {
    await this.mutate(name, async (tx, snap) => {
      const scene = snap.require('scene', sceneId)
      // Porovnat obsah před přepisem – no‑op uložení nemá zneplatnit shrnutí; změny pozadí se do obsahu nepočítají
      const before = await tx
        .select({ id: sceneEntries.id, text: sceneEntries.text })
        .from(sceneEntries)
        .where(and(eq(sceneEntries.sceneId, sceneId), ne(sceneEntries.speakerKind, 'background')))
        .orderBy(asc(sceneEntries.position))
      const content = entries.filter(e => e.kind !== 'background')
      const changed = before.length !== content.length || before.some((b, i) => b.id !== content[i].id || b.text !== content[i].text)
      await tx.delete(sceneEntries).where(eq(sceneEntries.sceneId, sceneId))
      const seen = new Set<string>()
      const values = entries.flatMap((entry, position) => {
        if (seen.has(entry.id)) return []
        seen.add(entry.id)
        // Prompt pro AI ani změna pozadí nemají mluvčího
        const special = entry.kind ?? null
        const isCharacter = !special && entry.characterName !== null
        const speakerName = special ? null : isCharacter ? entry.characterName : (entry.narratorName ?? null)
        // Dočasné postavy (`tmp-…`) a neznámí mluvčí nemají entitu – zůstane jen jméno
        const speaker = speakerName ? (isCharacter ? snap.byName('character', speakerName) : snap.byName('narrator', speakerName)) : undefined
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
            promptId: entry.promptId ?? null,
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

  // ---------- dějové nitě ----------

  async listThreads(name: string): Promise<StoryThread[]> {
    const snap = await this.snapshot(this.db, name)
    return snap.list('thread').map(t => this.toThread(snap, t))
  }

  private async writeThreadLinks(tx: Tx, snap: Snapshot, id: string, input: ThreadInput, isCreate: boolean): Promise<void> {
    const g = snap.game.id
    if (isCreate || input.characters) await this.setLinks(tx, g, id, 'characters', snap.resolveMany('character', input.characters))
    if (isCreate || input.scene !== undefined) await this.setLink(tx, g, id, 'scene', snap.resolveOne('scene', input.scene))
    if (isCreate || input.factions) await this.setLinks(tx, g, id, 'factions', snap.resolveMany('faction', input.factions))
    if (isCreate || input.locations) await this.setLinks(tx, g, id, 'locations', snap.resolveMany('location', input.locations))
  }

  async createThread(gameName: string, input: ThreadInput): Promise<StoryThread> {
    return this.mutate(gameName, async (tx, snap) => {
      const title = input.title.trim()
      snap.assertNameFree('thread', title)
      const id = await this.insertEntity(tx, snap.game.id, 'thread', {
        name: title,
        fields: {
          type: input.type,
          status: input.status ?? 'latent',
          horizon: input.horizon ?? 'short-term',
          certainty: input.certainty ?? 'confirmed',
          revealCondition: input.revealCondition ?? '',
          clock: input.clock ?? null,
          description: input.description ?? '',
        },
      })
      await this.writeThreadLinks(tx, snap, id, input, true)
      const final = await this.loadSnapshot(tx, snap.game)
      return this.toThread(final, final.require('thread', id))
    })
  }

  async updateThread(gameName: string, threadId: string, input: ThreadInput): Promise<StoryThread> {
    return this.mutate(gameName, async (tx, snap) => {
      const current = snap.require('thread', threadId)
      const title = input.title.trim()
      snap.assertNameFree('thread', title, threadId)
      await this.updateEntity(tx, threadId, {
        name: title,
        fields: {
          ...current.fields,
          type: input.type,
          status: input.status ?? current.fields.status,
          horizon: input.horizon ?? current.fields.horizon,
          certainty: input.certainty ?? current.fields.certainty,
          revealCondition: input.revealCondition ?? current.fields.revealCondition,
          clock: input.clock === undefined ? current.fields.clock : input.clock,
          description: input.description ?? current.fields.description,
        },
      })
      await this.writeThreadLinks(tx, snap, threadId, input, false)
      const final = await this.loadSnapshot(tx, snap.game)
      return this.toThread(final, final.require('thread', threadId))
    })
  }

  async deleteThread(gameName: string, threadId: string): Promise<void> {
    await this.mutate(gameName, async (tx, snap) => {
      snap.require('thread', threadId)
      await tx.delete(entities).where(eq(entities.id, threadId))
    })
  }

  // ---------- frakce ----------

  async listFactions(name: string): Promise<Faction[]> {
    const game = await this.requireGameRow(this.db, name)
    const [snap, paths] = await Promise.all([this.loadSnapshot(this.db, game), this.assetPaths(this.db, game.id)])
    return snap.list('faction').map(f => this.toFaction(snap, f, paths))
  }

  /** Vztahy: jen k existujícím jiným frakcím, max. jeden na cílovou frakci */
  private resolveRelations(snap: Snapshot, relations: FactionInput['relations'], selfId?: string): { ids: string[]; data: FactionRelationData[] } {
    const ids: string[] = []
    const data: FactionRelationData[] = []
    for (const rel of relations ?? []) {
      const [target] = snap.resolveMany('faction', [rel.faction], selfId)
      if (!target || ids.includes(target)) continue
      ids.push(target)
      data.push({ stance: rel.stance, note: rel.note?.trim() ?? '' })
    }
    return { ids, data }
  }

  private async writeFactionLinks(tx: Tx, snap: Snapshot, id: string, title: string, input: FactionInput, isCreate: boolean): Promise<void> {
    const g = snap.game.id
    if (isCreate || input.leader !== undefined) await this.setLink(tx, g, id, 'leader', snap.resolveOne('character', input.leader))
    if (isCreate || input.parentFaction !== undefined) {
      await this.setLink(tx, g, id, 'parent', snap.resolveParent('faction', isCreate ? undefined : id, title, input.parentFaction))
    }
    if (isCreate || input.characters) await this.setLinks(tx, g, id, 'characters', snap.resolveMany('character', input.characters))
    if (isCreate || input.locations) await this.setLinks(tx, g, id, 'locations', snap.resolveMany('location', input.locations))
    if (isCreate || input.relations) {
      const { ids, data } = this.resolveRelations(snap, input.relations, isCreate ? undefined : id)
      await this.setLinks(tx, g, id, 'relation', ids, data)
    }
  }

  async createFaction(gameName: string, input: FactionInput): Promise<Faction> {
    return this.mutate(gameName, async (tx, snap, paths) => {
      const title = input.title.trim()
      snap.assertNameFree('faction', title)
      // Validace rodiče před zápisem (self/cyklus → 400)
      snap.resolveParent('faction', undefined, title, input.parentFaction)
      const id = await this.insertEntity(tx, snap.game.id, 'faction', {
        name: title,
        fields: {
          type: input.type,
          status: input.status ?? 'active',
          stance: input.stance ?? 'unknown',
          goals: trimList(input.goals),
          description: input.description ?? '',
          secrets: input.secrets ?? '',
        },
        image: this.imageColumns(input.emblem ?? null, paths),
      })
      await this.writeFactionLinks(tx, snap, id, title, input, true)
      const final = await this.loadSnapshot(tx, snap.game)
      return this.toFaction(final, final.require('faction', id), paths)
    })
  }

  async updateFaction(gameName: string, factionId: string, input: FactionInput): Promise<Faction> {
    return this.mutate(gameName, async (tx, snap, paths) => {
      const current = snap.require('faction', factionId)
      const title = input.title.trim()
      snap.assertNameFree('faction', title, factionId)
      await this.updateEntity(tx, factionId, {
        name: title,
        fields: {
          ...current.fields,
          type: input.type,
          status: input.status ?? current.fields.status,
          stance: input.stance ?? current.fields.stance,
          goals: input.goals ? trimList(input.goals) : current.fields.goals,
          description: input.description ?? current.fields.description,
          secrets: input.secrets ?? current.fields.secrets,
        },
        image: this.imageColumns(input.emblem, paths, current.row),
      })
      await this.writeFactionLinks(tx, snap, factionId, title, input, false)
      const final = await this.loadSnapshot(tx, snap.game)
      return this.toFaction(final, final.require('faction', factionId), paths)
    })
  }

  async deleteFaction(gameName: string, factionId: string): Promise<void> {
    await this.mutate(gameName, async (tx, snap) => {
      snap.require('faction', factionId)
      await tx.delete(entities).where(eq(entities.id, factionId))
    })
  }

  // ---------- questy ----------

  async listQuests(name: string): Promise<Quest[]> {
    const snap = await this.snapshot(this.db, name)
    return snap.list('quest').map(q => this.toQuest(snap, q))
  }

  /** Cíle questu: zachovat id existujících, novým přidělit `objective-<ts>-<n>`; prázdné názvy vypustit */
  private normalizeObjectives(input: QuestInput['objectives'], previous: readonly QuestObjective[]): QuestObjective[] {
    const now = Date.now()
    const result: QuestObjective[] = []
    let counter = 0
    for (const item of input ?? []) {
      const title = item.title.trim()
      if (!title) continue
      const prev = item.id ? previous.find(o => o.id === item.id) : undefined
      let id = prev?.id ?? item.id ?? `objective-${now}-${++counter}`
      while (result.some(o => o.id === id)) id = `objective-${now}-${++counter}`
      result.push({ id, title, status: item.status ?? prev?.status ?? 'pending', optional: item.optional ?? prev?.optional ?? false })
    }
    return result
  }

  private async writeQuestLinks(tx: Tx, snap: Snapshot, id: string, title: string, input: QuestInput, isCreate: boolean): Promise<void> {
    const g = snap.game.id
    if (isCreate || input.questGiver !== undefined) await this.setLink(tx, g, id, 'questGiver', snap.resolveOne('character', input.questGiver))
    if (isCreate || input.parentQuest !== undefined) {
      await this.setLink(tx, g, id, 'parent', snap.resolveParent('quest', isCreate ? undefined : id, title, input.parentQuest))
    }
    if (isCreate || input.characters) await this.setLinks(tx, g, id, 'characters', snap.resolveMany('character', input.characters))
    if (isCreate || input.threads) await this.setLinks(tx, g, id, 'threads', snap.resolveMany('thread', input.threads))
    if (isCreate || input.factions) await this.setLinks(tx, g, id, 'factions', snap.resolveMany('faction', input.factions))
    if (isCreate || input.locations) await this.setLinks(tx, g, id, 'locations', snap.resolveMany('location', input.locations))
  }

  async createQuest(gameName: string, input: QuestInput): Promise<Quest> {
    return this.mutate(gameName, async (tx, snap) => {
      const title = input.title.trim()
      snap.assertNameFree('quest', title)
      snap.resolveParent('quest', undefined, title, input.parentQuest)
      const id = await this.insertEntity(tx, snap.game.id, 'quest', {
        name: title,
        fields: {
          type: input.type ?? 'side',
          status: input.status ?? 'available',
          objectives: this.normalizeObjectives(input.objectives, []),
          rewards: trimList(input.rewards),
          description: input.description ?? '',
          outcome: input.outcome ?? '',
        },
        notes: input.notes ?? '',
      })
      await this.writeQuestLinks(tx, snap, id, title, input, true)
      const final = await this.loadSnapshot(tx, snap.game)
      return this.toQuest(final, final.require('quest', id))
    })
  }

  async updateQuest(gameName: string, questId: string, input: QuestInput): Promise<Quest> {
    return this.mutate(gameName, async (tx, snap) => {
      const current = snap.require('quest', questId)
      const title = input.title.trim()
      snap.assertNameFree('quest', title, questId)
      await this.updateEntity(tx, questId, {
        name: title,
        fields: {
          ...current.fields,
          type: input.type ?? current.fields.type,
          status: input.status ?? current.fields.status,
          objectives: input.objectives ? this.normalizeObjectives(input.objectives, current.fields.objectives) : current.fields.objectives,
          rewards: input.rewards ? trimList(input.rewards) : current.fields.rewards,
          description: input.description ?? current.fields.description,
          outcome: input.outcome ?? current.fields.outcome,
        },
        notes: input.notes ?? current.row.notes,
      })
      await this.writeQuestLinks(tx, snap, questId, title, input, false)
      const final = await this.loadSnapshot(tx, snap.game)
      return this.toQuest(final, final.require('quest', questId))
    })
  }

  async deleteQuest(gameName: string, questId: string): Promise<void> {
    await this.mutate(gameName, async (tx, snap) => {
      snap.require('quest', questId)
      await tx.delete(entities).where(eq(entities.id, questId))
    })
  }

  // ---------- lokace ----------

  async listLocations(name: string): Promise<StoryLocation[]> {
    const game = await this.requireGameRow(this.db, name)
    const [snap, paths] = await Promise.all([this.loadSnapshot(this.db, game), this.assetPaths(this.db, game.id)])
    return snap.list('location').map(l => this.toLocation(snap, l, paths))
  }

  async createLocation(gameName: string, input: LocationInput): Promise<StoryLocation> {
    return this.mutate(gameName, async (tx, snap, paths) => {
      const title = input.title.trim()
      snap.assertNameFree('location', title)
      const parentId = snap.resolveParent('location', undefined, title, input.parentLocation)
      const id = await this.insertEntity(tx, snap.game.id, 'location', {
        name: title,
        fields: { type: input.type, status: input.status ?? 'known', description: input.description ?? '', secrets: input.secrets ?? '' },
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
        fields: {
          ...current.fields,
          type: input.type,
          status: input.status ?? current.fields.status,
          description: input.description ?? current.fields.description,
          secrets: input.secrets ?? current.fields.secrets,
        },
        image: this.imageColumns(input.image, paths, current.row),
      })
      if (input.parentLocation !== undefined) {
        await this.setLink(tx, snap.game.id, locationId, 'parent', snap.resolveParent('location', locationId, title, input.parentLocation))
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

  // ---------- lore ----------

  async listLore(name: string): Promise<LoreEntry[]> {
    const snap = await this.snapshot(this.db, name)
    return snap.list('lore').map(l => this.toLore(snap, l))
  }

  private async writeLoreLinks(tx: Tx, snap: Snapshot, id: string, input: LoreInput, isCreate: boolean): Promise<void> {
    const g = snap.game.id
    if (isCreate || input.characters) await this.setLinks(tx, g, id, 'characters', snap.resolveMany('character', input.characters))
    if (isCreate || input.locations) await this.setLinks(tx, g, id, 'locations', snap.resolveMany('location', input.locations))
    if (isCreate || input.factions) await this.setLinks(tx, g, id, 'factions', snap.resolveMany('faction', input.factions))
    if (isCreate || input.quests) await this.setLinks(tx, g, id, 'quests', snap.resolveMany('quest', input.quests))
    if (isCreate || input.threads) await this.setLinks(tx, g, id, 'threads', snap.resolveMany('thread', input.threads))
  }

  async createLore(gameName: string, input: LoreInput): Promise<LoreEntry> {
    return this.mutate(gameName, async (tx, snap) => {
      const title = input.title.trim()
      snap.assertNameFree('lore', title)
      const id = await this.insertEntity(tx, snap.game.id, 'lore', {
        name: title,
        fields: {
          type: input.type,
          truth: input.truth ?? 'unknown',
          knowledge: input.knowledge ?? 'known',
          content: input.content ?? '',
          secrets: input.secrets ?? '',
        },
      })
      await this.writeLoreLinks(tx, snap, id, input, true)
      const final = await this.loadSnapshot(tx, snap.game)
      return this.toLore(final, final.require('lore', id))
    })
  }

  async updateLore(gameName: string, loreId: string, input: LoreInput): Promise<LoreEntry> {
    return this.mutate(gameName, async (tx, snap) => {
      const current = snap.require('lore', loreId)
      const title = input.title.trim()
      snap.assertNameFree('lore', title, loreId)
      await this.updateEntity(tx, loreId, {
        name: title,
        fields: {
          ...current.fields,
          type: input.type,
          truth: input.truth ?? current.fields.truth,
          knowledge: input.knowledge ?? current.fields.knowledge,
          content: input.content ?? current.fields.content,
          secrets: input.secrets ?? current.fields.secrets,
        },
      })
      await this.writeLoreLinks(tx, snap, loreId, input, false)
      const final = await this.loadSnapshot(tx, snap.game)
      return this.toLore(final, final.require('lore', loreId))
    })
  }

  async deleteLore(gameName: string, loreId: string): Promise<void> {
    await this.mutate(gameName, async (tx, snap) => {
      snap.require('lore', loreId)
      await tx.delete(entities).where(eq(entities.id, loreId))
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

  // ---------- import (hromadný zápis se zachováním časů) ----------

  /**
   * Vloží entitu s explicitními časy a vazbami – pro importér z vaultu. Vazby se zapisují až po vložení všech entit
   * (viz `importLinks`), aby nezáleželo na pořadí.
   */
  async importEntity<K extends EntityKind>(
    gameId: string,
    kind: K,
    data: { name: string; fields: FieldsOf<K>; notes?: string; sortOrder?: number; image?: ImageColumns; createdAt: number; updatedAt: number },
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
