import type { Db } from '../db/db.service.js';
import type { AuthContext } from './auth-context.js';

export interface AuditInput {
  tenantId: string | null;
  action: string;
  entityType?: string;
  entityId?: string;
  before?: unknown;
  after?: unknown;
  ip?: string | null;
  requestId?: string | null;
}

/** سجل تدقيق إلحاقي لكل عملية حساسة. */
export async function audit(db: Db, ctx: AuthContext | null, a: AuditInput): Promise<void> {
  const actorType = !ctx ? 'SYSTEM' : ctx.kind === 'DEVICE' ? 'DEVICE' : ctx.platformRole && !ctx.membership ? 'PLATFORM' : 'USER';
  await db.query(
    `INSERT INTO audit_logs (tenant_id, actor_user_id, actor_type, action, entity_type, entity_id, before, after, ip, request_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [
      a.tenantId,
      ctx?.userId ?? null,
      actorType,
      a.action,
      a.entityType ?? null,
      a.entityId ?? null,
      a.before === undefined ? null : JSON.stringify(a.before),
      a.after === undefined ? null : JSON.stringify(a.after),
      a.ip ?? null,
      a.requestId ?? null,
    ],
  );
}

/** حدث تحديث مباشر (يصل للشاشات عبر LISTEN/NOTIFY). */
export async function emitEvent(
  db: Db,
  e: { tenantId: string; branchId?: string | null; topic: string; payload?: Record<string, unknown> },
): Promise<void> {
  await db.query(`INSERT INTO outbox_events (tenant_id, branch_id, topic, payload) VALUES ($1,$2,$3,$4)`, [
    e.tenantId,
    e.branchId ?? null,
    e.topic,
    JSON.stringify(e.payload ?? {}),
  ]);
}
