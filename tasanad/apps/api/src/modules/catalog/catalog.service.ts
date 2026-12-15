import { Injectable } from '@nestjs/common';
import { ACCOUNTS, capacityFor, wastePosting, type JournalLineDraft, type RecipeLine } from '@tasanad/domain';
import { DbService, many, maybe, one, type Db } from '../../db/db.service.js';
import { Errors } from '../../common/errors.js';
import { audit, emitEvent } from '../../common/audit.js';
import { assertBranchAccess, tenantOf, type AuthContext } from '../../common/auth-context.js';
import { postJournal, riyadhDate } from '../accounting/ledger.js';

export interface ProductInput {
  categoryId?: string | null;
  nameAr: string;
  nameEn?: string | null;
  descriptionAr?: string | null;
  kind: 'SIMPLE' | 'RECIPE' | 'STOCKED' | 'SERVICE';
  price: number;
  cost?: number | null;
  soldByWeight?: boolean;
  sku?: string | null;
  barcode?: string | null;
  inventoryItemId?: string | null;
  durationMinutes?: number | null;
  active?: boolean;
  sort?: number;
  variants?: { id?: string; nameAr: string; nameEn?: string | null; priceDelta: number; sku?: string | null; barcode?: string | null; active?: boolean }[];
  modifierGroupIds?: string[];
}

export interface StockAdjustmentInput {
  id: string;
  branchId: string;
  itemId: string;
  kind: 'OPENING' | 'PURCHASE' | 'ADJUSTMENT' | 'COUNT' | 'WASTE';
  /** للعدّ الفعلي: الكمية الموجودة فعلًا. لغيره: الكمية المضافة (موجبة) أو المخصومة (سالبة) */
  quantity: number;
  unitCost?: number | null;
  note?: string | null;
}

@Injectable()
export class CatalogService {
  constructor(private readonly db: DbService) {}

  // ─────────────── التصنيفات ───────────────

