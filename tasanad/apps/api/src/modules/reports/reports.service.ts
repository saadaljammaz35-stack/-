import { Injectable } from '@nestjs/common';
import { DbService, many, one } from '../../db/db.service.js';
import { assertBranchAccess, hasPerm, tenantOf, type AuthContext } from '../../common/auth-context.js';
import { Errors } from '../../common/errors.js';

export interface RangeQuery {
  from: string;
  to: string;
  branchId?: string;
}

/**
 * التقارير — كلها محسوبة من الطلبات والقيود الفعلية. لا أرقام تقديرية ولا عشوائية.
 * الربح يُعرض فقط للطلبات المعروفة تكلفتها مع نسبة التغطية، حتى لا يُضلل التاجر.
 */
@Injectable()
export class ReportsService {
  constructor(private readonly db: DbService) {}

  private scope(ctx: AuthContext, q: RangeQuery) {
    if (q.branchId) assertBranchAccess(ctx, q.branchId);
    if (q.from > q.to) throw Errors.badRequest('INVALID_RANGE', 'تاريخ البداية بعد النهاية', 'from > to');
    return [tenantOf(ctx), q.from, q.to, q.branchId ?? null, ctx.membership?.branchIds ?? null] as const;
  }

  async overview(ctx: AuthContext, q: RangeQuery) {
    const params = this.scope(ctx, q);
    const tenantId = params[0];
    const where = `o.tenant_id=$1 AND o.business_date BETWEEN $2 AND $3 AND ($4::uuid IS NULL OR o.branch_id=$4) AND ($5::uuid[] IS NULL OR o.branch_id = ANY($5::uuid[]))
      AND o.status <> 'CANCELLED' AND o.payment_status IN ('PAID','PARTIALLY_REFUNDED','REFUNDED')`;
    const canProfit = hasPerm(ctx, 'reports.profit');
    return this.db.tenant(tenantId, async (db) => {
      const totals = await one<Record<string, number>>(
        db,
        `SELECT count(*)::int AS orders, coalesce(sum(o.gross),0)::bigint AS gross, coalesce(sum(o.discount),0)::bigint AS discount,
                coalesce(sum(o.vat),0)::bigint AS vat, coalesce(sum(o.total),0)::bigint AS sales, coalesce(sum(o.revenue),0)::bigint AS revenue,
                coalesce(sum(o.refunded_total),0)::bigint AS refunds,
                coalesce(sum(o.cost) FILTER (WHERE o.cost_complete),0)::bigint AS "knownCost",
                coalesce(sum(o.revenue) FILTER (WHERE o.cost_complete),0)::bigint AS "revenueWithKnownCost",
                count(*) FILTER (WHERE o.cost_complete)::int AS "ordersWithKnownCost"
         FROM orders o WHERE ${where}`,
        [...params],
      );
      const refundsVat = await one<{ vat: number; amount: number }>(
        db,
        `SELECT coalesce(sum(r.vat),0)::bigint AS vat, coalesce(sum(r.amount),0)::bigint AS amount FROM order_refunds r JOIN orders o ON o.id=r.order_id
         WHERE o.tenant_id=$1 AND o.business_date BETWEEN $2 AND $3 AND ($4::uuid IS NULL OR o.branch_id=$4) AND ($5::uuid[] IS NULL OR o.branch_id = ANY($5::uuid[]))`,
        [...params],
      );
      const byPayment = await many(
        db,
        `SELECT p.method, count(DISTINCT o.id)::int AS orders, coalesce(sum(p.amount),0)::bigint AS amount
         FROM order_payments p JOIN orders o ON o.id=p.order_id WHERE ${where} AND p.status IN ('PAID','PARTIALLY_REFUNDED','REFUNDED') GROUP BY p.method ORDER BY amount DESC`,
        [...params],
      );
      const byChannel = await many(db, `SELECT o.channel, count(*)::int AS orders, coalesce(sum(o.total),0)::bigint AS sales FROM orders o WHERE ${where} GROUP BY o.channel ORDER BY sales DESC`, [...params]);
      const byHour = await many(
        db,
        `SELECT extract(hour FROM o.created_at AT TIME ZONE 'Asia/Riyadh')::int AS hour, count(*)::int AS orders, coalesce(sum(o.total),0)::bigint AS sales
         FROM orders o WHERE ${where} GROUP BY 1 ORDER BY 1`,
        [...params],
      );
      const byDay = await many(db, `SELECT o.business_date AS day, count(*)::int AS orders, coalesce(sum(o.total),0)::bigint AS sales FROM orders o WHERE ${where} GROUP BY 1 ORDER BY 1`, [...params]);
      const byBranch = await many(
        db,
        `SELECT b.id AS "branchId", b.name_ar AS "branchName", count(*)::int AS orders, coalesce(sum(o.total),0)::bigint AS sales
         FROM orders o JOIN branches b ON b.id=o.branch_id WHERE ${where} GROUP BY b.id ORDER BY sales DESC`,
        [...params],
      );
      const topProducts = await many(
        db,
        `SELECT i.product_id AS "productId", i.name_ar AS "nameAr", sum(i.quantity - i.refunded_qty)::numeric AS quantity, coalesce(sum(i.total),0)::bigint AS sales
               ${canProfit ? ', sum(i.cost) FILTER (WHERE i.cost IS NOT NULL)::bigint AS cost, bool_and(i.cost IS NOT NULL) AS "costComplete"' : ''}
         FROM order_items i JOIN orders o ON o.id=i.order_id WHERE ${where} GROUP BY i.product_id, i.name_ar ORDER BY sales DESC LIMIT 20`,
        [...params],
      );
      const commissions = await one<{ amount: number; orders: number }>(
        db,
        `SELECT coalesce(sum(m.amount),0)::bigint AS amount, count(*)::int AS orders FROM merchant_commissions m JOIN orders o ON o.id=m.order_id WHERE ${where}`,
        [...params],
      );
      const netSales = totals.sales! - refundsVat.amount;
      const profit = canProfit
        ? {
            knownCost: totals.knownCost,
            revenueWithKnownCost: totals.revenueWithKnownCost,
            grossProfitOnKnown: totals.revenueWithKnownCost! - totals.knownCost!,
            costCoveragePct: totals.orders ? Math.round((totals.ordersWithKnownCost! * 100) / totals.orders) : null,
          }
        : null;
      return {
        range: { from: q.from, to: q.to, branchId: q.branchId ?? null },
        totals: {
          orders: totals.orders,
          gross: totals.gross,
          discount: totals.discount,
          vat: totals.vat! - refundsVat.vat,
          sales: totals.sales,
          refunds: refundsVat.amount,
          netSales,
          averageTicket: totals.orders ? Math.round(totals.sales! / totals.orders) : 0,
        },
        profit,
        platformCommissions: commissions,
        byPayment,
        byChannel,
        byHour,
        byDay,
        byBranch,
        topProducts,
      };
    });
  }

