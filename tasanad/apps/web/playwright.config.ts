import { defineConfig } from '@playwright/test';
import { existsSync } from 'node:fs';

// في بيئة التطوير السحابية يوجد متصفح Chromium مثبت مسبقًا؛ في غيرها يُستخدم متصفح Playwright الافتراضي.
const preinstalled = '/opt/pw-browsers/chromium';
const executablePath = process.env.PW_CHROMIUM_PATH ?? (existsSync(preinstalled) ? preinstalled : undefined);

export default defineConfig({
  testDir: './e2e',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: process.env.WEB_BASE_URL ?? 'http://127.0.0.1:3000',
    locale: 'ar-SA',
    launchOptions: executablePath ? { executablePath } : {},
  },
});
