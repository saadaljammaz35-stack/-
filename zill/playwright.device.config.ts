import { defineConfig } from '@playwright/test';

/**
 * iOS app build (static export in `out/`, `npm run build:device` first), served the way
 * Capacitor's iOS asset handler serves it (scripts/serve-device.mjs). There is no ZILL server:
 * every `/api/…` call must be answered by the on-device API. Chromium stands in for WKWebView by
 * default; with ZILL_E2E_WEBKIT=1 (macOS CI) the same scenarios run in Playwright's WebKit, the
 * engine behind iOS web views. The app is not tested on a real iPhone here.
 */
const PORT = Number(process.env.ZILL_E2E_DEVICE_PORT ?? 3220);
const WEBKIT = process.env.ZILL_E2E_WEBKIT === '1';
const touch = { deviceScaleFactor: 2, isMobile: true, hasTouch: true } as const;

export default defineConfig({
  testDir: './tests/e2e',
  testMatch: 'device.spec.ts',
  outputDir: './test-results/device',
  timeout: 90_000,
  expect: { timeout: 20_000 },
  workers: 1,
  fullyParallel: false,
  retries: 0,
  reporter: [...(process.env.GITHUB_ACTIONS ? [['github'] as ['github']] : []), ['list'], ['json', { outputFile: 'test-results/e2e-device-report.json' }]],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: 'off',
    screenshot: 'only-on-failure',
    locale: 'ar-SA',
    timezoneId: 'Asia/Riyadh',
    serviceWorkers: 'block',
  },
  projects: WEBKIT
    ? [{ name: 'iphone-390-webkit', use: { browserName: 'webkit', viewport: { width: 390, height: 844 }, ...touch } }]
    : [
        { name: 'iphone-390', use: { viewport: { width: 390, height: 844 }, ...touch } },
        { name: 'ipad-768', use: { viewport: { width: 768, height: 1024 }, ...touch } },
      ],
  webServer: {
    command: `node scripts/serve-device.mjs ${PORT}`,
    url: `http://127.0.0.1:${PORT}/`,
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
