import { Injectable } from '@nestjs/common';
import { ACCOUNTS, cashMovementPosting } from '@tasanad/domain';
import { DbService, many, maybe, one, type Db } from '../../db/db.service.js';
import { Errors } from '../../common/errors.js';
import { audit } from '../../common/audit.js';
import { assertBranchAccess, tenantOf, userOf, type AuthContext } from '../../common/auth-context.js';
import { loadBranch } from '../orders/order-engine.js';
import { postJournal, riyadhDate } from '../accounting/ledger.js';

interface ShiftRow {
  id: string;
  branch_id: string;
  shift_no: number;
  opened_by: string;
  opened_at: Date;
  opening_float: number;
  status: 'OPEN' | 'CLOSED' | 'APPROVED';
  closed_at: Date | null;
  expected_cash: number | null;
  counted_cash: number | null;
  variance: number | null;
}

/**
 * الورديات وحركات الصندوق.
 * النقد المتوقع = رصيد الافتتاح + المبيعات النقدية − المرتجعات النقدية + الإيداعات − السحوبات − المصروفات النقدية.
 */
@Injectable()
export class ShiftsService {
  constructor(private readonly db: DbService) {}

  async open(ctx: AuthContext, input: { id: string; branchId: string; openingFloat: number }) {
    const tenantId = tenantOf(ctx);
    const userId = userOf(ctx);
    assertBranchAccess(ctx, input.branchId);
    return this.db.tenant(tenantId, async (db) => {
      const same = await maybe<ShiftRow>(db, `SELECT * FROM cashier_shifts WHERE tenant_id=$1 AND id=$2`, [tenantId, input.id]);
      if (same) return this.summary(db, tenantId, same.id);
      await loadBranch(db, tenantId, input.branchId);
      const open = await maybe<{ id: string }>(db, `SELECT id FROM cashier_shifts WHERE tenant_id=$1 AND branch_id=$2 AND opened_by=$3 AND status='OPEN'`, [tenantId, input.branchId, userId]);
      if (open) throw Errors.conflict('SHIFT_ALREADY_OPEN', 'عندك وردية مفتوحة في هذا الفرع', 'You already have an open shift in this branch', { shiftId: open.id });
      await db.query(
        `INSERT INTO cashier_shifts (id, tenant_id, branch_id, device_id, shift_no, opened_by, opening_float) VALUES ($1,$2,$3,$4, next_tenant_counter($2,'shift'), $5, $6)`,
        [input.id, tenantId, input.branchId, ctx.device?.id ?? null, userId, input.openingFloat],
      );
      await audit(db, ctx, { tenantId, action: 'shift.opened', entityType: 'cashier_shift', entityId: input.id, after: { openingFloat: input.openingFloat } });
      return this.summary(db, tenantId, input.id);
    });
  }

  async current(ctx: AuthContext, branchId: string) {
    const tenantId = tenantOf(ctx);
    const userId = userOf(ctx);
    assertBranchAccess(ctx, branchId);
    return this.db.tenant(tenantId, async (db) => {
      const s = await maybe<{ id: string }>(db, `SELECT id FROM cashier_shifts WHERE tenant_id=$1 AND branch_id=$2 AND opened_by=$3 AND status='OPEN'`, [tenantId, branchId, userId]);
      return s ? this.summary(db, tenantId, s.id) : null;
    });
  }

