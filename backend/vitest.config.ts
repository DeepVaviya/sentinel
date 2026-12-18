import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    // Integration tests drive the real SDK from source against this API.
    alias: { '@sentinel-ai/sdk': fileURLToPath(new URL('../packages/monitoring-sdk/src/index.ts', import.meta.url)) },
  },
  test: {
    environment: 'node',
    include: ['src/tests/**/*.test.ts'],
    setupFiles: ['src/tests/setup.ts'],
    testTimeout: 20_000,
    hookTimeout: 30_000,
  },
});
