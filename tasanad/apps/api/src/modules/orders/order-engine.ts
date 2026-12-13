/**
 * محرك الطلبات المشترك بين الكاشير والمتجر الإلكتروني:
 * - التسعير من قاعدة البيانات فقط (لا يُقبل أي سعر من الواجهة).
 * - حساب الضريبة والخصومات بالهللات.
 * - خصم المخزون حسب الوصفات بمفاتيح فريدة (لا خصم مكرر).
 * - القيود المحاسبية والفاتورة وسلسلة التجزئة.
 * كل الدوال تعمل داخل معاملة المنشأة (RLS).
 */
import { createHash } from 'node:crypto';
import {
  cogsPosting,
  computeOrderTotals,
  consumptionForLine,
  hasModule,
  q3,
  salePosting,
  zatcaQrBase64,
  type ComputedTotals,
  type MerchantTaxProfile,
  type ModifierConsumption,
  type OrderDiscountInput,
  type PaymentMethod,
  type ProductRecipeSpec,
} from '@tasanad/domain';
import { many, maybe, one, type Db } from '../../db/db.service.js';
import { Errors } from '../../common/errors.js';
import { randomToken } from '../../common/crypto.js';
import { postJournal, riyadhDate } from '../accounting/ledger.js';

export interface TenantProfile {
  id: string;
  nameAr: string;
  nameEn: string | null;
  businessTypeCode: string;
  vatNumber: string | null;
  commercialRegistration: string | null;
  tax: MerchantTaxProfile;
  status: string;
}

export async function loadTenantProfile(db: Db, tenantId: string): Promise<TenantProfile> {
  const t = await maybe<{
    id: string;
    name_ar: string;
    name_en: string | null;
    business_type_code: string;
    vat_registered: boolean;
    vat_number: string | null;
    prices_include_vat: boolean;
    vat_rate_bp: number;
    commercial_registration: string | null;
    status: string;
  }>(db, `SELECT id, name_ar, name_en, business_type_code, vat_registered, vat_number, prices_include_vat, vat_rate_bp, commercial_registration, status FROM tenants WHERE id=$1`, [tenantId]);
  if (!t) throw Errors.notFound('tenant');
  return {
    id: t.id,
    nameAr: t.name_ar,
    nameEn: t.name_en,
    businessTypeCode: t.business_type_code,
    vatNumber: t.vat_number,
    commercialRegistration: t.commercial_registration,
    tax: { vatRegistered: t.vat_registered, pricesIncludeVat: t.prices_include_vat, rateBp: t.vat_rate_bp },
    status: t.status,
  };
}

export interface BranchRow {
  id: string;
  code: string;
  name_ar: string;
  city: string | null;
  address: string | null;
  status: string;
}

export async function loadBranch(db: Db, tenantId: string, branchId: string): Promise<BranchRow> {
  const b = await maybe<BranchRow>(db, `SELECT id, code, name_ar, city, address, status FROM branches WHERE tenant_id=$1 AND id=$2`, [tenantId, branchId]);
  if (!b) throw Errors.notFound('branch');
  if (b.status !== 'ACTIVE') throw Errors.conflict('BRANCH_INACTIVE', 'الفرع موقوف', 'Branch is inactive');
  return b;
}

// ─────────────── التسعير من الخادم ───────────────

export interface LineRequest {
  lineId: string;
  productId: string;
  variantId?: string | null;
  quantity: number;
  modifierOptionIds?: string[];
  lineDiscount?: number;
  notes?: string | null;
}

export interface PricedLine {
  req: LineRequest;
  product: {
    id: string;
    name_ar: string;
    name_en: string | null;
    kind: 'SIMPLE' | 'RECIPE' | 'STOCKED' | 'SERVICE';
    cost: number | null;
    sold_by_weight: boolean;
    inventory_item_id: string | null;
  };
  variant: { id: string; name_ar: string; price_delta: number } | null;
  unitPrice: number;
  modifiers: { id: string; groupId: string; nameAr: string; nameEn: string | null; priceDelta: number; consumption: ModifierConsumption }[];
}

