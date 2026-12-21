import { Injectable } from '@nestjs/common';
import { compareOffers, pricePerBaseUnit, supplierScore, type ReceiptQuality } from '@tasanad/domain';
import { DbService, isUniqueViolation, many, maybe, one, type Db } from '../../db/db.service.js';
import { Errors } from '../../common/errors.js';
import { audit } from '../../common/audit.js';
import { tenantOf, type AuthContext } from '../../common/auth-context.js';
import { searchPatterns } from '../../common/search.js';
import { riyadhDate } from '../accounting/ledger.js';
import { canViewPurchasing, normalizeSupplierPhone } from './spend-policy.js';
import { supplierLedgers, supplierPosition } from './supplier-ledger.js';

export interface SupplierInput {
  nameAr: string;
  nameEn?: string | null;
  contactName?: string | null;
  phone?: string | null;
  email?: string | null;
  vatNumber?: string | null;
  crNumber?: string | null;
  city?: string | null;
  address?: string | null;
  paymentTermsDays?: number;
  status?: 'ACTIVE' | 'INACTIVE';
  notes?: string | null;
}

export interface SupplierItemInput {
  itemId: string;
  packLabel: string;
  packSize: number;
  unitPrice: number;
  leadTimeDays?: number | null;
  supplierSku?: string | null;
  preferred?: boolean;
  active?: boolean;
}

const SUPPLIER_COLUMNS = `s.id, s.name_ar AS "nameAr", s.name_en AS "nameEn", s.contact_name AS "contactName", s.phone, s.email,
  s.vat_number AS "vatNumber", s.vat_registered AS "vatRegistered", s.cr_number AS "crNumber", s.city, s.address,
  s.payment_terms_days AS "paymentTermsDays", s.status, s.notes, s.created_at AS "createdAt"`;

function assertView(ctx: AuthContext) {
  if (!canViewPurchasing(ctx)) throw Errors.forbidden('purchasing.view');
}

@Injectable()
export class SuppliersService {
  constructor(private readonly db: DbService) {}

  // ─────────────── الموردون ───────────────

  async list(ctx: AuthContext, q: { search?: string; status?: 'ACTIVE' | 'INACTIVE'; page: number; pageSize: number }) {
    assertView(ctx);
    const tenantId = tenantOf(ctx);
    const s = searchPatterns(q.search);
    return this.db.tenant(tenantId, async (db) => {
      const rows = await many<{ id: string } & Record<string, unknown>>(
        db,
        `SELECT ${SUPPLIER_COLUMNS}, count(*) OVER()::int AS "totalCount",
                (SELECT count(*)::int FROM supplier_items si WHERE si.supplier_id=s.id AND si.active) AS "itemCount",
                (SELECT max(r.received_on) FROM purchase_receipts r WHERE r.supplier_id=s.id) AS "lastReceiptOn"
         FROM suppliers s
         WHERE s.tenant_id=$1 AND ($2::text IS NULL OR s.status=$2)
           AND ($3::text IS NULL OR s.name_ar ILIKE $3 OR s.name_en ILIKE $3 OR s.contact_name ILIKE $3 OR ($4::text IS NOT NULL AND s.phone LIKE $4))
         ORDER BY s.status, s.name_ar LIMIT $5 OFFSET $6`,
        [tenantId, q.status ?? null, s.text, s.phone, q.pageSize, (q.page - 1) * q.pageSize],
      );
      const ledgers = await supplierLedgers(db, tenantId, rows.map((r) => r.id));
      const today = riyadhDate();
      const total = (rows[0]?.totalCount as number | undefined) ?? 0;
      return {
        total,
        items: rows.map(({ totalCount: _t, ...r }) => {
          const p = supplierPosition(ledgers.get(r.id), today);
          return { ...r, balance: p.balance, overdue: p.aging.overdue };
        }),
      };
    });
  }