  async get(ctx: AuthContext, id: string) {
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const s = await this.load(db, tenantId, id);
      assertBranchAccess(ctx, s.branch_id);
      this.assertOwnOrManager(ctx, s);
      return this.summary(db, tenantId, id);
    });
  }

  async list(ctx: AuthContext, q: { branchId?: string; status?: string }) {
    const tenantId = tenantOf(ctx);
    if (q.branchId) assertBranchAccess(ctx, q.branchId);
    return this.db.tenant(tenantId, (db) =>
      many(
        db,
        `SELECT s.id, s.shift_no AS "shiftNo", s.branch_id AS "branchId", b.name_ar AS "branchName", s.status, s.opened_at AS "openedAt", s.closed_at AS "closedAt",
                s.opening_float AS "openingFloat", s.expected_cash AS "expectedCash", s.counted_cash AS "countedCash", s.variance, u.full_name AS "openedBy"
         FROM cashier_shifts s JOIN branches b ON b.id=s.branch_id JOIN users u ON u.id=s.opened_by
         WHERE s.tenant_id=$1 AND ($2::uuid IS NULL OR s.branch_id=$2) AND ($3::text IS NULL OR s.status=$3)
           AND ($4::uuid[] IS NULL OR s.branch_id = ANY($4::uuid[]))
         ORDER BY s.opened_at DESC LIMIT 200`,
        [tenantId, q.branchId ?? null, q.status ?? null, ctx.membership?.branchIds ?? null],
      ),
    );
  }

  async cashMovement(ctx: AuthContext, shiftId: string, input: { id: string; kind: 'PAY_IN' | 'PAY_OUT' | 'EXPENSE'; amount: number; reason: string }) {
    const tenantId = tenantOf(ctx);
    const userId = userOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const s = await this.load(db, tenantId, shiftId, true);
      assertBranchAccess(ctx, s.branch_id);
      this.assertOwnOrManager(ctx, s);
      const dup = await maybe(db, `SELECT 1 FROM cash_movements WHERE id=$1`, [input.id]);
      if (dup) return this.summary(db, tenantId, shiftId);
      if (s.status !== 'OPEN') throw Errors.conflict('SHIFT_CLOSED', 'الوردية مقفلة', 'Shift is closed');
      if (input.kind !== 'PAY_IN') {
        const exp = await this.expectedCash(db, tenantId, s);
        if (input.amount > exp) throw Errors.badRequest('INSUFFICIENT_CASH', 'المبلغ أكبر من النقد المتوقع في الدرج', 'Amount exceeds expected cash in drawer', { expected: exp });
      }
      await db.query(`INSERT INTO cash_movements (id, tenant_id, shift_id, kind, amount, reason, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [input.id, tenantId, shiftId, input.kind, input.amount, input.reason, userId]);
      const lines =
        input.kind === 'PAY_IN'
          ? cashMovementPosting('PAY_IN', input.amount, ACCOUNTS.EQUITY)
          : cashMovementPosting('PAY_OUT', input.amount, input.kind === 'EXPENSE' ? '6800' : ACCOUNTS.EQUITY);
      await postJournal(db, { tenantId, branchId: s.branch_id, entryDate: riyadhDate(), sourceType: 'CASH_MOVEMENT', sourceId: input.id, purpose: input.kind, memo: input.reason, lines, userId });
      await audit(db, ctx, { tenantId, action: `shift.cash.${input.kind.toLowerCase()}`, entityType: 'cashier_shift', entityId: shiftId, after: { amount: input.amount, reason: input.reason } });
      return this.summary(db, tenantId, shiftId);
    });
  }

  async close(ctx: AuthContext, shiftId: string, input: { countedCash: number; note?: string | null }) {
    const tenantId = tenantOf(ctx);
    const userId = userOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const s = await this.load(db, tenantId, shiftId, true);
      assertBranchAccess(ctx, s.branch_id);
      this.assertOwnOrManager(ctx, s);
      if (s.status !== 'OPEN') throw Errors.conflict('SHIFT_CLOSED', 'الوردية مقفلة مسبقًا', 'Shift already closed');
      const expected = await this.expectedCash(db, tenantId, s);
      const variance = input.countedCash - expected;
      await db.query(
        `UPDATE cashier_shifts SET status='CLOSED', closed_at=now(), closed_by=$2, expected_cash=$3, counted_cash=$4, variance=$5, note=$6 WHERE id=$1`,
        [shiftId, userId, expected, input.countedCash, variance, input.note ?? null],
      );
      if (variance !== 0) {
        await postJournal(db, {
          tenantId,
          branchId: s.branch_id,
          entryDate: riyadhDate(),
          sourceType: 'SHIFT',
          sourceId: shiftId,
          purpose: 'OVER_SHORT',
          memo: variance > 0 ? 'فائض صندوق' : 'عجز صندوق',
          lines: cashMovementPosting(variance > 0 ? 'OVER' : 'SHORT', Math.abs(variance)),
          userId,
        });
      }
      await audit(db, ctx, { tenantId, action: 'shift.closed', entityType: 'cashier_shift', entityId: shiftId, after: { expected, counted: input.countedCash, variance } });
      return this.summary(db, tenantId, shiftId);
    });
  }

  async approve(ctx: AuthContext, shiftId: string) {
    const tenantId = tenantOf(ctx);
    const userId = userOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const s = await this.load(db, tenantId, shiftId, true);
      assertBranchAccess(ctx, s.branch_id);
      if (s.status !== 'CLOSED') throw Errors.conflict('SHIFT_NOT_CLOSED', 'لازم تقفل الوردية قبل الاعتماد', 'Shift must be closed first');
      if (s.opened_by === userId && ctx.membership?.role !== 'OWNER') {
        throw Errors.forbidden('pos.shift_approve:self');
      }
      await db.query(`UPDATE cashier_shifts SET status='APPROVED', approved_by=$2, approved_at=now() WHERE id=$1`, [shiftId, userId]);
      await audit(db, ctx, { tenantId, action: 'shift.approved', entityType: 'cashier_shift', entityId: shiftId });
      return this.summary(db, tenantId, shiftId);
    });
  }

  // ─────────────── داخلي ───────────────

  private assertOwnOrManager(ctx: AuthContext, s: ShiftRow) {
    if (s.opened_by !== ctx.userId && !ctx.membership?.permissions.has('pos.shift_approve')) throw Errors.forbidden('shift');
  }

  private async load(db: Db, tenantId: string, id: string, lock = false): Promise<ShiftRow> {
    const s = await maybe<ShiftRow>(db, `SELECT * FROM cashier_shifts WHERE tenant_id=$1 AND id=$2 ${lock ? 'FOR UPDATE' : ''}`, [tenantId, id]);
    if (!s) throw Errors.notFound('shift');
    return s;
  }

  async expectedCash(db: Db, tenantId: string, s: Pick<ShiftRow, 'id' | 'opening_float'>): Promise<number> {
    const r = await one<{ sales: number; refunds: number; pay_in: number; pay_out: number; gift_sales: number; gift_refunds: number }>(
      db,
      `SELECT
         coalesce((SELECT sum(p.amount) FROM order_payments p JOIN orders o ON o.id=p.order_id
                   WHERE o.tenant_id=$1 AND o.shift_id=$2 AND p.method='CASH' AND p.status IN ('PAID','PARTIALLY_REFUNDED','REFUNDED')),0)::bigint AS sales,
         coalesce((SELECT sum(amount - gift_card_amount) FROM order_refunds WHERE tenant_id=$1 AND shift_id=$2 AND method='CASH'),0)::bigint AS refunds,
         coalesce((SELECT sum(amount) FROM cash_movements WHERE tenant_id=$1 AND shift_id=$2 AND kind='PAY_IN'),0)::bigint AS pay_in,
         coalesce((SELECT sum(amount) FROM cash_movements WHERE tenant_id=$1 AND shift_id=$2 AND kind IN ('PAY_OUT','EXPENSE')),0)::bigint AS pay_out,
         coalesce((SELECT sum(amount) FROM gift_card_transactions WHERE tenant_id=$1 AND shift_id=$2 AND kind='ISSUE' AND payment_method='CASH'),0)::bigint AS gift_sales,
         coalesce((SELECT sum(-amount) FROM gift_card_transactions WHERE tenant_id=$1 AND shift_id=$2 AND kind='CANCEL' AND payment_method='CASH'),0)::bigint AS gift_refunds`,
      [tenantId, s.id],
    );
    // بيع بطاقات الهدايا نقدًا يدخل الدرج، ورد رصيد بطاقة ملغاة نقدًا يخرج منه
    return s.opening_float + r.sales - r.refunds + r.pay_in - r.pay_out + r.gift_sales - r.gift_refunds;
  }

  private async summary(db: Db, tenantId: string, id: string) {
    const s = await this.load(db, tenantId, id);
    const byMethod = await many<{ method: string; amount: number; count: number }>(
      db,
      `SELECT p.method, sum(p.amount)::bigint AS amount, count(DISTINCT o.id)::int AS count FROM order_payments p JOIN orders o ON o.id=p.order_id
       WHERE o.tenant_id=$1 AND o.shift_id=$2 AND p.status IN ('PAID','PARTIALLY_REFUNDED','REFUNDED') GROUP BY p.method ORDER BY p.method`,
      [tenantId, id],
    );
    const totals = await one<{ orders: number; total: number; refunds: number; discount: number }>(
      db,
      `SELECT count(*)::int AS orders, coalesce(sum(total),0)::bigint AS total, coalesce(sum(refunded_total),0)::bigint AS refunds, coalesce(sum(discount),0)::bigint AS discount
       FROM orders WHERE tenant_id=$1 AND shift_id=$2 AND status <> 'CANCELLED'`,
      [tenantId, id],
    );
    const movements = await many(
      db,
      `SELECT id, kind, amount, reason, created_at AS "createdAt" FROM cash_movements WHERE tenant_id=$1 AND shift_id=$2 ORDER BY created_at`,
      [tenantId, id],
    );
    // بطاقات الهدايا المباعة في الوردية (ليست مبيعات: التزام يتحول لإيراد عند الاستخدام)
    const giftCardSales = await many<{ method: string; amount: number; count: number }>(
      db,
      `SELECT payment_method AS method, sum(amount)::bigint AS amount, count(*)::int AS count FROM gift_card_transactions
       WHERE tenant_id=$1 AND shift_id=$2 AND kind='ISSUE' AND payment_method <> 'COMPLIMENTARY' GROUP BY payment_method ORDER BY payment_method`,
      [tenantId, id],
    );
    const giftCardCashRefunds = (
      await one<{ v: number }>(db, `SELECT coalesce(sum(-amount),0)::bigint AS v FROM gift_card_transactions WHERE tenant_id=$1 AND shift_id=$2 AND kind='CANCEL' AND payment_method='CASH'`, [tenantId, id])
    ).v;
    return {
      id: s.id,
      shiftNo: s.shift_no,
      branchId: s.branch_id,
      status: s.status,
      openedAt: s.opened_at,
      closedAt: s.closed_at,
      openingFloat: s.opening_float,
      expectedCash: s.status === 'OPEN' ? await this.expectedCash(db, tenantId, s) : s.expected_cash,
      countedCash: s.counted_cash,
      variance: s.variance,
      totals,
      byMethod,
      movements,
      giftCardSales,
      giftCardCashRefunds,
    };
  }
}