export async function priceLines(db: Db, tenantId: string, branchId: string, lines: readonly LineRequest[]): Promise<PricedLine[]> {
  if (lines.length === 0) throw Errors.badRequest('EMPTY_ORDER', 'السلة فاضية', 'The order has no items');
  if (lines.length > 200) throw Errors.badRequest('TOO_MANY_LINES', 'عدد الأصناف كبير', 'Too many lines');
  const ids = new Set(lines.map((l) => l.lineId));
  if (ids.size !== lines.length) throw Errors.badRequest('DUPLICATE_LINE', 'تكرار في أسطر الطلب', 'Duplicate line ids');

  const productIds = [...new Set(lines.map((l) => l.productId))];
  const products = await many<PricedLine['product'] & { price: number; active: boolean; price_override: number | null; available: boolean | null }>(
    db,
    `SELECT p.id, p.name_ar, p.name_en, p.kind, p.price, p.cost, p.sold_by_weight, p.inventory_item_id, p.active,
            bp.price_override, bp.available
     FROM products p LEFT JOIN branch_products bp ON bp.product_id=p.id AND bp.branch_id=$2
     WHERE p.tenant_id=$1 AND p.id = ANY($3::uuid[])`,
    [tenantId, branchId, productIds],
  );
  const pmap = new Map(products.map((p) => [p.id, p]));

  const variantIds = lines.map((l) => l.variantId).filter((v): v is string => !!v);
  const variants = variantIds.length
    ? await many<{ id: string; product_id: string; name_ar: string; price_delta: number; active: boolean }>(
        db,
        `SELECT id, product_id, name_ar, price_delta, active FROM product_variants WHERE tenant_id=$1 AND id = ANY($2::uuid[])`,
        [tenantId, variantIds],
      )
    : [];
  const vmap = new Map(variants.map((v) => [v.id, v]));

  const optionIds = [...new Set(lines.flatMap((l) => l.modifierOptionIds ?? []))];
  const options = optionIds.length
    ? await many<{ id: string; group_id: string; name_ar: string; name_en: string | null; price_delta: number; consumption: ModifierConsumption; active: boolean }>(
        db,
        `SELECT id, group_id, name_ar, name_en, price_delta, consumption, active FROM modifier_options WHERE tenant_id=$1 AND id = ANY($2::uuid[])`,
        [tenantId, optionIds],
      )
    : [];
  const omap = new Map(options.map((o) => [o.id, o]));

  const groups = await many<{ product_id: string; group_id: string; min_select: number; max_select: number; name_ar: string }>(
    db,
    `SELECT pmg.product_id, g.id AS group_id, g.min_select, g.max_select, g.name_ar
     FROM product_modifier_groups pmg JOIN modifier_groups g ON g.id=pmg.group_id
     WHERE pmg.tenant_id=$1 AND pmg.product_id = ANY($2::uuid[])`,
    [tenantId, productIds],
  );

  return lines.map((l) => {
    const p = pmap.get(l.productId);
    if (!p || !p.active || p.available === false) {
      throw Errors.conflict('PRODUCT_UNAVAILABLE', 'أحد الأصناف غير متوفر حاليًا', 'A product is not available', { productId: l.productId });
    }
    if (!p.sold_by_weight && !Number.isInteger(l.quantity)) {
      throw Errors.badRequest('INVALID_QUANTITY', 'الكمية لازم تكون عدد صحيح', 'Quantity must be a whole number', { lineId: l.lineId });
    }
    let variant: PricedLine['variant'] = null;
    if (l.variantId) {
      const v = vmap.get(l.variantId);
      if (!v || v.product_id !== p.id || !v.active) throw Errors.badRequest('INVALID_VARIANT', 'الحجم أو الخيار غير صحيح', 'Invalid variant', { lineId: l.lineId });
      variant = { id: v.id, name_ar: v.name_ar, price_delta: v.price_delta };
    }
    const allowedGroups = groups.filter((g) => g.product_id === p.id);
    const chosen = (l.modifierOptionIds ?? []).map((id) => {
      const o = omap.get(id);
      if (!o || !o.active || !allowedGroups.some((g) => g.group_id === o.group_id)) {
        throw Errors.badRequest('INVALID_MODIFIER', 'إضافة غير صحيحة لهذا الصنف', 'Invalid modifier for this product', { lineId: l.lineId, optionId: id });
      }
      return o;
    });
    if (new Set(chosen.map((c) => c.id)).size !== chosen.length) {
      throw Errors.badRequest('DUPLICATE_MODIFIER', 'تكرار في الإضافات', 'Duplicate modifier', { lineId: l.lineId });
    }
    for (const g of allowedGroups) {
      const n = chosen.filter((c) => c.group_id === g.group_id).length;
      if (n < g.min_select || n > g.max_select) {
        throw Errors.badRequest('MODIFIER_SELECTION', `اختيارات "${g.name_ar}" غير مكتملة`, `Invalid selection count for ${g.name_ar}`, {
          lineId: l.lineId,
          groupId: g.group_id,
          min: g.min_select,
          max: g.max_select,
        });
      }
    }
    const base = p.price_override ?? p.price;
    return {
      req: l,
      product: { id: p.id, name_ar: p.name_ar, name_en: p.name_en, kind: p.kind, cost: p.cost, sold_by_weight: p.sold_by_weight, inventory_item_id: p.inventory_item_id },
      variant,
      unitPrice: base + (variant?.price_delta ?? 0),
      modifiers: chosen.map((c) => ({ id: c.id, groupId: c.group_id, nameAr: c.name_ar, nameEn: c.name_en, priceDelta: c.price_delta, consumption: { ...c.consumption, optionId: c.id } })),
    };
  });
}

