import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['test/**/*.e2e-spec.ts'],
    // Un único PostgreSQL 16 (Testcontainers) para toda la corrida; cada archivo usa su propia BD.
    globalSetup: ['test/support/global-setup.ts'],
    env: { NODE_ENV: 'test' },
    hookTimeout: 120_000,
    testTimeout: 60_000,
  },
})
