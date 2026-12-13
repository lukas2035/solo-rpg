import path from 'node:path'
import Fastify from 'fastify'
import cors from '@fastify/cors'
import multipart from '@fastify/multipart'
import type { UiConfig } from '@solo-rpg/shared'
import { loadConfig } from './config.js'
import { VaultManager } from './vault/VaultManager.js'
import { registerGameRoutes } from './routes/games.js'
import { registerVaultRoutes } from './routes/vault.js'
import { registerAiRoutes } from './routes/ai.js'
import { registerSettingsRoutes } from './routes/settings.js'
import { setAiRequestRecorder } from './ai/usage.js'
import { AiRequestLog } from './storage/AiRequestLog.js'
import { AppSettingsStore } from './storage/AppSettingsStore.js'
import { openDatabase } from './storage/db.js'
import { FsAssetStore } from './storage/AssetStore.js'
import { PostgresProvider } from './storage/PostgresProvider.js'
import { ObsidianExporter } from './storage/ObsidianExporter.js'
import { ModuleRepository } from './storage/ModuleRepository.js'
import { GenerationRepository } from './storage/GenerationRepository.js'
import { ModuleHost } from './moduleHost/host.js'
import { SERVER_MODULES } from '@solo-rpg/modules/server'

const config = loadConfig()

// Úložiště: Postgres (migrace se aplikují při startu) + obrázky na disku v DATA_DIR/assets
const database = await openDatabase(config.databaseUrl)
const assetStore = new FsAssetStore(path.join(config.dataDir, 'assets'))
const storage = new PostgresProvider(database.db, assetStore)
const exporter = new ObsidianExporter(storage, assetStore)
const aiRequestLog = new AiRequestLog(database.db)

// Výchozí složka pro export/zálohy do Obsidianu; FE ji může přepnout na složku uloženou v prohlížeči
const vault = await VaultManager.create(config.vaultPath, storage)

const app = Fastify({
  logger: { level: 'info', transport: { target: 'pino-pretty', options: { translateTime: 'HH:MM:ss', ignore: 'pid,hostname' } } },
  bodyLimit: 10 * 1024 * 1024,
})

await app.register(cors, { origin: true })
await app.register(multipart)

app.get('/api/health', async () => ({ ok: true, vaultPath: vault.path }))
// Nastavení vzhledu FE z .env
app.get('/api/ui-config', async (): Promise<UiConfig> => config.ui)

// Moduly (docs/ARCHITECTURE_MODULES.md): registr z `modules/server.ts`, stav a data v Postgresu
const findGameRow = (name: string) => storage.getGameRow(name)
const modules = new ModuleHost(SERVER_MODULES, {
  storage,
  repo: new ModuleRepository(database.db, findGameRow),
  generation: new GenerationRepository(database.db, findGameRow),
  config,
  log: app.log,
})
await modules.setup()

await registerGameRoutes(app, vault, config, exporter, modules)
await registerVaultRoutes(app, vault, { storage, assetStore })
await registerAiRoutes(app, config, aiRequestLog)
await registerSettingsRoutes(app, new AppSettingsStore(database.db))

// Každý požadavek na AI (i neúspěšný) do historie a jedním řádkem do logu
setAiRequestRecorder(record => {
  const { usage } = record
  const tokens = usage.promptTokens === null ? 'tokeny neznámé' : `${usage.promptTokens}→${usage.completionTokens ?? '?'} tokenů${usage.reasoningTokens ? ` (uvažování ${usage.reasoningTokens})` : ''}`
  const cost = usage.costUsd === null ? '' : ` $${usage.costUsd.toFixed(5)}`
  app.log.info(`[AI] ${record.provider}/${record.model} ${record.meta?.purpose ?? 'other'} ${record.status} ${tokens}${cost} ${(record.durationMs / 1000).toFixed(1)}s`)
  aiRequestLog.record(record).catch((error: unknown) => app.log.warn(`[AI] zápis do historie požadavků selhal: ${error instanceof Error ? error.message : String(error)}`))
})
app.addHook('onClose', async () => {
  vault.close()
  await database.close()
})

try {
  await app.listen({ port: config.port, host: '127.0.0.1' })
  app.log.info(`Databáze: ${config.databaseUrl.replace(/\/\/.*@/, '//***@')}, assety: ${path.resolve(config.dataDir, 'assets')}, export: ${vault.path}`)
} catch (error) {
  app.log.error(error)
  process.exit(1)
}