export function totalsFor(priced: readonly PricedLine[], tax: MerchantTaxProfile, discount?: OrderDiscountInput | null): ComputedTotals {
  const totals = computeOrderTotals(
    priced.map((p) => ({
      lineId: p.req.lineId,
      productId: p.product.id,
      variantId: p.variant?.id ?? null,
      nameAr: p.product.name_ar,
      unitPrice: p.unitPrice,
      quantity: p.req.quantity,
      modifiers: p.modifiers.map((m) => ({ optionId: m.id, nameAr: m.nameAr, priceDelta: m.priceDelta })),
      lineDiscount: p.req.lineDiscount ?? 0,
    })),
    tax,
    discount ?? null,
  );
  if (totals.total < 0) throw Errors.badRequest('NEGATIVE_TOTAL', 'إجمالي غير صحيح', 'Invalid total');
  return totals;
}

// ─────────────── الاستهلاك والتكلفة ───────────────

export interface LineCost {
  lineId: string;
  consumption: Map<string, number>;
  /** تكلفة السطر بالهللات، أو null إذا كانت تكلفة أحد المكونات غير معروفة */
  cost: number | null;
  /** الجزء من التكلفة الذي يخرج من حساب المخزون (للقيد المحاسبي) */
  inventoryCost: number;
}

