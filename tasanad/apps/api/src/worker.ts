import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { LifecycleService } from './modules/lifecycle/lifecycle.service.js';
import { CamerasService } from './modules/cameras/cameras.service.js';
import { ExpensesService } from './modules/expenses/expenses.service.js';

/**
 * العامل الخلفي: دورة حياة الاشتراكات، إلغاء الطلبات غير المدفوعة (وفك حجز بطاقات الهدايا)، وإطلاق الرسائل المجدولة.
 * يعمل عند التشغيل ثم كل ٥ دقائق. المؤقت الساعي يبقي العملية حية (مؤقت الخمس دقائق unref).
 * ومراقبة الكاميرات كل دقيقة: الكاميرا التي انقطعت نبضتها تُسجَّل غير متصلة ويُنبَّه صاحب المنشأة.
 * وتوليد المصروفات المتكررة اللي حان موعدها (كل فترة تتولد مرة وحدة فقط).
 */
async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn', 'log'] });
  const lifecycle = app.get(LifecycleService);
  const expenses = app.get(ExpensesService);
  const tick = async () => {
    try {
      await lifecycle.run();
    } catch (e) {
      console.error('lifecycle run failed', e);
    }
    try {
      await expenses.generateDue();
    } catch (e) {
      console.error('recurring expenses failed', e);
    }
  };
  const cameras = app.get(CamerasService);
  const watchCameras = async () => {
    try {
      await cameras.monitor();
    } catch (e) {
      console.error('camera monitor failed', e);
    }
  };
  await tick();
  await watchCameras();
  setInterval(() => void watchCameras(), 60_000).unref();
  setInterval(() => void tick(), 60 * 60_000);
  setInterval(() => void tick(), 5 * 60_000).unref();
}
void main();
