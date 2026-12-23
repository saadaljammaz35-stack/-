import { existsSync } from 'node:fs';
import { defineConfig } from '@playwright/test';

/** متصفح مثبّت مسبقاً إن وُجد، وإلا المتصفح الذي ينزّله أمر playwright install chromium. */
const installed = process.env['E2E_CHROMIUM'] ?? '/opt/pw-browsers/chromium';

/**
 * مسارات كاملة على التطبيق الحقيقي: نسخة الويب من نفس شيفرة الجوال، وخادم وعامل وقاعدة
 * PostgreSQL مستقلة تُنشأ لكل تشغيل وتُرمى بعده. قبلها: pnpm build:web
 */
export default defineConfig({
  testDir: '.',
  globalSetup: './server.ts',
  outputDir: '../../test-results/e2e',
  fullyParallel: true,
  workers: 3,
  forbidOnly: process.env['CI'] !== undefined,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['json', { outputFile: '../../test-results/e2e.json' }]],
  use: {
    actionTimeout: 10_000,
    locale: 'ar-SA',
    timezoneId: 'Asia/Riyadh',
    screenshot: 'only-on-failure',
    trace: 'off',
    viewport: { width: 414, height: 896 },
    hasTouch: true,
    launchOptions: {
      args: ['--no-proxy-server'],
      ...(existsSync(installed) ? { executablePath: installed } : {}),
    },
  },
});
