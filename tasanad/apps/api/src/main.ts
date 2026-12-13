import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Response } from 'express';
import { AppModule } from './app.module.js';
import { CONFIG, type AppConfig } from './config.js';
import type { TasanadRequest } from './common/auth-context.js';

export async function createApp(opts: { logger?: ('error' | 'warn' | 'log')[] } = {}): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true, bodyParser: true, logger: opts.logger ?? ['error', 'warn', 'log'] });
  const cfg = app.get<AppConfig>(CONFIG);
  app.disable('x-powered-by');
  // عدد القفزات الموثوقة فقط (لا «true»): وإلا يقدر أي عميل يزوّر X-Forwarded-For ويتجاوز حدود المعدل
  app.set('trust proxy', cfg.trustProxyHops > 0 ? cfg.trustProxyHops : false);
  // رفع الملفات (base64) يحتاج حجمًا أكبر قليلًا من الافتراضي
  app.useBodyParser('json', { limit: '12mb' });
  app.setGlobalPrefix('api');
  app.enableCors({ origin: [cfg.webOrigin], credentials: true, allowedHeaders: ['content-type', 'x-requested-with', 'idempotency-key', 'authorization', 'x-mock-signature', 'accept-language'] });
  app.use((req: TasanadRequest, res: Response, next: NextFunction) => {
    const incoming = req.headers['x-request-id'];
    req.requestId = typeof incoming === 'string' && /^[\w-]{8,64}$/.test(incoming) ? incoming : randomUUID();
    req.locale = (req.headers['accept-language'] ?? '').toString().toLowerCase().startsWith('en') ? 'en' : 'ar';
    res.setHeader('x-request-id', req.requestId);
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('referrer-policy', 'strict-origin-when-cross-origin');
    res.setHeader('cache-control', 'no-store');
    res.setHeader('x-frame-options', 'DENY');
    next();
  });
  app.enableShutdownHooks();
  return app;
}

async function bootstrap() {
  const app = await createApp();
  const cfg = app.get<AppConfig>(CONFIG);
  await app.listen(cfg.port);
  console.log(`تسنّد API تعمل على http://localhost:${cfg.port}/api (${cfg.env})`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  void bootstrap();
}
