import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import pg from 'pg';
import { CONFIG, type AppConfig } from '../config.js';

// bigint (int8) → number بأمان (المبالغ بالهللات أقل بكثير من حد الأعداد الآمنة)
pg.types.setTypeParser(20, (v: string) => {
  const n = Number(v);
  if (!Number.isSafeInteger(n)) throw new Error(`int8 value out of safe range: ${v}`);
  return n;
});
// numeric → number (الكميات بثلاث خانات عشرية)
pg.types.setTypeParser(1700, (v: string) => Number(v));
// date → نص YYYY-MM-DD (بدون تحويل للتوقيت)
pg.types.setTypeParser(1082, (v: string) => v);

export type Db = pg.PoolClient;

/**
 * طبقة الوصول لقاعدة البيانات:
 * - tenant(): كل استعلامات التاجر تمر من دور tasanad_app مع SET LOCAL app.tenant_id — RLS يمنع رؤية أي منشأة أخرى.
 * - platform(): عمليات المنصة (المصادقة، الدفع، لوحة المؤسس) عبر دور tasanad_platform.
 * كل استدعاء = معاملة واحدة كاملة: إما تنجح كلها أو تُلغى كلها.
 */
@Injectable()
export class DbService implements OnModuleDestroy {
  readonly appPool: pg.Pool;
  readonly platformPool: pg.Pool;

  constructor(@Inject(CONFIG) cfg: AppConfig) {
    this.appPool = new pg.Pool({ connectionString: cfg.databaseUrlApp, max: 20, application_name: 'tasanad-app' });
    this.platformPool = new pg.Pool({ connectionString: cfg.databaseUrlPlatform, max: 10, application_name: 'tasanad-platform' });
  }

  async tenant<T>(tenantId: string, fn: (db: Db) => Promise<T>, opts: { serializable?: boolean } = {}): Promise<T> {
    if (!tenantId) throw new Error('tenant() requires a tenantId');
    return this.tx(this.appPool, async (db) => {
      await db.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
      return fn(db);
    }, opts);
  }

  async platform<T>(fn: (db: Db) => Promise<T>, opts: { serializable?: boolean } = {}): Promise<T> {
    return this.tx(this.platformPool, fn, opts);
  }

  private async tx<T>(pool: pg.Pool, fn: (db: Db) => Promise<T>, opts: { serializable?: boolean }): Promise<T> {
    const client = await pool.connect();
    try {
      await client.query(opts.serializable ? 'BEGIN ISOLATION LEVEL SERIALIZABLE' : 'BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.all([this.appPool.end(), this.platformPool.end()]);
  }
}

export async function one<T = Record<string, unknown>>(db: Db, sql: string, params: unknown[] = []): Promise<T> {
  const r = await db.query(sql, params);
  if (r.rowCount === 0) throw new Error(`Expected one row: ${sql.slice(0, 80)}`);
  return r.rows[0] as T;
}

export async function maybe<T = Record<string, unknown>>(db: Db, sql: string, params: unknown[] = []): Promise<T | null> {
  const r = await db.query(sql, params);
  return (r.rows[0] as T) ?? null;
}

export async function many<T = Record<string, unknown>>(db: Db, sql: string, params: unknown[] = []): Promise<T[]> {
  return (await db.query(sql, params)).rows as T[];
}

export function isUniqueViolation(e: unknown, constraint?: string): boolean {
  const err = e as { code?: string; constraint?: string };
  return err?.code === '23505' && (!constraint || err.constraint === constraint);
}
