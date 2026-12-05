import { defineConfig } from 'vitest/config'
import { DEFAULT_DATABASE_URL } from './src/databaseUrl.js'

// Testy běží nad samostatnou DB `<vývojová DB>_test` (přepis: TEST_DATABASE_URL), nikdy nad daty hráče.
// Nastavuje se do process.env, aby ji viděl globalSetup i workery (testy čtou DATABASE_URL).
function testDatabaseUrl(): string {
  const explicit = process.env.TEST_DATABASE_URL?.trim()
  if (explicit) return explicit
  const url = new URL(process.env.DATABASE_URL?.trim() || DEFAULT_DATABASE_URL)
  if (!url.pathname.endsWith('_test')) url.pathname += '_test'
  return url.toString()
}
process.env.DATABASE_URL = testDatabaseUrl()

export default defineConfig({
  test: {
    // Testy modulů leží u modulů (modules/<id>/test) a běží pod konfigurací BE
    include: ['test/**/*.test.ts', '../modules/*/test/**/*.test.ts'],
    globalSetup: ['test/globalSetup.ts'],
    // Testy sdílejí jednu databázi – spouštět sériově
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
})
