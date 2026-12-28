import type { ModuleDataSpec, ModuleManifest } from '@solo-rpg/module-sdk'
import type { ModuleDataStore } from '@solo-rpg/module-sdk/server'
import type { FastifyBaseLogger as Logger } from 'fastify'
import type { ModuleDataRow, ModuleRepository } from '../storage/ModuleRepository.js'
import { NotFoundError, ValidationError } from '../vault/StorageProvider.js'

interface ResolvedKey {
  name: string
  spec: ModuleDataSpec
}

/**
 * Vlastní data modulu (docs/ARCHITECTURE_MODULES.md §5.3) nad `ModuleRepository`: klíč musí být deklarovaný
 * v manifestu, scope a druh entity se hlídají, čtení projde migracemi a Zod schématem.
 */
export class ModuleData implements ModuleDataStore {
  constructor(
    private readonly manifest: ModuleManifest,
    private readonly repo: ModuleRepository,
    private readonly log: Logger,
  ) {}

  /** `name` nebo `name/idPoložky` (kolekce) → specifikace z manifestu */
  resolve(key: string): ResolvedKey {
    const slash = key.indexOf('/')
    const name = slash < 0 ? key : key.slice(0, slash)
    const itemId = slash < 0 ? null : key.slice(slash + 1)
    const spec = this.manifest.data?.[name]
    if (!spec) throw new NotFoundError(`Modul „${this.manifest.name}“ nemá data „${name}“.`)
    if (spec.collection && itemId === null) throw new ValidationError(`Data „${name}“ jsou kolekce – klíč musí mít tvar „${name}/<id položky>“.`)
    if (!spec.collection && itemId !== null) throw new ValidationError(`Data „${name}“ nejsou kolekce – klíč nesmí obsahovat „/“.`)
    if (itemId !== null && (!itemId || itemId.includes('/'))) throw new ValidationError(`Neplatné id položky „${itemId}“.`)
    return { name, spec }
  }

  private collectionSpec(collection: string): ModuleDataSpec {
    const spec = this.manifest.data?.[collection]
    if (!spec) throw new NotFoundError(`Modul „${this.manifest.name}“ nemá data „${collection}“.`)
    if (!spec.collection) throw new ValidationError(`Data „${collection}“ nejsou kolekce.`)
    return spec
  }

  private checkScope(name: string, spec: ModuleDataSpec, entityId: string | undefined): string | null {
    if (spec.scope === 'entity' && !entityId) throw new ValidationError(`Data „${name}“ patří k entitě – chybí id entity.`)
    if (spec.scope === 'campaign' && entityId) throw new ValidationError(`Data „${name}“ patří ke kampani, ne k entitě.`)
    if (spec.scope === 'app' && entityId) throw new ValidationError(`Data „${name}“ jsou společná pro celou aplikaci, nepatří k entitě.`)
    return entityId ?? null
  }

  /** Migrace na aktuální verzi + validace; null = data neprošla (zaloguje se) */
  private read<T>(spec: ModuleDataSpec, row: ModuleDataRow): T | null {
    let value: unknown = row.data
    try {
      for (let v = row.schemaVersion; v < spec.version; v++) {
        const migrate = spec.migrations?.[v]
        if (!migrate) throw new Error(`chybí migrace z verze ${v}`)
        value = migrate(value)
      }
    } catch (error) {
      this.log.warn(`[moduly] ${this.manifest.id}: data „${row.key}“ nejde převést na verzi ${spec.version}: ${error instanceof Error ? error.message : String(error)}`)
      return null
    }
    const parsed = spec.schema.safeParse(value)
    if (!parsed.success) {
      this.log.warn(`[moduly] ${this.manifest.id}: data „${row.key}“ neodpovídají schématu – berou se jako neexistující.`)
      return null
    }
    return parsed.data as T
  }

  async get<T>(game: string, key: string, entityId?: string): Promise<T | null> {
    const { name, spec } = this.resolve(key)
    const entity = this.checkScope(name, spec, entityId)
    const row = spec.scope === 'app'
      ? await this.repo.getAppData(this.manifest.id, key)
      : await this.repo.getData(await this.repo.gameId(game), this.manifest.id, key, entity)
    return row ? this.read<T>(spec, row) : null
  }

  /** Zvaliduje hodnotu podle schématu a uloží ji; vrací uloženou (zvalidovanou) hodnotu */
  async put<T>(game: string, key: string, value: T, entityId?: string): Promise<T> {
    const { name, spec } = this.resolve(key)
    const entity = this.checkScope(name, spec, entityId)
    const parsed = spec.schema.safeParse(value)
    if (!parsed.success) {
      const issues = parsed.error.issues.map(i => `${i.path.join('.') || '(kořen)'}: ${i.message}`).join('; ')
      throw new ValidationError(`Data „${name}“ modulu „${this.manifest.name}“ neodpovídají schématu: ${issues}`)
    }
    if (spec.scope === 'app') {
      await this.repo.setAppData(this.manifest.id, key, parsed.data, spec.version)
      return parsed.data as T
    }
    const gameId = await this.repo.gameId(game)
    if (entity) {
      const kind = await this.repo.entityKind(gameId, entity)
      if (!kind) throw new NotFoundError(`Entita „${entity}“ v kampani neexistuje.`)
      if (spec.entityKinds && !spec.entityKinds.includes(kind)) throw new ValidationError(`Data „${name}“ nepatří k entitě druhu „${kind}“.`)
    }
    await this.repo.setData(gameId, this.manifest.id, key, entity, parsed.data, spec.version)
    return parsed.data as T
  }

  async set<T>(game: string, key: string, value: T, entityId?: string): Promise<void> {
    await this.put(game, key, value, entityId)
  }

  async delete(game: string, key: string, entityId?: string): Promise<void> {
    const { name, spec } = this.resolve(key)
    const entity = this.checkScope(name, spec, entityId)
    if (spec.scope === 'app') await this.repo.deleteAppData(this.manifest.id, key)
    else await this.repo.deleteData(await this.repo.gameId(game), this.manifest.id, key, entity)
  }

  async list<T>(game: string, collection: string, entityId?: string): Promise<{ id: string; data: T }[]> {
    const spec = this.collectionSpec(collection)
    const entity = this.checkScope(collection, spec, entityId)
    const prefix = `${collection}/`
    const rows = spec.scope === 'app'
      ? await this.repo.listAppData(this.manifest.id, prefix)
      : await this.repo.listData(await this.repo.gameId(game), this.manifest.id, prefix, entity)
    const result: { id: string; data: T }[] = []
    for (const row of rows) {
      const data = this.read<T>(spec, row)
      if (data !== null) result.push({ id: row.key.slice(prefix.length), data })
    }
    return result
  }

  async byEntity<T>(game: string, key: string): Promise<Record<string, T>> {
    const { name, spec } = this.resolve(key)
    if (spec.scope !== 'entity') throw new ValidationError(`Data „${name}“ nepatří k entitám.`)
    const rows = await this.repo.byEntity(await this.repo.gameId(game), this.manifest.id, key)
    const result: Record<string, T> = {}
    for (const row of rows) {
      const data = this.read<T>(spec, row)
      if (data !== null && row.entityId) result[row.entityId] = data
    }
    return result
  }
}
