import { Injectable } from '@nestjs/common';
import { DbService } from '../../db/db.service.js';
import { AppError } from '../../common/errors.js';
import { sha256Hex, stableStringify } from '../../common/crypto.js';
import { tenantOf, type AuthContext } from '../../common/auth-context.js';
import { OrdersService, type SaleInput } from '../orders/orders.service.js';

export interface SyncOp {
  opId: string;
  kind: 'order.create';
  payload: SaleInput;
}

/**
 * مزامنة عمليات الكاشير دون اتصال. كل عملية تُطبق مرة واحدة فقط (معرّفها من الجهاز).
 * العملية المرفوضة لأسباب تجارية تُسجل "مرفوضة" مع بياناتها كاملة لمراجعة المدير — لا تضيع.
 */
@Injectable()
export class SyncService {
  constructor(
    private readonly db: DbService,
    private readonly orders: OrdersService,
  ) {}

  async batch(ctx: AuthContext, ops: SyncOp[]) {
    const tenantId = tenantOf(ctx);
    const results: { opId: string; status: 'APPLIED' | 'REJECTED' | 'RETRY'; result?: unknown; error?: { code: string; message: string } }[] = [];
    for (const op of ops) {
      if (op.payload.id !== op.opId) {
        results.push({ opId: op.opId, status: 'REJECTED', error: { code: 'OP_ID_MISMATCH', message: 'opId must equal payload.id' } });
        continue;
      }
      try {
        const r = await this.orders.createSale(ctx, op.payload, { offline: true });
        results.push({ opId: op.opId, status: 'APPLIED', result: r });
      } catch (e) {
        if (e instanceof AppError && e.status >= 400 && e.status < 500 && e.status !== 429 && e.code !== 'UNAUTHENTICATED') {
          if (e.code === 'OPERATION_REJECTED') {
            results.push({ opId: op.opId, status: 'REJECTED', error: { code: e.code, message: e.messageAr } });
            continue;
          }
          await this.db.tenant(tenantId, (db) =>
            db.query(
              `INSERT INTO sync_operations (tenant_id, op_id, kind, device_id, user_id, payload_hash, status, result) VALUES ($1,$2,$3,$4,$5,$6,'REJECTED',$7)
               ON CONFLICT (tenant_id, op_id) DO NOTHING`,
              [tenantId, op.opId, op.kind, ctx.device?.id ?? null, ctx.userId, sha256Hex(stableStringify(op.payload)), JSON.stringify({ code: e.code, messageAr: e.messageAr, details: e.details ?? null, payload: redactPayload(op.payload) })],
            ),
          );
          results.push({ opId: op.opId, status: 'REJECTED', error: { code: e.code, message: e.messageAr } });
        } else {
          // خطأ مؤقت (شبكة/قاعدة): الجهاز يعيد المحاولة لاحقًا
          results.push({ opId: op.opId, status: 'RETRY', error: { code: 'TEMPORARY', message: 'خطأ مؤقت، بنعيد المحاولة' } });
        }
      }
    }
    return { results };
  }

  async rejected(ctx: AuthContext) {
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, async (db) =>
      (await db.query(`SELECT op_id AS "opId", kind, result, received_at AS "receivedAt" FROM sync_operations WHERE tenant_id=$1 AND status='REJECTED' ORDER BY received_at DESC LIMIT 200`, [tenantId])).rows,
    );
  }
}

/** رمز بطاقة الهدية سر: لا يُحفظ في سجل العمليات المرفوضة (تبقى آخر ٤ خانات للمراجعة). */
function redactPayload(p: SaleInput): SaleInput {
  return {
    ...p,
    payments: (p.payments ?? []).map((x) => (x.giftCardCode ? { ...x, giftCardCode: `••••${x.giftCardCode.replace(/[^0-9A-Za-z]/g, '').slice(-4).toUpperCase()}` } : x)),
  };
}
