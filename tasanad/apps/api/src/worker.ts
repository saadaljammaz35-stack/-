import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { LifecycleService } from './modules/lifecycle/lifecycle.service.js';

/** العامل الخلفي: دورة حياة الاشتراكات وإلغاء الطلبات غير المدفوعة. يعمل كل ساعة (وعند التشغيل). */
async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn', 'log'] });
  const lifecycle = app.get(LifecycleService);
  const tick = async () => {
    try {
      await lifecycle.run();
    } catch (e) {
      console.error('lifecycle run failed', e);
    }
  };
  await tick();
  setInterval(() => void tick(), 60 * 60_000);
  setInterval(() => void tick(), 5 * 60_000).unref();
}
void main();
