import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

function loadDotEnv(): void {
  try {
    for (const line of readFileSync(join(REPO_ROOT, '.env'), 'utf8').split('\n')) {
      const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
      if (m && process.env[m[1]!] === undefined) process.env[m[1]!] = m[2]!;
    }
  } catch {
    /* .env اختياري في الإنتاج: القيم تأتي من مدير الأسرار */
  }
}
loadDotEnv();

function req(name: string): string {
  const v = process.env[name];
  if (!v || v.startsWith('change-me')) throw new Error(`Missing required environment variable ${name}`);
  return v;
}

function parseHops(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0 || n > 5) throw new Error('TRUST_PROXY_HOPS must be an integer between 0 and 5');
  return n;
}

export interface AppConfig {
  env: 'development' | 'test' | 'production';
  port: number;
  webOrigin: string;
  databaseUrlApp: string;
  databaseUrlPlatform: string;
  sessionSecret: string;
  otpPepper: string;
  deviceTokenPepper: string;
  paymentsProvider: 'MOCK';
  mockWebhookSecret: string;
  devOutboxEnabled: boolean;
  storageDir: string;
  secureCookies: boolean;
  /** عدد الوكلاء العكسيين الموثوقين أمام الخادم (لمعرفة عنوان العميل الحقيقي في حدود المعدل) */
  trustProxyHops: number;
}

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const env = (process.env.NODE_ENV as AppConfig['env']) || 'development';
  const isTest = env === 'test';
  const cfg: AppConfig = {
    env,
    port: Number(process.env.API_PORT || 4000),
    webOrigin: process.env.WEB_ORIGIN || 'http://localhost:3000',
    databaseUrlApp: isTest ? req('TEST_DATABASE_URL_APP') : req('DATABASE_URL_APP'),
    databaseUrlPlatform: isTest ? req('TEST_DATABASE_URL_PLATFORM') : req('DATABASE_URL_PLATFORM'),
    sessionSecret: req('SESSION_SECRET'),
    otpPepper: req('OTP_PEPPER'),
    deviceTokenPepper: req('DEVICE_TOKEN_PEPPER'),
    paymentsProvider: 'MOCK',
    mockWebhookSecret: req('MOCK_PAYMENT_WEBHOOK_SECRET'),
    devOutboxEnabled: env !== 'production' && process.env.DEV_OUTBOX_ENABLED === 'true',
    storageDir: resolve(REPO_ROOT, process.env.STORAGE_LOCAL_DIR || './storage', isTest ? 'test' : ''),
    secureCookies: env === 'production',
    trustProxyHops: parseHops(process.env.TRUST_PROXY_HOPS, env === 'production' ? 1 : 0),
    ...overrides,
  };
  if (cfg.env === 'production' && cfg.devOutboxEnabled) {
    throw new Error('DEV_OUTBOX_ENABLED must never be true in production');
  }
  if (cfg.env === 'production') {
    // لا أسرار افتراضية أو قصيرة في الإنتاج
    for (const [name, value] of Object.entries({ SESSION_SECRET: cfg.sessionSecret, OTP_PEPPER: cfg.otpPepper, DEVICE_TOKEN_PEPPER: cfg.deviceTokenPepper })) {
      if (value.length < 32 || /change-me/i.test(value)) throw new Error(`${name} must be a random value of at least 32 characters in production`);
    }
  }
  if (cfg.env === 'production' && cfg.paymentsProvider === 'MOCK') {
    // المحاكي ممنوع في الإنتاج: لا يُدّعى نجاح دفع لم يحدث
    throw new Error('Mock payments provider is not allowed in production. Configure a real provider first.');
  }
  return cfg;
}

export const CONFIG = Symbol('CONFIG');
