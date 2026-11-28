import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { inArray } from 'drizzle-orm'
import { parseUsage } from '../src/ai/usage.js'
import type { AiRequestRecord } from '../src/ai/usage.js'
import { loadConfig } from '../src/config.js'
import { AiRequestLog } from '../src/storage/AiRequestLog.js'
import { openDatabase, type Database } from '../src/storage/db.js'
import { aiRequests } from '../src/storage/schema.js'

describe('parseUsage', () => {
  it('čte tokeny, uvažování a cenu ve formátu Venice AI (cost.usd) i OpenRouteru (usage.cost)', () => {
    expect(parseUsage({ usage: { prompt_tokens: 42, completion_tokens: 70, completion_tokens_details: { reasoning_tokens: 65 } }, cost: { usd: 0.0001, diem: 0 } }))
      .toEqual({ promptTokens: 42, completionTokens: 70, reasoningTokens: 65, costUsd: 0.0001 })
    expect(parseUsage({ usage: { prompt_tokens: 10, completion_tokens: 5, cost: 0.002 } }))
      .toEqual({ promptTokens: 10, completionTokens: 5, reasoningTokens: null, costUsd: 0.002 })
  })

  it('Mistral AI cenu neposílá; chybějící nebo nesmyslná data = null', () => {
    expect(parseUsage({ usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } }))
      .toEqual({ promptTokens: 10, completionTokens: 5, reasoningTokens: null, costUsd: null })
    expect(parseUsage(null)).toEqual({ promptTokens: null, completionTokens: null, reasoningTokens: null, costUsd: null })
    expect(parseUsage({ usage: { prompt_tokens: '10', completion_tokens: -1 } })).toMatchObject({ promptTokens: null, completionTokens: null })
  })
})

const DATABASE_URL = loadConfig().databaseUrl
/** Model, podle kterého se testovací řádky v souhrnu poznají */
const MODEL = `test-model-${Date.now()}`

describe('AiRequestLog', () => {
  let database: Database
  let log: AiRequestLog
  const ids: number[] = []

  const record = (overrides: Partial<AiRequestRecord>): AiRequestRecord => ({
    provider: 'venice',
    model: MODEL,
    meta: { purpose: 'narrator', game: 'Hra', scene: 'Scéna' },
    status: 'ok',
    error: null,
    durationMs: 1234.6,
    usage: { promptTokens: 100, completionTokens: 50, reasoningTokens: 20, costUsd: 0.001 },
    maxTokens: 10000,
    promptChars: 400,
    responseChars: 200,
    responseText: null,
    ...overrides,
  })

  beforeAll(async () => {
    database = await openDatabase(DATABASE_URL)
    log = new AiRequestLog(database.db)
  })
  afterAll(async () => {
    if (ids.length) await database.db.delete(aiRequests).where(inArray(aiRequests.id, ids))
    await database.close()
  })

  it('zapíše úspěšný i neúspěšný požadavek, vrací je od nejnovějšího a sčítá spotřebu po modelech', async () => {
    ids.push(await log.record(record({})))
    ids.push(await log.record(record({ status: 'error', error: 'HTTP 500', meta: undefined, usage: { promptTokens: null, completionTokens: null, reasoningTokens: null, costUsd: null }, responseChars: 0 })))

    const page = await log.list({ limit: 2 })
    expect(page.items.map(r => r.id)).toEqual([ids[1], ids[0]])
    expect(page.items[0]).toMatchObject({ status: 'error', error: 'HTTP 500', purpose: 'other', game: null, scene: null, promptTokens: null, costUsd: null })
    expect(page.items[1]).toMatchObject({
      provider: 'venice', model: MODEL, purpose: 'narrator', game: 'Hra', scene: 'Scéna', status: 'ok', durationMs: 1235,
      promptTokens: 100, completionTokens: 50, reasoningTokens: 20, costUsd: 0.001, maxTokens: 10000, promptChars: 400, responseChars: 200,
    })
    expect(Math.abs(page.items[1].createdAt - Date.now())).toBeLessThan(60_000)

    expect(page.byModel.find(m => m.model === MODEL)).toEqual({ provider: 'venice', model: MODEL, requests: 2, errors: 1, promptTokens: 100, completionTokens: 50, costUsd: 0.001, pricedRequests: 1 })
    expect(page.today.requests).toBeGreaterThanOrEqual(2)
    expect(page.total.requests).toBeGreaterThanOrEqual(page.today.requests)

    // Stránkování: starší než novější z dvojice
    const older = await log.list({ limit: 1, before: ids[1] })
    expect(older.items.map(r => r.id)).toEqual([ids[0]])

    // Odpověď, kterou nešlo použít (odmítnutí…): stav `rejected` a celý text odpovědi
    ids.push(await log.record(record({ status: 'rejected', error: 'Odpověď vypadá jako odmítnutí.', meta: { purpose: 'correction' }, responseText: 'I’m sorry, but I can’t help with that.' })))
    const rejected = (await log.list({ limit: 1 })).items[0]
    expect(rejected).toMatchObject({ status: 'rejected', purpose: 'correction', error: 'Odpověď vypadá jako odmítnutí.', responseText: 'I’m sorry, but I can’t help with that.' })
    expect(page.items[1].responseText).toBeNull()
  })
})