export async function consumptionAndCost(db: Db, tenantId: string, priced: readonly PricedLine[]): Promise<{ lines: LineCost[]; total: Map<string, number>; cost: number; costComplete: boolean; inventoryCost: number; itemCosts: Map<string, number | null> }> {
  const productIds = [...new Set(priced.filter((p) => p.product.kind === 'RECIPE').map((p) => p.product.id))];
  const recipeRows = productIds.length
    ? await many<{ product_id: string; variant_id: string | null; item_id: string; quantity: number }>(
        db,
        `SELECT r.product_id, r.variant_id, rl.item_id, rl.quantity FROM recipes r JOIN recipe_lines rl ON rl.recipe_id=r.id
         WHERE r.tenant_id=$1 AND r.product_id = ANY($2::uuid[])`,
        [tenantId, productIds],
      )
    : [];
  const recipes = new Map<string, ProductRecipeSpec>();
  for (const r of recipeRows) {
    const spec = recipes.get(r.product_id) ?? { base: [], variants: {} };
    if (r.variant_id) (spec.variants![r.variant_id] ??= []).push({ itemId: r.item_id, quantity: r.quantity });
    else spec.base.push({ itemId: r.item_id, quantity: r.quantity });
    recipes.set(r.product_id, spec);
  }

  const lineMaps = priced.map((p) => {
    if (p.product.kind === 'RECIPE') {
      return consumptionForLine({
        recipe: recipes.get(p.product.id) ?? null,
        variantId: p.variant?.id ?? null,
        quantity: p.req.quantity,
        modifiers: p.modifiers.map((m) => m.consumption),
      });
    }
    if (p.product.kind === 'STOCKED' && p.product.inventory_item_id) {
      const m = new Map<string, number>();
      m.set(p.product.inventory_item_id, q3(p.req.quantity));
      for (const mod of p.modifiers) for (const a of mod.consumption.adds ?? []) m.set(a.itemId, q3((m.get(a.itemId) ?? 0) + a.quantity * p.req.quantity));
      return m;
    }
    return new Map<string, number>();
  });

  const allItems = [...new Set(lineMaps.flatMap((m) => [...m.keys()]))];
  const items = allItems.length
    ? await many<{ id: string; unit: string; cost_per_unit: number | null }>(db, `SELECT id, unit, cost_per_unit FROM inventory_items WHERE tenant_id=$1 AND id = ANY($2::uuid[])`, [tenantId, allItems])
    : [];
  const itemCosts = new Map(items.map((i) => [i.id, i.cost_per_unit]));
  // المنتج المخزني المباع بالوزن (كجم) ومخزونه بالجرام
  for (let i = 0; i < priced.length; i++) {
    const p = priced[i]!;
    if (p.product.kind === 'STOCKED' && p.product.sold_by_weight && p.product.inventory_item_id) {
      const unit = items.find((it) => it.id === p.product.inventory_item_id)?.unit;
      if (unit === 'g' || unit === 'ml') {
        const m = lineMaps[i]!;
        m.set(p.product.inventory_item_id, q3(p.req.quantity * 1000));
      }
    }
  }

  let costComplete = true;
  let totalCost = 0;
  let inventoryCost = 0;
  const lines: LineCost[] = priced.map((p, i) => {
    const m = lineMaps[i]!;
    let cost: number | null;
    let inv = 0;
    if (m.size > 0) {
      let c = 0;
      let known = true;
      for (const [itemId, qty] of m) {
        const cpu = itemCosts.get(itemId);
        if (cpu === null || cpu === undefined) known = false;
        else c += qty * cpu;
      }
      inv = Math.round(c);
      cost = known ? Math.round(c) : null;
    } else if (p.product.kind === 'SERVICE') {
      cost = p.product.cost !== null ? Math.round(p.product.cost * p.req.quantity) : 0;
    } else {
      cost = p.product.cost !== null ? Math.round(p.product.cost * p.req.quantity) : null;
    }
    if (cost === null) costComplete = false;
    else totalCost += cost;
    inventoryCost += inv;
    return { lineId: p.req.lineId, consumption: m, cost, inventoryCost: inv };
  });
  const total = new Map<string, number>();
  for (const m of lineMaps) for (const [k, v] of m) total.set(k, q3((total.get(k) ?? 0) + v));
  return { lines, total, cost: totalCost, costComplete, inventoryCost, itemCosts };
}

// ─────────────── الحفظ ───────────────

export interface InsertOrderInput {
  id: string;
  tenantId: string;
  branch: BranchRow;
  channel: 'POS' | 'ONLINE_STORE' | 'APP' | 'KIOSK' | 'TABLE_QR';
  fulfillment: string;
  status: string;
  paymentStatus: string;
  customerId: string | null;
  shiftId: string | null;
  cashierUserId: string | null;
  deviceId: string | null;
  priced: readonly PricedLine[];
  totals: ComputedTotals;
  costs: { lines: LineCost[]; cost: number; costComplete: boolean };
  discountReason?: string | null;
  notes?: string | null;
  carInfo?: unknown;
  scheduledFor?: string | null;
  createdOffline?: boolean;
  clientCreatedAt?: Date | null;
  actorId: string | null;
}

