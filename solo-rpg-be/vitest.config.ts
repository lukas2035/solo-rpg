import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // Testy modulů leží u modulů (modules/<id>/test) a běží pod konfigurací BE
    include: ['test/**/*.test.ts', '../modules/*/test/**/*.test.ts'],
    // Testy sdílejí jednu databázi – spouštět sériově
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
})