  async categories(ctx: AuthContext) {
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, (db) => many(db, `SELECT id, name_ar AS "nameAr", name_en AS "nameEn", sort, active FROM categories WHERE tenant_id=$1 ORDER BY sort, name_ar`, [tenantId]));
  }

  async saveCategory(ctx: AuthContext, id: string | null, input: { nameAr: string; nameEn?: string | null; sort?: number; active?: boolean }) {
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const row = id
        ? await maybe(db, `UPDATE categories SET name_ar=$3, name_en=$4, sort=$5, active=$6 WHERE tenant_id=$1 AND id=$2 RETURNING id`, [tenantId, id, input.nameAr, input.nameEn ?? null, input.sort ?? 0, input.active ?? true])
        : await one(db, `INSERT INTO categories (tenant_id, name_ar, name_en, sort, active) VALUES ($1,$2,$3,$4,$5) RETURNING id`, [tenantId, input.nameAr, input.nameEn ?? null, input.sort ?? 0, input.active ?? true]);
      if (!row) throw Errors.notFound('category');
      await emitEvent(db, { tenantId, topic: 'catalog.changed' });
      return row;
    });
  }

  // ─────────────── المنتجات ───────────────

  async products(ctx: AuthContext, q: { search?: string; categoryId?: string; includeInactive?: boolean }) {
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, (db) =>
      many(
        db,
        `SELECT p.id, p.category_id AS "categoryId", c.name_ar AS "categoryName", p.name_ar AS "nameAr", p.name_en AS "nameEn", p.kind, p.price, p.cost,
                p.sold_by_weight AS "soldByWeight", p.sku, p.barcode, p.image_url AS "imageUrl", p.inventory_item_id AS "inventoryItemId", p.duration_minutes AS "durationMinutes",
                p.active, p.sort,
                EXISTS (SELECT 1 FROM recipes r WHERE r.product_id=p.id) AS "hasRecipe",
                (SELECT count(*)::int FROM product_variants v WHERE v.product_id=p.id AND v.active) AS "variantCount"
         FROM products p LEFT JOIN categories c ON c.id=p.category_id
         WHERE p.tenant_id=$1 AND ($2::boolean OR p.active) AND ($3::uuid IS NULL OR p.category_id=$3)
           AND ($4::text IS NULL OR p.name_ar ILIKE $4 OR p.name_en ILIKE $4 OR p.sku ILIKE $4 OR p.barcode = $5)
         ORDER BY c.sort NULLS LAST, p.sort, p.name_ar LIMIT 1000`,
        [tenantId, q.includeInactive ?? false, q.categoryId ?? null, q.search ? `%${q.search}%` : null, q.search ?? null],
      ),
    );
  }

  async product(ctx: AuthContext, id: string) {
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, (db) => this.loadProduct(db, tenantId, id));
  }

  private async loadProduct(db: Db, tenantId: string, id: string) {
    const p = await maybe(
      db,
      `SELECT id, category_id AS "categoryId", name_ar AS "nameAr", name_en AS "nameEn", description_ar AS "descriptionAr", kind, price, cost, sold_by_weight AS "soldByWeight",
              sku, barcode, image_url AS "imageUrl", inventory_item_id AS "inventoryItemId", duration_minutes AS "durationMinutes", active, sort, attributes
       FROM products WHERE tenant_id=$1 AND id=$2`,
      [tenantId, id],
    );
    if (!p) throw Errors.notFound('product');
    const variants = await many(db, `SELECT id, name_ar AS "nameAr", name_en AS "nameEn", price_delta AS "priceDelta", sku, barcode, active, sort FROM product_variants WHERE product_id=$1 ORDER BY sort, name_ar`, [id]);
    const modifierGroups = await many(db, `SELECT group_id AS id FROM product_modifier_groups WHERE product_id=$1 ORDER BY sort`, [id]);
    const recipes = await many(
      db,
      `SELECT r.id, r.variant_id AS "variantId", coalesce(json_agg(json_build_object('itemId', rl.item_id, 'quantity', rl.quantity, 'nameAr', ii.name_ar, 'unit', ii.unit, 'costPerUnit', ii.cost_per_unit)) FILTER (WHERE rl.id IS NOT NULL), '[]') AS lines
       FROM recipes r LEFT JOIN recipe_lines rl ON rl.recipe_id=r.id LEFT JOIN inventory_items ii ON ii.id=rl.item_id
       WHERE r.product_id=$1 GROUP BY r.id`,
      [id],
    );
    return { ...p, variants, modifierGroupIds: modifierGroups.map((g) => g.id), recipes };
  }

  async saveProduct(ctx: AuthContext, id: string | null, input: ProductInput) {
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const before = id
        ? await maybe<{
            price: number;
            category_id: string | null;
            name_en: string | null;
            description_ar: string | null;
            cost: number | null;
            sold_by_weight: boolean;
            sku: string | null;
            barcode: string | null;
            inventory_item_id: string | null;
            duration_minutes: number | null;
            active: boolean;
            sort: number;
          }>(
            db,
            `SELECT price, category_id, name_en, description_ar, cost, sold_by_weight, sku, barcode, inventory_item_id, duration_minutes, active, sort
             FROM products WHERE tenant_id=$1 AND id=$2 FOR UPDATE`,
            [tenantId, id],
          )
        : null;
      if (id && !before) throw Errors.notFound('product');
      // التعديل: الحقل غير المرسل يبقى كما هو (null المرسل صراحة يمسحه). بدون هذا تعديل السعر من اللوحة كان يمسح مدة الخدمة ويخرجها من الحجز.
      const orCurrent = <T>(v: T | undefined, cur: T, fallback: T): T => (v !== undefined ? v : before ? cur : fallback);
      const inventoryItemId = orCurrent(input.inventoryItemId, before?.inventory_item_id ?? null, null);
      if (input.kind === 'STOCKED' && !inventoryItemId) {
        throw Errors.badRequest('INVENTORY_ITEM_REQUIRED', 'المنتج المخزني يحتاج صنف مخزون', 'Stocked products need an inventory item');
      }
      const vals = [
        tenantId,
        orCurrent(input.categoryId, before?.category_id ?? null, null),
        input.nameAr,
        orCurrent(input.nameEn, before?.name_en ?? null, null),
        orCurrent(input.descriptionAr, before?.description_ar ?? null, null),
        input.kind,
        input.price,
        orCurrent(input.cost, before?.cost ?? null, null),
        orCurrent(input.soldByWeight, before?.sold_by_weight ?? false, false),
        input.sku !== undefined ? input.sku || null : (before?.sku ?? null),
        input.barcode !== undefined ? input.barcode || null : (before?.barcode ?? null),
        inventoryItemId,
        orCurrent(input.durationMinutes, before?.duration_minutes ?? null, null),
        orCurrent(input.active, before?.active ?? true, true),
        orCurrent(input.sort, before?.sort ?? 0, 0),
      ];
      const row = id
        ? await one<{ id: string }>(
            db,
            `UPDATE products SET category_id=$2, name_ar=$3, name_en=$4, description_ar=$5, kind=$6, price=$7, cost=$8, sold_by_weight=$9, sku=$10, barcode=$11,
               inventory_item_id=$12, duration_minutes=$13, active=$14, sort=$15 WHERE tenant_id=$1 AND id=$16 RETURNING id`,
            [...vals, id],
          )
        : await one<{ id: string }>(
            db,
            `INSERT INTO products (tenant_id, category_id, name_ar, name_en, description_ar, kind, price, cost, sold_by_weight, sku, barcode, inventory_item_id, duration_minutes, active, sort)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id`,
            vals,
          );
      if (input.variants) {
        const keep: string[] = [];
        for (let i = 0; i < input.variants.length; i++) {
          const v = input.variants[i]!;
          const r = v.id
            ? await maybe<{ id: string }>(db, `UPDATE product_variants SET name_ar=$3, name_en=$4, price_delta=$5, sku=$6, barcode=$7, active=$8, sort=$9 WHERE product_id=$1 AND id=$2 RETURNING id`, [row.id, v.id, v.nameAr, v.nameEn ?? null, v.priceDelta, v.sku ?? null, v.barcode ?? null, v.active ?? true, i])
            : await one<{ id: string }>(db, `INSERT INTO product_variants (tenant_id, product_id, name_ar, name_en, price_delta, sku, barcode, active, sort) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`, [tenantId, row.id, v.nameAr, v.nameEn ?? null, v.priceDelta, v.sku ?? null, v.barcode ?? null, v.active ?? true, i]);
          if (!r) throw Errors.badRequest('INVALID_VARIANT', 'حجم غير موجود', 'Unknown variant');
          keep.push(r.id);
        }
        // المتغيرات المحذوفة تُعطّل فقط (قد تكون مرتبطة بطلبات سابقة)
        await db.query(`UPDATE product_variants SET active=false WHERE product_id=$1 AND NOT (id = ANY($2::uuid[]))`, [row.id, keep]);
      }
      if (input.modifierGroupIds) {
        await db.query(`DELETE FROM product_modifier_groups WHERE product_id=$1`, [row.id]);
        for (let i = 0; i < input.modifierGroupIds.length; i++) {
          await db.query(`INSERT INTO product_modifier_groups (tenant_id, product_id, group_id, sort) VALUES ($1,$2,$3,$4)`, [tenantId, row.id, input.modifierGroupIds[i], i]);
        }
      }
      if (before && before.price !== input.price) {
        await audit(db, ctx, { tenantId, action: 'product.price_changed', entityType: 'product', entityId: row.id, before: { price: before.price }, after: { price: input.price } });
      }
      await emitEvent(db, { tenantId, topic: 'catalog.changed' });
      return this.loadProduct(db, tenantId, row.id);
    });
  }

  async setBranchAvailability(ctx: AuthContext, productId: string, branchId: string, input: { available: boolean; priceOverride?: number | null }) {
    const tenantId = tenantOf(ctx);
    assertBranchAccess(ctx, branchId);
    return this.db.tenant(tenantId, async (db) => {
      await db.query(
        `INSERT INTO branch_products (tenant_id, branch_id, product_id, available, price_override) VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (branch_id, product_id) DO UPDATE SET available=EXCLUDED.available, price_override=EXCLUDED.price_override`,
        [tenantId, branchId, productId, input.available, input.priceOverride ?? null],
      );
      await emitEvent(db, { tenantId, branchId, topic: 'catalog.changed' });
      return { ok: true };
    });
  }

  // ─────────────── الإضافات ───────────────

  async modifierGroups(ctx: AuthContext) {
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, (db) =>
      many(
        db,
        `SELECT g.id, g.name_ar AS "nameAr", g.name_en AS "nameEn", g.min_select AS "minSelect", g.max_select AS "maxSelect",
                coalesce(json_agg(json_build_object('id', o.id, 'nameAr', o.name_ar, 'nameEn', o.name_en, 'priceDelta', o.price_delta, 'consumption', o.consumption, 'active', o.active) ORDER BY o.sort) FILTER (WHERE o.id IS NOT NULL), '[]') AS options
         FROM modifier_groups g LEFT JOIN modifier_options o ON o.group_id=g.id WHERE g.tenant_id=$1 GROUP BY g.id ORDER BY g.name_ar`,
        [tenantId],
      ),
    );
  }

  async saveModifierGroup(
    ctx: AuthContext,
    id: string | null,
    input: { nameAr: string; nameEn?: string | null; minSelect: number; maxSelect: number; options: { id?: string; nameAr: string; nameEn?: string | null; priceDelta: number; consumption?: unknown; active?: boolean }[] },
  ) {
    const tenantId = tenantOf(ctx);
    if (input.maxSelect < input.minSelect) throw Errors.badRequest('INVALID_RANGE', 'الحد الأعلى أقل من الأدنى', 'max < min');
    return this.db.tenant(tenantId, async (db) => {
      const g = id
        ? await maybe<{ id: string }>(db, `UPDATE modifier_groups SET name_ar=$3, name_en=$4, min_select=$5, max_select=$6 WHERE tenant_id=$1 AND id=$2 RETURNING id`, [tenantId, id, input.nameAr, input.nameEn ?? null, input.minSelect, input.maxSelect])
        : await one<{ id: string }>(db, `INSERT INTO modifier_groups (tenant_id, name_ar, name_en, min_select, max_select) VALUES ($1,$2,$3,$4,$5) RETURNING id`, [tenantId, input.nameAr, input.nameEn ?? null, input.minSelect, input.maxSelect]);
      if (!g) throw Errors.notFound('modifier group');
      const keep: string[] = [];
      for (let i = 0; i < input.options.length; i++) {
        const o = input.options[i]!;
        const consumption = JSON.stringify(o.consumption ?? {});
        const r = o.id
          ? await maybe<{ id: string }>(db, `UPDATE modifier_options SET name_ar=$3, name_en=$4, price_delta=$5, consumption=$6, active=$7, sort=$8 WHERE group_id=$1 AND id=$2 RETURNING id`, [g.id, o.id, o.nameAr, o.nameEn ?? null, o.priceDelta, consumption, o.active ?? true, i])
          : await one<{ id: string }>(db, `INSERT INTO modifier_options (tenant_id, group_id, name_ar, name_en, price_delta, consumption, active, sort) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`, [tenantId, g.id, o.nameAr, o.nameEn ?? null, o.priceDelta, consumption, o.active ?? true, i]);
        if (!r) throw Errors.badRequest('INVALID_OPTION', 'خيار غير موجود', 'Unknown option');
        keep.push(r.id);
      }
      await db.query(`UPDATE modifier_options SET active=false WHERE group_id=$1 AND NOT (id = ANY($2::uuid[]))`, [g.id, keep]);
      await emitEvent(db, { tenantId, topic: 'catalog.changed' });
      return { id: g.id };
    });
  }

  // ─────────────── المخزون والوصفات ───────────────

  async inventoryItems(ctx: AuthContext, branchId?: string) {
    const tenantId = tenantOf(ctx);
    if (branchId) assertBranchAccess(ctx, branchId);
    return this.db.tenant(tenantId, (db) =>
      many(
        db,
        `SELECT i.id, i.name_ar AS "nameAr", i.name_en AS "nameEn", i.unit, i.cost_per_unit AS "costPerUnit", i.min_level AS "minLevel", i.sku, i.active,
                coalesce((SELECT sum(sl.quantity) FROM stock_levels sl JOIN warehouses w ON w.id=sl.warehouse_id
                          WHERE sl.item_id=i.id AND ($2::uuid IS NULL OR w.branch_id=$2)), 0) AS "onHand"
         FROM inventory_items i WHERE i.tenant_id=$1 ORDER BY i.name_ar`,
        [tenantId, branchId ?? null],
      ),
    );
  }

  async saveInventoryItem(ctx: AuthContext, id: string | null, input: { nameAr: string; nameEn?: string | null; unit: 'g' | 'ml' | 'pcs'; costPerUnit?: number | null; minLevel?: number; sku?: string | null; active?: boolean }) {
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const vals = [tenantId, input.nameAr, input.nameEn ?? null, input.unit, input.costPerUnit ?? null, input.minLevel ?? 0, input.sku ?? null, input.active ?? true];
      const r = id
        ? await maybe<{ id: string }>(db, `UPDATE inventory_items SET name_ar=$2, name_en=$3, unit=$4, cost_per_unit=$5, min_level=$6, sku=$7, active=$8 WHERE tenant_id=$1 AND id=$9 RETURNING id`, [...vals, id])
        : await one<{ id: string }>(db, `INSERT INTO inventory_items (tenant_id, name_ar, name_en, unit, cost_per_unit, min_level, sku, active) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`, vals);
      if (!r) throw Errors.notFound('inventory item');
      return r;
    });
  }

  async saveRecipe(ctx: AuthContext, productId: string, input: { variantId?: string | null; lines: RecipeLine[] }) {
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const p = await maybe<{ kind: string }>(db, `SELECT kind FROM products WHERE tenant_id=$1 AND id=$2`, [tenantId, productId]);
      if (!p) throw Errors.notFound('product');
      if (p.kind !== 'RECIPE') await db.query(`UPDATE products SET kind='RECIPE' WHERE id=$1`, [productId]);
      const r = await one<{ id: string }>(
        db,
        `INSERT INTO recipes (tenant_id, product_id, variant_id) VALUES ($1,$2,$3) ON CONFLICT (product_id, variant_id) DO UPDATE SET product_id=EXCLUDED.product_id RETURNING id`,
        [tenantId, productId, input.variantId ?? null],
      );
      await db.query(`DELETE FROM recipe_lines WHERE recipe_id=$1`, [r.id]);
      const merged = new Map<string, number>();
      for (const l of input.lines) merged.set(l.itemId, (merged.get(l.itemId) ?? 0) + l.quantity);
      for (const [itemId, qty] of merged) {
        await db.query(`INSERT INTO recipe_lines (tenant_id, recipe_id, item_id, quantity) VALUES ($1,$2,$3,$4)`, [tenantId, r.id, itemId, qty]);
      }
      await audit(db, ctx, { tenantId, action: 'recipe.saved', entityType: 'product', entityId: productId, after: { variantId: input.variantId ?? null, lines: input.lines } });
      return this.loadProduct(db, tenantId, productId);
    });
  }

  /** كم كوب/وحدة نقدر نحضّر من المخزون الحالي لكل منتج بوصفة في فرع معين. */
  async capacity(ctx: AuthContext, branchId: string) {
    const tenantId = tenantOf(ctx);
    assertBranchAccess(ctx, branchId);
    return this.db.tenant(tenantId, async (db) => {
      const stock = await many<{ item_id: string; quantity: number }>(
        db,
        `SELECT sl.item_id, sl.quantity FROM stock_levels sl JOIN warehouses w ON w.id=sl.warehouse_id WHERE sl.tenant_id=$1 AND w.branch_id=$2`,
        [tenantId, branchId],
      );
      const stockMap = new Map(stock.map((s) => [s.item_id, s.quantity]));
      const rows = await many<{ product_id: string; name_ar: string; item_id: string; quantity: number; item_name: string }>(
        db,
        `SELECT p.id AS product_id, p.name_ar, rl.item_id, rl.quantity, ii.name_ar AS item_name FROM products p
         JOIN recipes r ON r.product_id=p.id AND r.variant_id IS NULL JOIN recipe_lines rl ON rl.recipe_id=r.id JOIN inventory_items ii ON ii.id=rl.item_id
         WHERE p.tenant_id=$1 AND p.active ORDER BY p.name_ar`,
        [tenantId],
      );
      const byProduct = new Map<string, { nameAr: string; lines: RecipeLine[]; names: Map<string, string> }>();
      for (const r of rows) {
        const e = byProduct.get(r.product_id) ?? { nameAr: r.name_ar, lines: [] as RecipeLine[], names: new Map<string, string>() };
        e.lines.push({ itemId: r.item_id, quantity: r.quantity });
        e.names.set(r.item_id, r.item_name);
        byProduct.set(r.product_id, e);
      }
      return [...byProduct.entries()].map(([productId, e]) => {
        const c = capacityFor(e.lines, stockMap);
        return { productId, nameAr: e.nameAr, capacity: c.capacity, limitingItem: c.limitingItemId ? { id: c.limitingItemId, nameAr: e.names.get(c.limitingItemId) } : null };
      });
    });
  }

  /** حركة مخزون يدوية مع قيدها المحاسبي عند معرفة التكلفة. */
  async adjustStock(ctx: AuthContext, input: StockAdjustmentInput) {
    const tenantId = tenantOf(ctx);
    assertBranchAccess(ctx, input.branchId);
    return this.db.tenant(tenantId, async (db) => {
      const dup = await maybe(db, `SELECT 1 FROM stock_movements WHERE tenant_id=$1 AND idempotency_key=$2`, [tenantId, `manual:${input.id}`]);
      if (dup) return { duplicate: true };
      const wh = await maybe<{ id: string }>(db, `SELECT id FROM warehouses WHERE tenant_id=$1 AND branch_id=$2 AND is_default`, [tenantId, input.branchId]);
      if (!wh) throw Errors.conflict('NO_WAREHOUSE', 'ما فيه مستودع للفرع', 'Branch has no warehouse');
      const item = await maybe<{ id: string; cost_per_unit: number | null; name_ar: string }>(db, `SELECT id, cost_per_unit, name_ar FROM inventory_items WHERE tenant_id=$1 AND id=$2`, [tenantId, input.itemId]);
      if (!item) throw Errors.notFound('inventory item');
      const current = await maybe<{ quantity: number }>(db, `SELECT quantity FROM stock_levels WHERE warehouse_id=$1 AND item_id=$2 FOR UPDATE`, [wh.id, input.itemId]);
      let delta = input.quantity;
      if (input.kind === 'COUNT') delta = Math.round((input.quantity - (current?.quantity ?? 0)) * 1000) / 1000;
      if (input.kind === 'WASTE') delta = -Math.abs(input.quantity);
      if ((input.kind === 'OPENING' || input.kind === 'PURCHASE') && delta <= 0) throw Errors.badRequest('INVALID_QUANTITY', 'الكمية لازم تكون موجبة', 'Quantity must be positive');
      if (delta === 0) return { unchanged: true };
      const unitCost = input.unitCost ?? item.cost_per_unit;
      if ((input.kind === 'OPENING' || input.kind === 'PURCHASE') && input.unitCost != null) {
        // متوسط تكلفة مرجّح
        const onHand = Math.max(0, current?.quantity ?? 0);
        const oldCost = item.cost_per_unit ?? input.unitCost;
        const newCost = (onHand * oldCost + delta * input.unitCost) / (onHand + delta);
        await db.query(`UPDATE inventory_items SET cost_per_unit=$2 WHERE id=$1`, [item.id, Math.round(newCost * 1e6) / 1e6]);
      }
      await db.query(
        `INSERT INTO stock_movements (tenant_id, warehouse_id, item_id, quantity, kind, unit_cost, source_type, source_id, idempotency_key, note, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,'MANUAL',$7,$8,$9,$10)`,
        [tenantId, wh.id, item.id, delta, input.kind, unitCost, input.id, `manual:${input.id}`, input.note ?? null, ctx.userId],
      );
      if (unitCost != null) {
        const value = Math.round(Math.abs(delta) * unitCost);
        let lines: JournalLineDraft[] = [];
        if (input.kind === 'WASTE') lines = wastePosting(value);
        else if (input.kind === 'OPENING') lines = [{ accountCode: ACCOUNTS.INVENTORY, debit: value, credit: 0 }, { accountCode: ACCOUNTS.EQUITY, debit: 0, credit: value }];
        else if (input.kind === 'PURCHASE') lines = [{ accountCode: ACCOUNTS.INVENTORY, debit: value, credit: 0 }, { accountCode: ACCOUNTS.PAYABLE, debit: 0, credit: value }];
        else if (delta < 0) lines = wastePosting(value);
        else lines = [{ accountCode: ACCOUNTS.INVENTORY, debit: value, credit: 0 }, { accountCode: ACCOUNTS.WASTE, debit: 0, credit: value }];
        if (value > 0) {
          await postJournal(db, { tenantId, branchId: input.branchId, entryDate: riyadhDate(), sourceType: 'STOCK_ADJUSTMENT', sourceId: input.id, purpose: input.kind, memo: `${item.name_ar}: ${input.note ?? input.kind}`, lines, userId: ctx.userId });
        }
      }
      await audit(db, ctx, { tenantId, action: `stock.${input.kind.toLowerCase()}`, entityType: 'inventory_item', entityId: item.id, after: { delta, branchId: input.branchId, note: input.note } });
      const level = await one<{ quantity: number }>(db, `SELECT quantity FROM stock_levels WHERE warehouse_id=$1 AND item_id=$2`, [wh.id, item.id]);
      return { itemId: item.id, delta, onHand: level.quantity };
    });
  }

  async movements(ctx: AuthContext, itemId: string) {
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, (db) =>
      many(
        db,
        `SELECT m.id, m.quantity, m.kind, m.unit_cost AS "unitCost", m.source_type AS "sourceType", m.source_id AS "sourceId", m.note, m.created_at AS "createdAt", w.name_ar AS "warehouse"
         FROM stock_movements m JOIN warehouses w ON w.id=m.warehouse_id WHERE m.tenant_id=$1 AND m.item_id=$2 ORDER BY m.created_at DESC LIMIT 300`,
        [tenantId, itemId],
      ),
    );
  }

  // ─────────────── منيو الكاشير ───────────────

  async menu(db: Db, tenantId: string, branchId: string) {
    const categories = await many(db, `SELECT id, name_ar AS "nameAr", name_en AS "nameEn" FROM categories WHERE tenant_id=$1 AND active ORDER BY sort, name_ar`, [tenantId]);
    const products = await many(
      db,
      `SELECT p.id, p.category_id AS "categoryId", p.name_ar AS "nameAr", p.name_en AS "nameEn", p.description_ar AS "descriptionAr", p.kind,
              coalesce(bp.price_override, p.price) AS price, p.sold_by_weight AS "soldByWeight", p.sku, p.barcode, p.image_url AS "imageUrl", p.duration_minutes AS "durationMinutes",
              coalesce((SELECT json_agg(json_build_object('id', v.id, 'nameAr', v.name_ar, 'nameEn', v.name_en, 'priceDelta', v.price_delta, 'barcode', v.barcode) ORDER BY v.sort) FROM product_variants v WHERE v.product_id=p.id AND v.active), '[]') AS variants,
              coalesce((SELECT json_agg(pmg.group_id ORDER BY pmg.sort) FROM product_modifier_groups pmg WHERE pmg.product_id=p.id), '[]') AS "modifierGroupIds"
       FROM products p LEFT JOIN branch_products bp ON bp.product_id=p.id AND bp.branch_id=$2
       WHERE p.tenant_id=$1 AND p.active AND coalesce(bp.available, true)
       ORDER BY p.sort, p.name_ar`,
      [tenantId, branchId],
    );
    const modifierGroups = await many(
      db,
      `SELECT g.id, g.name_ar AS "nameAr", g.name_en AS "nameEn", g.min_select AS "minSelect", g.max_select AS "maxSelect",
              coalesce(json_agg(json_build_object('id', o.id, 'nameAr', o.name_ar, 'nameEn', o.name_en, 'priceDelta', o.price_delta) ORDER BY o.sort) FILTER (WHERE o.id IS NOT NULL AND o.active), '[]') AS options
       FROM modifier_groups g LEFT JOIN modifier_options o ON o.group_id=g.id WHERE g.tenant_id=$1 GROUP BY g.id`,
      [tenantId],
    );
    return { categories, products, modifierGroups };
  }

  async posMenu(ctx: AuthContext, branchId: string) {
    const tenantId = tenantOf(ctx);
    assertBranchAccess(ctx, branchId);
    return this.db.tenant(tenantId, async (db) => {
      const t = await one<{ name_ar: string; vat_registered: boolean; prices_include_vat: boolean; vat_rate_bp: number; business_type_code: string; brand: unknown }>(
        db,
        `SELECT name_ar, vat_registered, prices_include_vat, vat_rate_bp, business_type_code, brand FROM tenants WHERE id=$1`,
        [tenantId],
      );
      const branch = await one(db, `SELECT id, code, name_ar AS "nameAr" FROM branches WHERE tenant_id=$1 AND id=$2`, [tenantId, branchId]);
      return {
        tenant: { nameAr: t.name_ar, businessType: t.business_type_code, brand: t.brand, tax: { vatRegistered: t.vat_registered, pricesIncludeVat: t.prices_include_vat, rateBp: t.vat_rate_bp } },
        branch,
        ...(await this.menu(db, tenantId, branchId)),
      };
    });
  }
}