export async function insertOrder(db: Db, o: InsertOrderInput): Promise<{ orderNo: string; dailySeq: number; businessDate: string; trackingToken: string }> {
  const businessDate = riyadhDate(o.clientCreatedAt ?? new Date());
  const seq = await one<{ v: number }>(db, `SELECT next_tenant_counter($1, $2) AS v`, [o.tenantId, `order:${o.branch.id}:${businessDate}`]);
  const dailySeq = seq.v;
  const orderNo = `${o.branch.code}-${businessDate.replaceAll('-', '').slice(2)}-${String(dailySeq).padStart(3, '0')}`;
  const trackingToken = randomToken(16);
  await db.query(
    `INSERT INTO orders (id, tenant_id, branch_id, order_no, business_date, daily_seq, channel, fulfillment, status, payment_status, customer_id, shift_id,
       cashier_user_id, device_id, gross, discount, vat, total, revenue, cost, cost_complete, discount_reason, notes, tracking_token, car_info, scheduled_for,
       created_offline, client_created_at, confirmed_at, completed_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,
       CASE WHEN $9 IN ('CONFIRMED','PREPARING','READY','COMPLETED') THEN now() END,
       CASE WHEN $9 = 'COMPLETED' THEN now() END)`,
    [
      o.id,
      o.tenantId,
      o.branch.id,
      orderNo,
      businessDate,
      dailySeq,
      o.channel,
      o.fulfillment,
      o.status,
      o.paymentStatus,
      o.customerId,
      o.shiftId,
      o.cashierUserId,
      o.deviceId,
      o.totals.gross,
      o.totals.discount,
      o.totals.vat,
      o.totals.total,
      o.totals.revenue,
      o.costs.costComplete ? o.costs.cost : null,
      o.costs.costComplete,
      o.discountReason ?? null,
      o.notes ?? null,
      trackingToken,
      o.carInfo ? JSON.stringify(o.carInfo) : null,
      o.scheduledFor ?? null,
      o.createdOffline ?? false,
      o.clientCreatedAt ?? null,
    ],
  );
  for (let i = 0; i < o.priced.length; i++) {
    const p = o.priced[i]!;
    const t = o.totals.lines[i]!;
    const c = o.costs.lines[i]!;
    const item = await one<{ id: string }>(
      db,
      `INSERT INTO order_items (tenant_id, order_id, line_no, product_id, variant_id, name_ar, name_en, variant_name_ar, quantity, unit_price, modifiers_total, gross, discount, vat, total, cost, notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING id`,
      [o.tenantId, o.id, i + 1, p.product.id, p.variant?.id ?? null, p.product.name_ar, p.product.name_en, p.variant?.name_ar ?? null, p.req.quantity, p.unitPrice, t.modifiersTotal, t.gross, t.discount, t.vat, t.total, c.cost, p.req.notes ?? null],
    );
    for (const m of p.modifiers) {
      await db.query(`INSERT INTO order_item_modifiers (tenant_id, order_item_id, option_id, name_ar, price_delta) VALUES ($1,$2,$3,$4,$5)`, [o.tenantId, item.id, m.id, m.nameAr, m.priceDelta]);
    }
  }
  await db.query(`INSERT INTO order_events (tenant_id, order_id, type, to_status, actor_id, data) VALUES ($1,$2,'CREATED',$3,$4,$5)`, [
    o.tenantId,
    o.id,
    o.status,
    o.actorId,
    JSON.stringify({ channel: o.channel, total: o.totals.total, offline: o.createdOffline ?? false }),
  ]);
  return { orderNo, dailySeq, businessDate, trackingToken };
}