  async inventory(ctx: AuthContext, branchId?: string) {
    const tenantId = tenantOf(ctx);
    if (branchId) assertBranchAccess(ctx, branchId);
    return this.db.tenant(tenantId, async (db) => {
      const items = await many<{ id: string; nameAr: string; unit: string; onHand: number; minLevel: number; costPerUnit: number | null; consumed7d: number }>(
        db,
        `SELECT i.id, i.name_ar AS "nameAr", i.unit, i.min_level AS "minLevel", i.cost_per_unit AS "costPerUnit",
                coalesce((SELECT sum(sl.quantity) FROM stock_levels sl JOIN warehouses w ON w.id=sl.warehouse_id WHERE sl.item_id=i.id AND ($2::uuid IS NULL OR w.branch_id=$2)),0) AS "onHand",
                coalesce((SELECT -sum(m.quantity) FROM stock_movements m JOIN warehouses w ON w.id=m.warehouse_id
                          WHERE m.item_id=i.id AND m.kind='SALE' AND m.created_at > now() - interval '7 days' AND ($2::uuid IS NULL OR w.branch_id=$2)),0) AS "consumed7d"
         FROM inventory_items i WHERE i.tenant_id=$1 AND i.active ORDER BY i.name_ar`,
        [tenantId, branchId ?? null],
      );
      return items.map((i) => ({
        ...i,
        value: i.costPerUnit != null ? Math.round(Math.max(0, i.onHand) * i.costPerUnit) : null,
        low: i.onHand <= i.minLevel,
        daysLeft: i.consumed7d > 0 ? Math.floor(i.onHand / (i.consumed7d / 7)) : null,
      }));
    });
  }

  // ─────────────── المحاسبة ───────────────

