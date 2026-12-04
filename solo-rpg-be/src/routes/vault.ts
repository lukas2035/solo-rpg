import type { FastifyInstance } from 'fastify'
import { PickFolderRequestSchema, PickSaveFileRequestSchema, SetVaultRequestSchema, type PickResponse, type VaultInfo } from '@solo-rpg/shared'
import type { VaultManager } from '../vault/VaultManager.js'
import type { PostgresProvider } from '../storage/PostgresProvider.js'
import type { AssetStore } from '../storage/AssetStore.js'
import * as dialogs from '../system/dialogs.js'

/** Hlavička, ve které FE posílá cestu ke složce s hrami uloženou v prohlížeči */
export const VAULT_HEADER = 'x-vault-path'
/** Query parametr se stejným významem – pro EventSource a <img>, kde hlavičky nastavit nejde */
export const VAULT_QUERY = 'vault'

export interface VaultRouteDeps {
  storage: PostgresProvider
  assetStore: AssetStore
}

export async function registerVaultRoutes(app: FastifyInstance, vault: VaultManager, deps: VaultRouteDeps): Promise<void> {
  // Každý požadavek může nést cestu k vaultu; pokud se liší od aktuální, BE přepne (složka musí existovat)
  app.addHook('onRequest', async (request) => {
    const header = request.headers[VAULT_HEADER]
    const query = (request.query as Record<string, unknown> | undefined)?.[VAULT_QUERY]
    const requested = typeof header === 'string' ? header : typeof query === 'string' ? query : null
    if (!requested) return
    const decoded = typeof header === 'string' ? decodeURIComponent(requested) : requested
    if (decoded.trim() === vault.path) return
    await vault.use(decoded)
  })

  const info = (): VaultInfo => ({ path: vault.path, defaultPath: vault.defaultPath, nativeDialogs: dialogs.isAvailable() })

  app.get('/api/vault', async () => info())

  app.put('/api/vault', async (request) => {
    const { path, create } = SetVaultRequestSchema.parse(request.body)
    await vault.use(path, create ?? false)
    return info()
  })

  // ---------- nativní dialogy (jen Windows; jinde 501 a FE nabídne ruční zadání) ----------

  app.post('/api/system/pick-folder', async (request, reply) => {
    if (!dialogs.isAvailable()) return reply.code(501).send({ error: 'Nativní výběr složky není na této platformě dostupný – zadej cestu ručně.' })
    const { title, initialPath } = PickFolderRequestSchema.parse(request.body ?? {})
    const path = await dialogs.pickFolder({ title, initialPath })
    return { path } satisfies PickResponse
  })

  app.post('/api/system/pick-save-file', async (request, reply) => {
    if (!dialogs.isAvailable()) return reply.code(501).send({ error: 'Nativní dialog „Uložit jako“ není na této platformě dostupný – zadej cestu ručně.' })
    const { title, fileName, initialDir, extension } = PickSaveFileRequestSchema.parse(request.body)
    const path = await dialogs.pickSaveFile({ title, fileName, initialDir, extension })
    return { path } satisfies PickResponse
  })

  // ---------- obrázky a zvuky her: /vault/<Hra>/assets/<id>.<ext> (cesta vrácená ze `saveAsset`) ----------

  app.get('/vault/:game/assets/:file', async (request, reply) => {
    const { game, file } = request.params as { game: string; file: string }
    const asset = await deps.storage.getAsset(game, file)
    if (!asset) return reply.code(404).send({ error: 'Soubor neexistuje.' })
    // Obsah je určený hashem – klient může cachovat dlouho
    reply
      .header('content-type', asset.mime)
      .header('accept-ranges', 'bytes')
      .header('cache-control', 'public, max-age=31536000, immutable')
    // Posun v nahrávce: prohlížeč si řekne o úsek souboru (`Range: bytes=start-end`) a čeká 206
    const range = parseByteRange(request.headers.range, asset.size)
    if (range === 'invalid') return reply.code(416).header('content-range', `bytes */${asset.size}`).send()
    if (range) {
      const stream = await deps.assetStore.get(asset.storageKey, range)
      return reply
        .code(206)
        .header('content-range', `bytes ${range.start}-${range.end}/${asset.size}`)
        .header('content-length', String(range.end - range.start + 1))
        .send(stream)
    }
    const stream = await deps.assetStore.get(asset.storageKey)
    return reply.header('content-length', String(asset.size)).send(stream)
  })
}

/**
 * Hlavička `Range` pro jeden úsek (`bytes=start-end`, `bytes=start-`, `bytes=-suffix`); více úseků se nepodporuje
 * (vrátí se celý soubor). undefined = celý soubor, 'invalid' = úsek mimo soubor (416).
 */
export function parseByteRange(header: string | undefined, size: number): { start: number; end: number } | 'invalid' | undefined {
  const m = header?.trim().match(/^bytes=(\d*)-(\d*)$/)
  if (!m || (!m[1] && !m[2])) return undefined
  let start: number
  let end: number
  if (!m[1]) {
    // Posledních N bajtů
    start = Math.max(0, size - Number(m[2]))
    end = size - 1
  } else {
    start = Number(m[1])
    end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1
  }
  if (start >= size || start > end) return 'invalid'
  return { start, end }
}