/** خصم المخزون من المستودع الافتراضي للفرع. المفتاح الفريد يمنع الخصم المكرر. */
export async function deductStock(db: Db, tenantId: string, branchId: string, orderId: string, consumption: Map<string, number>, itemCosts: Map<string, number | null>, userId: string | null): Promise<number> {
  if (consumption.size === 0) return 0;
  const wh = await maybe<{ id: string }>(db, `SELECT id FROM warehouses WHERE tenant_id=$1 AND branch_id=$2 AND is_default`, [tenantId, branchId]);
  if (!wh) throw Errors.conflict('NO_WAREHOUSE', 'ما فيه مستودع للفرع', 'Branch has no default warehouse');
  let applied = 0;
  for (const [itemId, qty] of consumption) {
    if (qty <= 0) continue;
    const r = await db.query(
      `INSERT INTO stock_movements (tenant_id, warehouse_id, item_id, quantity, kind, unit_cost, source_type, source_id, idempotency_key, created_by)
       VALUES ($1,$2,$3,$4,'SALE',$5,'ORDER',$6,$7,$8) ON CONFLICT (tenant_id, idempotency_key) DO NOTHING`,
      [tenantId, wh.id, itemId, -qty, itemCosts.get(itemId) ?? null, orderId, `sale:${orderId}:${itemId}`, userId],
    );
    applied += r.rowCount ?? 0;
  }
  return applied;
}

/** يسجل قيد البيع وقيد التكلفة. */
export async function postSale(db: Db, args: { tenantId: string; branchId: string; orderId: string; businessDate: string; total: number; vat: number; payments: { method: PaymentMethod; amount: number }[]; inventoryCost: number; userId: string | null; orderNo: string }) {
  if (args.total > 0) {
    await postJournal(db, {
      tenantId: args.tenantId,
      branchId: args.branchId,
      entryDate: args.businessDate,
      sourceType: 'ORDER',
      sourceId: args.orderId,
      purpose: 'SALE',
      memo: `بيع ${args.orderNo}`,
      lines: salePosting({ total: args.total, vat: args.vat, payments: args.payments }),
      userId: args.userId,
    });
  }
  if (args.inventoryCost > 0) {
    await postJournal(db, {
      tenantId: args.tenantId,
      branchId: args.branchId,
      entryDate: args.businessDate,
      sourceType: 'ORDER',
      sourceId: args.orderId,
      purpose: 'COGS',
      memo: `تكلفة ${args.orderNo}`,
      lines: cogsPosting(args.inventoryCost),
      userId: args.userId,
    });
  }
}

// ─────────────── الفاتورة ───────────────

export interface InvoiceLine {
  nameAr: string;
  quantity: number;
  unitPrice: number;
  discount: number;
  vat: number;
  total: number;
}

/**
 * إصدار فاتورة ضريبية مبسطة (للمنشأة المسجلة في الضريبة) أو إيصال (غير مسجلة).
 * العداد متسلسل بدون فجوات لكل منشأة، وكل فاتورة تحمل تجزئة السابقة (سلسلة داخلية).
 * ملاحظة: الربط مع منصة فاتورة (المرحلة الثانية) غير منفذ — الحالة NOT_SUBMITTED.
 */
