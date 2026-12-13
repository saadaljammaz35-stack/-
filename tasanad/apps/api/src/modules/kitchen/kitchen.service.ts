import { Injectable } from '@nestjs/common';
import type { OrderStatus } from '@tasanad/domain';
import { DbService, many, maybe } from '../../db/db.service.js';
import { Errors } from '../../common/errors.js';
import { assertBranchAccess, tenantOf, type AuthContext } from '../../common/auth-context.js';
import { OrdersService } from '../orders/orders.service.js';
import { riyadhDate } from '../accounting/ledger.js';

const TICKET_TO_ORDER: Record<string, OrderStatus> = { PREPARING: 'PREPARING', READY: 'READY', SERVED: 'COMPLETED' };

/** شاشة المطبخ وشاشة الاستلام. البيانات الحية فقط من القاعدة — لا أرقام وهمية. */
@Injectable()
export class KitchenService {
  constructor(
    private readonly db: DbService,
    private readonly orders: OrdersService,
  ) {}

  async board(ctx: AuthContext, branchId: string) {
    const tenantId = tenantOf(ctx);
    assertBranchAccess(ctx, branchId);
    return this.db.tenant(tenantId, (db) =>
      many(
        db,
        `SELECT k.id, k.order_id AS "orderId", k.status, k.items, k.created_at AS "createdAt", k.started_at AS "startedAt", k.ready_at AS "readyAt",
                o.daily_seq AS "dailySeq", o.channel, o.fulfillment, o.notes, o.car_info AS "carInfo", o.arrived_at AS "arrivedAt", o.scheduled_for AS "scheduledFor",
                o.payment_status AS "paymentStatus", c.name AS "customerName"
         FROM kitchen_tickets k JOIN orders o ON o.id=k.order_id LEFT JOIN customers c ON c.id=o.customer_id
         WHERE k.tenant_id=$1 AND k.branch_id=$2 AND k.status IN ('NEW','PREPARING','READY')
         ORDER BY k.created_at`,
        [tenantId, branchId],
      ),
    );
  }

  async advance(ctx: AuthContext, ticketId: string, to: 'PREPARING' | 'READY' | 'SERVED') {
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const t = await maybe<{ order_id: string; branch_id: string; status: string }>(db, `SELECT order_id, branch_id, status FROM kitchen_tickets WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [tenantId, ticketId]);
      if (!t) throw Errors.notFound('ticket');
      assertBranchAccess(ctx, t.branch_id);
      return this.orders.transition(db, ctx, tenantId, t.order_id, TICKET_TO_ORDER[to]!, null);
    });
  }

  /** شاشة الاستلام: أرقام الطلبات فقط (بدون أسماء أو جوالات). */
  async pickupBoard(ctx: AuthContext, branchId: string) {
    const tenantId = tenantOf(ctx);
    assertBranchAccess(ctx, branchId);
    return this.db.tenant(tenantId, async (db) => {
      const rows = await many<{ dailySeq: number; status: string; fulfillment: string; arrived: boolean; readyAt: Date | null }>(
        db,
        `SELECT daily_seq AS "dailySeq", status, fulfillment, arrived_at IS NOT NULL AS arrived, ready_at AS "readyAt"
         FROM orders WHERE tenant_id=$1 AND branch_id=$2 AND business_date=$3 AND status IN ('CONFIRMED','PREPARING','READY')
         ORDER BY daily_seq`,
        [tenantId, branchId, riyadhDate()],
      );
      return { preparing: rows.filter((r) => r.status !== 'READY'), ready: rows.filter((r) => r.status === 'READY') };
    });
  }
}
