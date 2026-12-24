/**
 * يشغّل PostgreSQL واحداً لكل الاختبارات ويجهّز قالباً مُرحَّلاً. كل ملف اختبار ينسخ القالب لنفسه.
 * لاستعمال خادم موجود: TEST_DATABASE_URL (يحتاج صلاحية إنشاء قواعد).
 */
import { chmodSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestProject } from 'vitest/node';
import {
  freePort,
  loadMigrations,
  type LocalPostgres,
  pgRunner,
  startPostgres,
  withClient,
} from '../../../../scripts/postgres.ts';
import { ensureReferenceData, migrate, silentLogger, webRandom } from '../index.ts';
import { connect, testConfig, testHasher } from './context.ts';

declare module 'vitest' {
  export interface ProvidedContext {
    pgUrl: string;
    pgTemplate: string;
  }
}

/** لحظة ثابتة: الأربعاء 1 يوليو 2026، 13:00 بالرياض. */
export const TEST_EPOCH = new Date('2026-07-01T10:00:00Z');

export default async function setup(project: TestProject) {
  const external = process.env['TEST_DATABASE_URL'];
  let server: LocalPostgres | null = null;
  let dir: string | null = null;
  if (external === undefined) {
    dir = mkdtempSync(join(tmpdir(), 'sumu-test-pg-'));
    // PostgreSQL يرفض العمل كـ root، فيشتغل بمستخدم آخر يحتاج عبور هذا المجلد.
    chmodSync(dir, 0o755);
    server = await startPostgres({
      dir: join(dir, 'data'),
      port: await freePort(),
      persistent: false,
      disposable: true,
      initialise: true,
    });
  }
  const urlOf = (database: string) => {
    if (server !== null) return server.url(database);
    const url = new URL(external ?? '');
    url.pathname = `/${database}`;
    return url.toString();
  };
  const template = `sumu_template_${process.pid}`;
  await withClient(urlOf('postgres'), (client) => client.query(`create database ${template}`));
  await withClient(urlOf(template), (client) =>
    migrate(pgRunner(client), loadMigrations(), TEST_EPOCH),
  );
  const db = connect(urlOf(template));
  await ensureReferenceData({
    db,
    clock: { now: () => TEST_EPOCH },
    random: webRandom,
    hasher: testHasher,
    config: testConfig,
    log: silentLogger,
  });
  // ستة وعشرين سهماً تتحرك كل دقيقة تبطئ كل ملف ما يخصها. ملف السوق يشغّلها من عنده.
  await db
    .updateTable('stocks')
    .set({ ticked_at: new Date('2100-01-01T00:00:00Z') })
    .execute();
  await db.destroy();

  project.provide('pgUrl', urlOf('postgres'));
  project.provide('pgTemplate', template);
  return async () => {
    if (external !== undefined) {
      await withClient(urlOf('postgres'), (client) =>
        client.query(`drop database if exists ${template} with (force)`),
      );
    }
    await server?.stop();
    if (dir !== null) rmSync(dir, { recursive: true, force: true });
  };
}