export async function issueInvoice(
  db: Db,
  args: {
    tenant: TenantProfile;
    branch: BranchRow;
    orderId: string | null;
    kind?: 'CREDIT_NOTE';
    relatedInvoiceId?: string | null;
    lines: InvoiceLine[];
    subtotal: number;
    discount: number;
    vat: number;
    total: number;
    buyer?: unknown;
    issuedAt?: Date;
  },
): Promise<{ id: string; invoiceNo: string; kind: string; qrTlv: string | null; hash: string; counter: number }> {
  const vatInvoice = args.tenant.tax.vatRegistered && !!args.tenant.vatNumber;
  const kind = args.kind ?? (vatInvoice ? 'SIMPLIFIED' : 'RECEIPT');
  const issuedAt = args.issuedAt ?? new Date();
  const c = await one<{ v: number }>(db, `SELECT next_tenant_counter($1,'invoice') AS v`, [args.tenant.id]);
  const prev = await maybe<{ hash: string }>(db, `SELECT hash FROM invoices WHERE tenant_id=$1 AND counter=$2`, [args.tenant.id, c.v - 1]);
  const prefix = kind === 'CREDIT_NOTE' ? 'CRN' : kind === 'RECEIPT' ? 'RCP' : 'INV';
  const invoiceNo = `${prefix}-${String(c.v).padStart(6, '0')}`;
  const seller = {
    nameAr: args.tenant.nameAr,
    nameEn: args.tenant.nameEn,
    vatNumber: vatInvoice ? args.tenant.vatNumber : null,
    commercialRegistration: args.tenant.commercialRegistration,
    branch: { nameAr: args.branch.name_ar, city: args.branch.city, address: args.branch.address },
  };
  const qr =
    vatInvoice && kind !== 'RECEIPT'
      ? zatcaQrBase64({ sellerName: args.tenant.nameAr, vatNumber: args.tenant.vatNumber!, timestamp: issuedAt, total: args.total, vat: args.vat })
      : null;
  const canonical = JSON.stringify({ invoiceNo, counter: c.v, kind, issuedAt: issuedAt.toISOString(), seller, lines: args.lines, total: args.total, vat: args.vat, previous: prev?.hash ?? null });
  const hash = createHash('sha256').update(canonical).digest('base64');
  const row = await one<{ id: string }>(
    db,
    `INSERT INTO invoices (tenant_id, branch_id, order_id, kind, invoice_no, counter, previous_hash, hash, qr_tlv, seller, buyer, lines, subtotal, discount, vat, total, related_invoice_id, zatca_status, issued_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) RETURNING id`,
    [
      args.tenant.id,
      args.branch.id,
      args.orderId,
      kind,
      invoiceNo,
      c.v,
      prev?.hash ?? null,
      hash,
      qr,
      JSON.stringify(seller),
      args.buyer ? JSON.stringify(args.buyer) : null,
      JSON.stringify(args.lines),
      args.subtotal,
      args.discount,
      args.vat,
      args.total,
      args.relatedInvoiceId ?? null,
      vatInvoice ? 'NOT_SUBMITTED' : 'NOT_APPLICABLE',
      issuedAt,
    ],
  );
  return { id: row.id, invoiceNo, kind, qrTlv: qr, hash, counter: c.v };
}

export function invoiceLinesFor(priced: readonly PricedLine[], totals: ComputedTotals): InvoiceLine[] {
  return priced.map((p, i) => {
    const t = totals.lines[i]!;
    const name = p.variant ? `${p.product.name_ar} (${p.variant.name_ar})` : p.product.name_ar;
    const mods = p.modifiers.length ? ` + ${p.modifiers.map((m) => m.nameAr).join('، ')}` : '';
    return { nameAr: name + mods, quantity: p.req.quantity, unitPrice: p.unitPrice + t.modifiersTotal, discount: t.discount, vat: t.vat, total: t.total };
  });
}

// ─────────────── المطبخ والعملاء ───────────────

export function needsKitchen(businessTypeCode: string, fulfillment: string): boolean {
  return hasModule(businessTypeCode, 'kitchenDisplay') && fulfillment !== 'SERVICE';
}

export async function createKitchenTicket(db: Db, tenantId: string, branchId: string, orderId: string, priced: readonly PricedLine[]): Promise<void> {
  const items = priced
    .filter((p) => p.product.kind !== 'SERVICE')
    .map((p) => ({ nameAr: p.product.name_ar, variantAr: p.variant?.name_ar ?? null, quantity: p.req.quantity, modifiers: p.modifiers.map((m) => m.nameAr), notes: p.req.notes ?? null }));
  if (!items.length) return;
  await db.query(
    `INSERT INTO kitchen_tickets (tenant_id, branch_id, order_id, station, items) VALUES ($1,$2,$3,'MAIN',$4) ON CONFLICT (order_id, station) DO NOTHING`,
    [tenantId, branchId, orderId, JSON.stringify(items)],
  );
}

