import { defineConfig } from '@playwright/test';

/**
 * End-to-end suite: 20 scenarios × 4 viewports (390×844, 768×1024, 1440×900, 1920×1080).
 *
 * Runs against the production build (`npm run build` first). Control writes use local mode with an
 * in-memory store so every run starts clean; the rate limiter is disabled because one browser
 * makes many requests in a short time. One worker: the Control scenarios share server state.
 */
const PORT = Number(process.env.ZILL_E2E_PORT ?? 3210);
const SHOTS = process.env.ZILL_E2E_SCREENSHOTS === '1';

export default defineConfig({
  testDir: './tests/e2e',
  // The iOS build has its own suite (playwright.device.config.ts).
  testIgnore: '**/device.spec.ts',
  outputDir: './test-results',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  workers: 1,
  fullyParallel: false,
  retries: 0,
  reporter: [['list'], ['json', { outputFile: 'test-results/e2e-report.json' }]],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: 'off',
    screenshot: 'only-on-failure',
    locale: 'ar-SA',
    timezoneId: 'Asia/Riyadh',
    serviceWorkers: 'block',
  },
  metadata: { screenshots: SHOTS },
  projects: [
    { name: 'mobile-390', use: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } },
    { name: 'tablet-768', use: { viewport: { width: 768, height: 1024 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } },
    { name: 'desktop-1440', use: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 } },
    { name: 'desktop-1920', use: { viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 } },
  ],
  webServer: {
    command: `npx next start -p ${PORT} -H 127.0.0.1`,
    url: `http://127.0.0.1:${PORT}/api/health`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      ZILL_CONTROL_LOCAL_MODE: 'true',
      ZILL_CONTROL_STORE: 'memory',
      ZILL_DISABLE_RATE_LIMIT: 'true',
      NODE_USE_ENV_PROXY: '1',
    },
  },
});
