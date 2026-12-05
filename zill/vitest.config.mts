import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  resolve: {
    alias: { '@': fileURLToPath(new URL('./', import.meta.url)) },
  },
  test: {
    include: ['tests/unit/**/*.test.ts', 'tests/integration/**/*.test.ts'],
    environment: 'node',
    testTimeout: 30_000,
    // Force a non-Riyadh device timezone so tests prove results do not depend on it.
    env: { TZ: 'America/Los_Angeles', ZILL_CONTROL_STORE: 'memory' },
  },
});