export async function upsertCustomer(db: Db, tenantId: string, c: { phone: string | null; name?: string | null; marketingConsent?: boolean }): Promise<string | null> {
  if (!c.phone) return null;
  const row = await one<{ id: string }>(
    db,
    `INSERT INTO customers (tenant_id, phone, name, marketing_consent, consent_at) VALUES ($1,$2,$3,$4, CASE WHEN $4 THEN now() END)
     ON CONFLICT (tenant_id, phone) DO UPDATE SET name = coalesce(customers.name, EXCLUDED.name),
       marketing_consent = customers.marketing_consent OR EXCLUDED.marketing_consent,
       consent_at = CASE WHEN EXCLUDED.marketing_consent AND NOT customers.marketing_consent THEN now() ELSE customers.consent_at END
     RETURNING id`,
    [tenantId, c.phone, c.name ?? null, c.marketingConsent ?? false],
  );
  return row.id;
}

export async function bumpCustomerStats(db: Db, customerId: string | null, total: number): Promise<void> {
  if (!customerId) return;
  await db.query(`UPDATE customers SET order_count = order_count + 1, total_spent = total_spent + $2, last_order_at = now() WHERE id=$1`, [customerId, total]);
}

/** يعيد بناء أسطر الطلب المحفوظ (للطلبات التي تُعتمد لاحقًا عند الدفع) بالأسعار المحفوظة وقت الطلب. */
export async function pricedFromOrder(db: Db, tenantId: string, orderId: string): Promise<{ priced: PricedLine[]; stored: { gross: number; discount: number; vat: number; total: number; modifiersTotal: number }[] }> {
  const items = await many<{
    id: string;
    product_id: string;
    variant_id: string | null;
    variant_name_ar: string | null;
    quantity: number;
    unit_price: number;
    modifiers_total: number;
    gross: number;
    discount: number;
    vat: number;
    total: number;
    notes: string | null;
    name_ar: string;
    name_en: string | null;
    kind: PricedLine['product']['kind'];
    cost: number | null;
    sold_by_weight: boolean;
    inventory_item_id: string | null;
  }>(
    db,
    `SELECT i.id, i.product_id, i.variant_id, i.variant_name_ar, i.quantity, i.unit_price, i.modifiers_total, i.gross, i.discount, i.vat, i.total, i.notes,
            i.name_ar, i.name_en, p.kind, p.cost, p.sold_by_weight, p.inventory_item_id
     FROM order_items i JOIN products p ON p.id=i.product_id WHERE i.tenant_id=$1 AND i.order_id=$2 ORDER BY i.line_no`,
    [tenantId, orderId],
  );
  const mods = await many<{ order_item_id: string; option_id: string; group_id: string; name_ar: string; name_en: string | null; price_delta: number; consumption: ModifierConsumption }>(
    db,
    `SELECT m.order_item_id, m.option_id, o.group_id, m.name_ar, o.name_en, m.price_delta, o.consumption
     FROM order_item_modifiers m JOIN order_items i ON i.id=m.order_item_id JOIN modifier_options o ON o.id=m.option_id WHERE i.order_id=$1`,
    [orderId],
  );
  const priced: PricedLine[] = items.map((i) => ({
    req: { lineId: i.id, productId: i.product_id, variantId: i.variant_id, quantity: i.quantity, notes: i.notes },
    product: { id: i.product_id, name_ar: i.name_ar, name_en: i.name_en, kind: i.kind, cost: i.cost, sold_by_weight: i.sold_by_weight, inventory_item_id: i.inventory_item_id },
    variant: i.variant_id ? { id: i.variant_id, name_ar: i.variant_name_ar ?? '', price_delta: 0 } : null,
    unitPrice: i.unit_price,
    modifiers: mods
      .filter((m) => m.order_item_id === i.id)
      .map((m) => ({ id: m.option_id, groupId: m.group_id, nameAr: m.name_ar, nameEn: m.name_en, priceDelta: m.price_delta, consumption: { ...m.consumption, optionId: m.option_id } })),
  }));
  return { priced, stored: items.map((i) => ({ gross: i.gross, discount: i.discount, vat: i.vat, total: i.total, modifiersTotal: i.modifiers_total })) };
}