  async create(ctx: AuthContext, input: SupplierInput) {
    const tenantId = tenantOf(ctx);
    const values = this.clean(input);
    return this.db.tenant(tenantId, async (db) => {
      try {
        await db.query('SAVEPOINT supplier_insert');
        const s = await one<{ id: string }>(
          db,
          `INSERT INTO suppliers (tenant_id, name_ar, name_en, contact_name, phone, email, vat_number, cr_number, city, address, payment_terms_days, status, notes, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
          [tenantId, values.nameAr, values.nameEn, values.contactName, values.phone, values.email, values.vatNumber, values.crNumber, values.city, values.address, values.paymentTermsDays, values.status, values.notes, ctx.userId],
        );
        await audit(db, ctx, { tenantId, action: 'supplier.created', entityType: 'supplier', entityId: s.id, after: values });
        return this.detail(db, tenantId, s.id);
      } catch (e) {
        if (isUniqueViolation(e)) {
          await db.query('ROLLBACK TO SAVEPOINT supplier_insert');
          throw Errors.conflict('SUPPLIER_EXISTS', 'فيه مورد مسجل بنفس الاسم', 'A supplier with this name already exists');
        }
        throw e;
      }
    });
  }

  async update(ctx: AuthContext, id: string, input: SupplierInput) {
    const tenantId = tenantOf(ctx);
    const values = this.clean(input);
    return this.db.tenant(tenantId, async (db) => {
      const before = await maybe(db, `SELECT ${SUPPLIER_COLUMNS} FROM suppliers s WHERE s.tenant_id=$1 AND s.id=$2 FOR UPDATE`, [tenantId, id]);
      if (!before) throw Errors.notFound('supplier');
      try {
        await db.query('SAVEPOINT supplier_update');
        await db.query(
          `UPDATE suppliers SET name_ar=$3, name_en=$4, contact_name=$5, phone=$6, email=$7, vat_number=$8, cr_number=$9, city=$10, address=$11,
                  payment_terms_days=$12, status=$13, notes=$14 WHERE tenant_id=$1 AND id=$2`,
          [tenantId, id, values.nameAr, values.nameEn, values.contactName, values.phone, values.email, values.vatNumber, values.crNumber, values.city, values.address, values.paymentTermsDays, values.status, values.notes],
        );
      } catch (e) {
        if (isUniqueViolation(e)) {
          await db.query('ROLLBACK TO SAVEPOINT supplier_update');
          throw Errors.conflict('SUPPLIER_EXISTS', 'فيه مورد مسجل بنفس الاسم', 'A supplier with this name already exists');
        }
        throw e;
      }
      await audit(db, ctx, { tenantId, action: 'supplier.updated', entityType: 'supplier', entityId: id, before, after: values });
      return this.detail(db, tenantId, id);
    });
  }

  async get(ctx: AuthContext, id: string) {
    assertView(ctx);
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, (db) => this.detail(db, tenantId, id));
  }

  private clean(input: SupplierInput) {
    let phone: string | null = null;
    if (input.phone) {
      phone = normalizeSupplierPhone(input.phone);
      if (!phone) throw Errors.badRequest('INVALID_PHONE', 'رقم الجوال أو الهاتف غير صحيح', 'Invalid phone number');
    }
    const vat = input.vatNumber?.replace(/\s/g, '') || null;
    if (vat && !/^3\d{13}3$/.test(vat)) throw Errors.badRequest('INVALID_VAT_NUMBER', 'الرقم الضريبي لازم يكون ١٥ رقم يبدأ وينتهي بـ ٣', 'VAT number must be 15 digits starting and ending with 3');
    const cr = input.crNumber?.replace(/\s/g, '') || null;
    if (cr && !/^\d{10}$/.test(cr)) throw Errors.badRequest('INVALID_CR', 'رقم السجل التجاري لازم يكون ١٠ أرقام', 'Commercial registration must be 10 digits');
    return {
      nameAr: input.nameAr.trim(),
      nameEn: input.nameEn?.trim() || null,
      contactName: input.contactName?.trim() || null,
      phone,
      email: input.email?.trim().toLowerCase() || null,
      vatNumber: vat,
      crNumber: cr,
      city: input.city?.trim() || null,
      address: input.address?.trim() || null,
      paymentTermsDays: input.paymentTermsDays ?? 0,
      status: input.status ?? 'ACTIVE',
      notes: input.notes?.trim() || null,
    };
  }

  async detail(db: Db, tenantId: string, id: string) {
    const supplier = await maybe<Record<string, unknown>>(db, `SELECT ${SUPPLIER_COLUMNS} FROM suppliers s WHERE s.tenant_id=$1 AND s.id=$2`, [tenantId, id]);
    if (!supplier) throw Errors.notFound('supplier');
    const items = await many<{ unitPrice: number; packSize: number } & Record<string, unknown>>(
      db,
      `SELECT si.id, si.item_id AS "itemId", ii.name_ar AS "itemNameAr", ii.name_en AS "itemNameEn", ii.unit, si.supplier_sku AS "supplierSku",
              si.pack_label AS "packLabel", si.pack_size AS "packSize", si.unit_price AS "unitPrice", si.lead_time_days AS "leadTimeDays",
              si.preferred, si.active, si.price_updated_at AS "priceUpdatedAt",
              (SELECT count(*)::int FROM supplier_item_prices p WHERE p.supplier_item_id=si.id) AS "priceChanges"
       FROM supplier_items si JOIN inventory_items ii ON ii.id=si.item_id
       WHERE si.tenant_id=$1 AND si.supplier_id=$2 ORDER BY si.active DESC, ii.name_ar`,
      [tenantId, id],
    );
    const score = supplierScore(await this.receiptQuality(db, tenantId, id));
    const ledger = (await supplierLedgers(db, tenantId, [id])).get(id);
    const position = supplierPosition(ledger, riyadhDate());
    const orders = await many(
      db,
      `SELECT po.id, po.po_no AS "poNo", po.status, po.total, po.expected_date AS "expectedDate", po.created_at AS "createdAt", b.name_ar AS "branchName"
       FROM purchase_orders po JOIN branches b ON b.id=po.branch_id WHERE po.tenant_id=$1 AND po.supplier_id=$2 ORDER BY po.created_at DESC LIMIT 10`,
      [tenantId, id],
    );
    return {
      ...supplier,
      items: items.map((i) => ({ ...i, pricePerUnit: pricePerBaseUnit(i.unitPrice, i.packSize) })),
      score,
      balance: position.balance,
      aging: position.aging,
      totals: { received: ledger?.received ?? 0, payableExpenses: ledger?.payableExpenses ?? 0, returned: ledger?.returned ?? 0, paid: ledger?.paid ?? 0 },
      recentOrders: orders,
    };
  }

  private async receiptQuality(db: Db, tenantId: string, supplierId: string): Promise<ReceiptQuality[]> {
    const rows = await many<{ on_time: boolean | null; quality_rating: number | null; accepted: number; rejected: number }>(
      db,
      `SELECT r.on_time, r.quality_rating, coalesce(sum(l.line_subtotal),0)::bigint AS accepted,
              coalesce(sum(round(l.rejected_quantity * l.unit_price)),0)::bigint AS rejected
       FROM purchase_receipts r JOIN purchase_receipt_lines l ON l.receipt_id=r.id
       WHERE r.tenant_id=$1 AND r.supplier_id=$2 GROUP BY r.id`,
      [tenantId, supplierId],
    );
    return rows.map((r) => ({ onTime: r.on_time, qualityRating: r.quality_rating, acceptedValue: r.accepted, rejectedValue: r.rejected }));
  }

  // ─────────────── أصناف المورد وسجل الأسعار ───────────────

  async upsertItem(ctx: AuthContext, supplierId: string, input: SupplierItemInput) {
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const supplier = await maybe(db, `SELECT 1 FROM suppliers WHERE tenant_id=$1 AND id=$2`, [tenantId, supplierId]);
      if (!supplier) throw Errors.notFound('supplier');
      const item = await maybe(db, `SELECT 1 FROM inventory_items WHERE tenant_id=$1 AND id=$2`, [tenantId, input.itemId]);
      if (!item) throw Errors.notFound('inventory item');
      if (input.preferred) {
        await db.query(`UPDATE supplier_items SET preferred=false WHERE tenant_id=$1 AND item_id=$2 AND supplier_id<>$3 AND preferred`, [tenantId, input.itemId, supplierId]);
      }
      const existing = await maybe<{ id: string; unit_price: number; pack_size: number }>(
        db,
        `SELECT id, unit_price, pack_size FROM supplier_items WHERE tenant_id=$1 AND supplier_id=$2 AND item_id=$3 FOR UPDATE`,
        [tenantId, supplierId, input.itemId],
      );
      let id: string;
      let priceChanged: boolean;
      if (existing) {
        id = existing.id;
        priceChanged = existing.unit_price !== input.unitPrice || existing.pack_size !== input.packSize;
        await db.query(
          `UPDATE supplier_items SET pack_label=$2, pack_size=$3, unit_price=$4, lead_time_days=$5, supplier_sku=$6, preferred=$7, active=$8,
                  price_updated_at = CASE WHEN $9 THEN now() ELSE price_updated_at END WHERE id=$1`,
          [id, input.packLabel.trim(), input.packSize, input.unitPrice, input.leadTimeDays ?? null, input.supplierSku?.trim() || null, input.preferred ?? false, input.active ?? true, priceChanged],
        );
      } else {
        priceChanged = true;
        id = (
          await one<{ id: string }>(
            db,
            `INSERT INTO supplier_items (tenant_id, supplier_id, item_id, pack_label, pack_size, unit_price, lead_time_days, supplier_sku, preferred, active)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
            [tenantId, supplierId, input.itemId, input.packLabel.trim(), input.packSize, input.unitPrice, input.leadTimeDays ?? null, input.supplierSku?.trim() || null, input.preferred ?? false, input.active ?? true],
          )
        ).id;
      }
      if (priceChanged) {
        await db.query(`INSERT INTO supplier_item_prices (tenant_id, supplier_item_id, unit_price, pack_size, source, recorded_by) VALUES ($1,$2,$3,$4,'MANUAL',$5)`, [
          tenantId,
          id,
          input.unitPrice,
          input.packSize,
          ctx.userId,
        ]);
      }
      await audit(db, ctx, { tenantId, action: existing ? 'supplier.item_updated' : 'supplier.item_added', entityType: 'supplier', entityId: supplierId, after: { itemId: input.itemId, unitPrice: input.unitPrice, packSize: input.packSize } });
      return this.detail(db, tenantId, supplierId);
    });
  }

  async itemPrices(ctx: AuthContext, supplierItemId: string) {
    assertView(ctx);
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const si = await maybe<Record<string, unknown>>(
        db,
        `SELECT si.id, si.supplier_id AS "supplierId", s.name_ar AS "supplierName", ii.name_ar AS "itemNameAr", ii.unit, si.pack_label AS "packLabel"
         FROM supplier_items si JOIN suppliers s ON s.id=si.supplier_id JOIN inventory_items ii ON ii.id=si.item_id WHERE si.tenant_id=$1 AND si.id=$2`,
        [tenantId, supplierItemId],
      );
      if (!si) throw Errors.notFound('supplier item');
      const history = await many<{ unitPrice: number; packSize: number } & Record<string, unknown>>(
        db,
        `SELECT p.unit_price AS "unitPrice", p.pack_size AS "packSize", p.source, p.recorded_at AS "recordedAt", u.full_name AS "recordedBy"
         FROM supplier_item_prices p LEFT JOIN users u ON u.id=p.recorded_by WHERE p.supplier_item_id=$1 ORDER BY p.recorded_at DESC LIMIT 200`,
        [supplierItemId],
      );
      return { ...si, history: history.map((h) => ({ ...h, pricePerUnit: pricePerBaseUnit(h.unitPrice, h.packSize) })) };
    });
  }

  /** مقارنة الموردين لصنف: السعر لكل وحدة مخزون، مدة التوريد، الالتزام بالمواعيد والجودة، وآخر سعر شراء فعلي. */
  async compare(ctx: AuthContext, itemId: string) {
    assertView(ctx);
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const item = await maybe<Record<string, unknown>>(db, `SELECT id, name_ar AS "nameAr", name_en AS "nameEn", unit, cost_per_unit AS "costPerUnit" FROM inventory_items WHERE tenant_id=$1 AND id=$2`, [tenantId, itemId]);
      if (!item) throw Errors.notFound('inventory item');
      const offers = await many<{ supplierItemId: string; supplierId: string; unitPrice: number; packSize: number } & Record<string, unknown>>(
        db,
        `SELECT si.id AS "supplierItemId", si.supplier_id AS "supplierId", s.name_ar AS "supplierName", s.status AS "supplierStatus", si.pack_label AS "packLabel",
                si.pack_size AS "packSize", si.unit_price AS "unitPrice", si.lead_time_days AS "leadTimeDays", si.preferred, si.price_updated_at AS "priceUpdatedAt",
                (SELECT json_build_object('unitPrice', l.unit_price, 'packSize', l.pack_size, 'receivedOn', r.received_on)
                   FROM purchase_receipt_lines l JOIN purchase_receipts r ON r.id=l.receipt_id
                  WHERE r.supplier_id=si.supplier_id AND l.item_id=si.item_id AND l.quantity > 0 ORDER BY r.created_at DESC LIMIT 1) AS "lastPurchase"
         FROM supplier_items si JOIN suppliers s ON s.id=si.supplier_id
         WHERE si.tenant_id=$1 AND si.item_id=$2 AND si.active`,
        [tenantId, itemId],
      );
      const ranked = compareOffers(offers);
      const scores = new Map<string, ReturnType<typeof supplierScore>>();
      for (const o of ranked) if (!scores.has(o.supplierId)) scores.set(o.supplierId, supplierScore(await this.receiptQuality(db, tenantId, o.supplierId)));
      return { item, offers: ranked.map((o) => ({ ...o, score: scores.get(o.supplierId) })) };
    });
  }

  // ─────────────── كشف حساب المورد ───────────────

  async statement(ctx: AuthContext, supplierId: string) {
    assertView(ctx);
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const s = await maybe<{ id: string; name_ar: string }>(db, `SELECT id, name_ar FROM suppliers WHERE tenant_id=$1 AND id=$2`, [tenantId, supplierId]);
      if (!s) throw Errors.notFound('supplier');
      const rows = await many<{ kind: string; id: string; no: number; date: string; at: Date; debit: number; credit: number; ref: string | null; due_date: string | null }>(
        db,
        `SELECT 'RECEIPT' AS kind, r.id, r.receipt_no AS no, r.received_on AS date, r.created_at AS at, 0::bigint AS debit, r.total AS credit,
                coalesce(i.invoice_no, r.delivery_ref) AS ref, r.due_date
           FROM purchase_receipts r LEFT JOIN supplier_invoices i ON i.id=r.invoice_id WHERE r.tenant_id=$1 AND r.supplier_id=$2 AND r.total > 0
         UNION ALL
         SELECT 'EXPENSE', e.id, e.expense_no, e.expense_date, e.created_at, 0, e.amount, e.description, e.due_date
           FROM expenses e WHERE e.tenant_id=$1 AND e.supplier_id=$2 AND e.payment_method='PAYABLE' AND e.status='APPROVED'
         UNION ALL
         SELECT 'RETURN', t.id, t.return_no, t.returned_on, t.created_at, t.total, 0, t.reason, NULL
           FROM supplier_returns t WHERE t.tenant_id=$1 AND t.supplier_id=$2
         UNION ALL
         SELECT 'PAYMENT', p.id, p.payment_no, p.paid_on, p.created_at, p.amount, 0, p.reference, NULL
           FROM supplier_payments p WHERE p.tenant_id=$1 AND p.supplier_id=$2
         ORDER BY date, at`,
        [tenantId, supplierId],
      );
      // من وجهة نظر المنشأة: المستلم دائن على المورد (يزيد المستحق له)، والدفعة والمرتجع مدين (ينقصه)
      let balance = 0;
      const entries = rows.map((r) => {
        balance += r.credit - r.debit;
        return { kind: r.kind, id: r.id, no: r.no, date: r.date, debit: r.debit, credit: r.credit, ref: r.ref, dueDate: r.due_date, balance };
      });
      const position = supplierPosition((await supplierLedgers(db, tenantId, [supplierId])).get(supplierId), riyadhDate());
      const outstanding = new Map(position.allocated.map((d) => [d.id, d.outstanding]));
      return {
        supplier: { id: s.id, nameAr: s.name_ar },
        entries: entries.map((e) => (e.kind === 'RECEIPT' || e.kind === 'EXPENSE' ? { ...e, outstanding: outstanding.get(e.id) ?? 0 } : e)),
        balance: position.balance,
        aging: position.aging,
      };
    });
  }
}
