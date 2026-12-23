import type { ServerConfig } from '../deps.ts';

/** كل ما يأتي من البيئة يُقرأ ويُفحص هنا مرة واحدة عند التشغيل. */
export interface HostConfig extends ServerConfig {
  readonly port: number;
  readonly host: string;
  readonly databaseUrl: string;
  readonly poolSize: number;
  /** عدد الوسطاء الموثوقين أمام الخادم. صفر = نأخذ عنوان الاتصال نفسه ولا نثق بأي ترويسة. */
  readonly trustedProxies: number;
}

function required(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '')
    throw new Error(`متغير البيئة ${name} مطلوب. راجع .env.example`);
  return value;
}

function integer(name: string, fallback: number): number {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(value) || value < 0)
    throw new Error(`متغير البيئة ${name} لازم يكون عدداً صحيحاً`);
  return value;
}

export function loadConfig(version: string): HostConfig {
  const env = process.env['SUMU_ENV'] ?? 'development';
  if (env !== 'production' && env !== 'development' && env !== 'test')
    throw new Error(`SUMU_ENV غير معروف: ${env}`);
  const origins = process.env['CORS_ORIGINS'];
  if (env === 'production' && origins === undefined)
    throw new Error('CORS_ORIGINS مطلوب في الإنتاج');
  return {
    env,
    version,
    port: integer('PORT', 4800),
    host: process.env['HOST'] ?? '0.0.0.0',
    databaseUrl: required('DATABASE_URL'),
    poolSize: integer('DATABASE_POOL', 20),
    trustedProxies: integer('TRUSTED_PROXIES', 0),
    // التطوير المحلي يشترك فيه كل الأجهزة على عنوان واحد، فتُرفع الحدود ولا تُلغى.
    rateLimitFactor: env === 'production' ? 1 : integer('RATE_LIMIT_FACTOR', 50),
    corsOrigins:
      origins === undefined || origins === '*'
        ? '*'
        : origins.split(',').map((origin) => origin.trim()),
  };
}