  async trialBalance(ctx: AuthContext, q: { from: string; to: string }) {
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const rows = await many<{ code: string; nameAr: string; nameEn: string; type: string; debit: number; credit: number }>(
        db,
        `SELECT a.code, a.name_ar AS "nameAr", a.name_en AS "nameEn", a.type,
                coalesce(sum(l.debit) FILTER (WHERE e.entry_date BETWEEN $2 AND $3),0)::bigint AS debit,
                coalesce(sum(l.credit) FILTER (WHERE e.entry_date BETWEEN $2 AND $3),0)::bigint AS credit
         FROM accounts a LEFT JOIN journal_lines l ON l.account_id=a.id LEFT JOIN journal_entries e ON e.id=l.entry_id
         WHERE a.tenant_id=$1 GROUP BY a.id ORDER BY a.code`,
        [tenantId, q.from, q.to],
      );
      const totalDebit = rows.reduce((s, r) => s + r.debit, 0);
      const totalCredit = rows.reduce((s, r) => s + r.credit, 0);
      return { accounts: rows.filter((r) => r.debit || r.credit), totalDebit, totalCredit, balanced: totalDebit === totalCredit };
    });
  }

  async incomeStatement(ctx: AuthContext, q: { from: string; to: string; branchId?: string }) {
    const tenantId = tenantOf(ctx);
    if (q.branchId) assertBranchAccess(ctx, q.branchId);
    return this.db.tenant(tenantId, async (db) => {
      const rows = await many<{ code: string; nameAr: string; type: string; net: number }>(
        db,
        `SELECT a.code, a.name_ar AS "nameAr", a.type,
                coalesce(sum(CASE WHEN a.type IN ('REVENUE') THEN l.credit - l.debit ELSE l.debit - l.credit END),0)::bigint AS net
         FROM accounts a JOIN journal_lines l ON l.account_id=a.id JOIN journal_entries e ON e.id=l.entry_id
         WHERE a.tenant_id=$1 AND e.entry_date BETWEEN $2 AND $3 AND ($4::uuid IS NULL OR l.branch_id=$4) AND a.type IN ('REVENUE','CONTRA_REVENUE','EXPENSE')
         GROUP BY a.id ORDER BY a.code`,
        [tenantId, q.from, q.to, q.branchId ?? null],
      );
      const revenue = rows.filter((r) => r.type === 'REVENUE').reduce((s, r) => s + r.net, 0);
      const returns = rows.filter((r) => r.type === 'CONTRA_REVENUE').reduce((s, r) => s + r.net, 0);
      const cogs = rows.filter((r) => r.code.startsWith('5')).reduce((s, r) => s + r.net, 0);
      const opex = rows.filter((r) => r.type === 'EXPENSE' && !r.code.startsWith('5')).reduce((s, r) => s + r.net, 0);
      const netRevenue = revenue - returns;
      return { lines: rows, revenue, returns, netRevenue, cogs, grossProfit: netRevenue - cogs, operatingExpenses: opex, netProfit: netRevenue - cogs - opex };
    });
  }

  async journal(ctx: AuthContext, q: { from: string; to: string; page: number; pageSize: number }) {
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const entries = await many(
        db,
        `SELECT e.id, e.entry_no AS "entryNo", e.entry_date AS "entryDate", e.source_type AS "sourceType", e.source_id AS "sourceId", e.purpose, e.memo, e.created_at AS "createdAt",
                (SELECT json_agg(json_build_object('code', a.code, 'nameAr', a.name_ar, 'debit', l.debit, 'credit', l.credit) ORDER BY l.id) FROM journal_lines l JOIN accounts a ON a.id=l.account_id WHERE l.entry_id=e.id) AS lines
         FROM journal_entries e WHERE e.tenant_id=$1 AND e.entry_date BETWEEN $2 AND $3 ORDER BY e.entry_no DESC LIMIT $4 OFFSET $5`,
        [tenantId, q.from, q.to, q.pageSize, (q.page - 1) * q.pageSize],
      );
      return { items: entries, page: q.page, pageSize: q.pageSize };
    });
  }

  async dashboard(ctx: AuthContext, today: string) {
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const t = await one<Record<string, unknown>>(
        db,
        `SELECT t.name_ar AS "nameAr", t.status, t.business_type_code AS "businessType", t.vat_registered AS "vatRegistered", t.vat_rate_bp AS "vatRateBp",
                s.status AS "subscriptionStatus", s.ends_at AS "subscriptionEndsAt", s.grace_ends_at AS "graceEndsAt", pv.plan_code AS "planCode"
         FROM tenants t LEFT JOIN subscriptions s ON s.tenant_id=t.id AND s.status NOT IN ('CANCELLED','RETENTION_EXPIRED') LEFT JOIN plan_versions pv ON pv.id=s.plan_version_id
         WHERE t.id=$1`,
        [tenantId],
      );
      const branches = await many(db, `SELECT id, code, name_ar AS "nameAr", is_main AS "isMain" FROM branches WHERE tenant_id=$1 AND status='ACTIVE' AND ($2::uuid[] IS NULL OR id = ANY($2::uuid[])) ORDER BY is_main DESC, code`, [tenantId, ctx.membership?.branchIds ?? null]);
      const todayStats = hasPerm(ctx, 'reports.sales')
        ? await one(
            db,
            `SELECT count(*)::int AS orders, coalesce(sum(total),0)::bigint AS sales, coalesce(sum(refunded_total),0)::bigint AS refunds,
                    count(*) FILTER (WHERE status IN ('CONFIRMED','PREPARING','READY'))::int AS open
             FROM orders WHERE tenant_id=$1 AND business_date=$2 AND status <> 'CANCELLED' AND payment_status <> 'UNPAID' AND ($3::uuid[] IS NULL OR branch_id = ANY($3::uuid[]))`,
            [tenantId, today, ctx.membership?.branchIds ?? null],
          )
        : null;
      const lowStock = hasPerm(ctx, 'inventory.view')
        ? (
            await one<{ n: number }>(
              db,
              `SELECT count(*)::int AS n FROM inventory_items i WHERE i.tenant_id=$1 AND i.active AND i.min_level > 0
               AND coalesce((SELECT sum(quantity) FROM stock_levels sl WHERE sl.item_id=i.id),0) <= i.min_level`,
              [tenantId],
            )
          ).n
        : null;
      return { tenant: t, branches, today: todayStats, lowStockCount: lowStock };
    });
  }
}
