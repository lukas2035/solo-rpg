import { and, eq, sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { Db } from './db.js'
import { DEFAULT_TENANT, appSettings } from './schema.js'

/** Nastavení celé aplikace (tabulka `app_settings`) – jeden JSON per klíč, čte i zapisuje se přes Zod schéma */
export class AppSettingsStore {
  constructor(private readonly db: Db, private readonly tenantId: string = DEFAULT_TENANT) {}

  /** Uložená hodnota; chybí-li nebo neodpovídá schématu, vrátí `fallback` */
  async get<T>(key: string, schema: z.ZodType<T>, fallback: T): Promise<T> {
    const [row] = await this.db
      .select({ data: appSettings.data })
      .from(appSettings)
      .where(and(eq(appSettings.tenantId, this.tenantId), eq(appSettings.key, key)))
    if (!row) return fallback
    const parsed = schema.safeParse(row.data)
    return parsed.success ? parsed.data : fallback
  }

  async set<T>(key: string, schema: z.ZodType<T>, value: T): Promise<T> {
    const data = schema.parse(value)
    await this.db
      .insert(appSettings)
      .values({ tenantId: this.tenantId, key, data })
      .onConflictDoUpdate({ target: [appSettings.tenantId, appSettings.key], set: { data, updatedAt: sql`now()` } })
    return data
  }
}
