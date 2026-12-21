/**
 * بذر البيانات:
 *   node dist/scripts/seed.js           → البيانات المرجعية فقط (أنواع الأنشطة، الباقات والأسعار الرسمية)
 *   node dist/scripts/seed.js --demo    → + منشآت تجريبية (مقهى سهم، صالون، متجر) — ممنوع في الإنتاج
 *   أضف --test لاستخدام قاعدة الاختبار
 *
 * كلمات المرور التجريبية عشوائية وتُطبع مرة واحدة فقط. لا توجد كلمات مرور ثابتة.
 */
import pg from 'pg';
import { randomBytes } from 'node:crypto';
import { BUSINESS_TYPES, DEFAULT_CHART, OFFICIAL_PLANS, businessType, floorMinute, riyadhDateOf, riyadhMidnight, type BusinessTypeTemplate } from '@tasanad/domain';
import { dailyArrivals, MinuteAggregator, SCENE_ENTRY_LINE, SCENE_QUEUE_ZONE, SyntheticScene, type MinuteBucket } from '@tasanad/vision';
import '../config.js';
import { hashPassword } from '../common/crypto.js';

const args = new Set(process.argv.slice(2));
const isTest = args.has('--test');
const withDemo = args.has('--demo');

if (withDemo && process.env.NODE_ENV === 'production') {
  console.error('ممنوع: البيانات التجريبية لا تُنقل للإنتاج.');
  process.exit(1);
}

const url = isTest ? process.env.TEST_DATABASE_URL_PLATFORM : process.env.DATABASE_URL_PLATFORM;
if (!url) throw new Error('DATABASE_URL_PLATFORM is not set (run pnpm db:setup)');

type Db = pg.PoolClient;

async function one<T>(db: Db, sql: string, params: unknown[] = []): Promise<T> {
  const r = await db.query(sql, params);
  if (!r.rows[0]) throw new Error(`no row: ${sql.slice(0, 60)}`);
  return r.rows[0] as T;
}

export async function seedReference(db: Db): Promise<void> {
  for (let i = 0; i < BUSINESS_TYPES.length; i++) {
    const t = BUSINESS_TYPES[i]!;
    await db.query(
      `INSERT INTO business_types (code, group_code, name_ar, name_en, template, sort) VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (code) DO UPDATE SET group_code=EXCLUDED.group_code, name_ar=EXCLUDED.name_ar, name_en=EXCLUDED.name_en, template=EXCLUDED.template, sort=EXCLUDED.sort`,
      [t.code, t.group, t.nameAr, t.nameEn, JSON.stringify(t), i],
    );
  }
  for (let i = 0; i < OFFICIAL_PLANS.length; i++) {
    const p = OFFICIAL_PLANS[i]!;
    await db.query(`INSERT INTO plans (code, name_ar, name_en, sort) VALUES ($1,$2,$3,$4) ON CONFLICT (code) DO UPDATE SET name_ar=EXCLUDED.name_ar, name_en=EXCLUDED.name_en, sort=EXCLUDED.sort`, [
      p.planCode,
      p.nameAr,
      p.nameEn,
      i,
    ]);
    // النسخة الأولى من الأسعار الرسمية. الأسعار التاريخية لا تُعدّل؛ أي تغيير = نسخة جديدة من لوحة المؤسس.
    await db.query(
      `INSERT INTO plan_versions (plan_code, version, annual_price, additional_branch_discount_bp, additional_branch_price, application_fee, camera_annual_price, is_highlighted, effective_from, change_note)
       VALUES ($1,1,$2,$3,$4,$5,$6,$7,'2026-01-01T00:00:00Z','الأسعار الرسمية عند الإطلاق') ON CONFLICT (plan_code, version) DO NOTHING`,
      [p.planCode, p.annualPrice, p.additionalBranchDiscountBp, Math.round((p.annualPrice * (10000 - p.additionalBranchDiscountBp)) / 10000), p.applicationFee, p.cameraAnnualPrice, p.isHighlighted ?? false],
    );
  }
}

// ─────────────── البيانات التجريبية ───────────────

interface DemoUser {
  fullName: string;
  email: string;
  phone: string;
}

const credentials: { tenant: string; role: string; email: string; phone: string; password: string }[] = [];

async function demoUser(db: Db, u: DemoUser): Promise<string> {
  const existing = await db.query(`SELECT id FROM users WHERE email=$1`, [u.email]);
  if (existing.rows[0]) return existing.rows[0].id as string;
  const password = `Demo-${randomBytes(9).toString('base64url')}9`;
  const row = await one<{ id: string }>(
    db,
    `INSERT INTO users (full_name, email, phone, password_hash, phone_verified_at, terms_accepted_at) VALUES ($1,$2,$3,$4,now(),now()) RETURNING id`,
    [u.fullName, u.email, u.phone, await hashPassword(password)],
  );
  credentials.push({ tenant: '', role: '', email: u.email, phone: u.phone, password });
  return row.id;
}

async function demoTenant(
  db: Db,
  input: { slug: string; nameAr: string; nameEn: string; type: string; owner: DemoUser; vatNumber: string | null; plan: 'LAUNCH' | 'GROWTH' | 'PIONEER'; cameras?: number; branches: { code: string; nameAr: string; district: string; lat: number; lng: number }[] },
): Promise<{ tenantId: string; ownerId: string; branchIds: string[] } | null> {
  const exists = await db.query(`SELECT id FROM tenants WHERE slug=$1`, [input.slug]);
  if (exists.rows[0]) {
    console.log(`• ${input.nameAr} موجود مسبقًا — تخطّي`);
    return null;
  }
  const ownerId = await demoUser(db, input.owner);
  const last = credentials.at(-1);
  if (last && last.email === input.owner.email) Object.assign(last, { tenant: input.nameAr, role: 'OWNER' });
  const t = await one<{ id: string }>(
    db,
    `INSERT INTO tenants (slug, name_ar, name_en, business_type_code, status, is_demo, owner_user_id, vat_registered, vat_number, prices_include_vat, contact, brand)
     VALUES ($1,$2,$3,$4,'ACTIVE',true,$5,$6,$7,true,$8,$9) RETURNING id`,
    [input.slug, input.nameAr, input.nameEn, input.type, ownerId, !!input.vatNumber, input.vatNumber, JSON.stringify({ city: 'الرياض' }), JSON.stringify({ primary: '#501D2D', secondary: '#FF692E' })],
  );
  await db.query(`INSERT INTO memberships (tenant_id, user_id, role) VALUES ($1,$2,'OWNER')`, [t.id, ownerId]);
  const pv = await one<{ id: string }>(db, `SELECT id FROM plan_versions WHERE plan_code=$1 ORDER BY version DESC LIMIT 1`, [input.plan]);
  const now = new Date();
  const ends = new Date(now);
  ends.setUTCFullYear(ends.getUTCFullYear() + 1);
  await db.query(
    `INSERT INTO subscriptions (tenant_id, plan_version_id, status, branch_count, camera_count, paid_at, starts_at, ends_at, grace_ends_at, retention_ends_at)
     VALUES ($1,$2,'ACTIVE',$3,$6,now(),$4,$5,$5::timestamptz + interval '15 days',$5::timestamptz + interval '105 days')`,
    [t.id, pv.id, input.branches.length, now, ends, input.cameras ?? 0],
  );
  for (const a of DEFAULT_CHART) {
    await db.query(`INSERT INTO accounts (tenant_id, code, name_ar, name_en, type, system) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`, [t.id, a.code, a.nameAr, a.nameEn, a.type, a.system]);
  }
  const branchIds: string[] = [];
  for (let i = 0; i < input.branches.length; i++) {
    const b = input.branches[i]!;
    const row = await one<{ id: string }>(
      db,
      `INSERT INTO branches (tenant_id, code, name_ar, city, district, lat, lng, is_main) VALUES ($1,$2,$3,'الرياض',$4,$5,$6,$7) RETURNING id`,
      [t.id, b.code, b.nameAr, b.district, b.lat, b.lng, i === 0],
    );
    branchIds.push(row.id);
    for (let d = 0; d < 7; d++) {
      await db.query(`INSERT INTO branch_hours (tenant_id, branch_id, weekday, opens_at, closes_at, closed) VALUES ($1,$2,$3,'07:00','23:00',false)`, [t.id, row.id, d]);
    }
    await db.query(`INSERT INTO warehouses (tenant_id, branch_id, name_ar, is_default) VALUES ($1,$2,$3,true)`, [t.id, row.id, `مستودع ${b.nameAr}`]);
  }
  return { tenantId: t.id, ownerId, branchIds };
}

async function categoriesFor(db: Db, tenantId: string, tpl: BusinessTypeTemplate): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  for (let i = 0; i < tpl.defaultCategoriesAr.length; i++) {
    const c = await one<{ id: string }>(db, `INSERT INTO categories (tenant_id, name_ar, sort) VALUES ($1,$2,$3) RETURNING id`, [tenantId, tpl.defaultCategoriesAr[i], i]);
    map.set(tpl.defaultCategoriesAr[i]!, c.id);
  }
  return map;
}

/** حركة افتتاحية للمخزون مع قيدها (مدين المخزون، دائن رأس المال). */
async function openingStock(db: Db, tenantId: string, branchId: string, itemId: string, qty: number, unitCost: number, createdBy: string) {
  const wh = await one<{ id: string }>(db, `SELECT id FROM warehouses WHERE branch_id=$1 AND is_default`, [branchId]);
  const mv = await one<{ id: string }>(
    db,
    `INSERT INTO stock_movements (tenant_id, warehouse_id, item_id, quantity, kind, unit_cost, source_type, idempotency_key, note, created_by)
     VALUES ($1,$2,$3,$4,'OPENING',$5,'SEED',$6,'رصيد افتتاحي تجريبي',$7) RETURNING id`,
    [tenantId, wh.id, itemId, qty, unitCost, `seed-opening:${branchId}:${itemId}`, createdBy],
  );
  const value = Math.round(qty * unitCost);
  if (value <= 0) return;
  const e = await one<{ id: string }>(
    db,
    `INSERT INTO journal_entries (tenant_id, entry_no, entry_date, branch_id, source_type, source_id, purpose, memo, created_by)
     VALUES ($1, next_tenant_counter($1,'journal'), current_date, $2, 'STOCK_ADJUSTMENT', $3, 'OPENING', 'رصيد افتتاحي تجريبي', $4) RETURNING id`,
    [tenantId, branchId, mv.id, createdBy],
  );
  const acc = async (code: string) => (await one<{ id: string }>(db, `SELECT id FROM accounts WHERE tenant_id=$1 AND code=$2`, [tenantId, code])).id;
  await db.query(`INSERT INTO journal_lines (tenant_id, entry_id, account_id, branch_id, debit, credit) VALUES ($1,$2,$3,$4,$5,0)`, [tenantId, e.id, await acc('1200'), branchId, value]);
  await db.query(`INSERT INTO journal_lines (tenant_id, entry_id, account_id, branch_id, debit, credit) VALUES ($1,$2,$3,$4,0,$5)`, [tenantId, e.id, await acc('3000'), branchId, value]);
}

/**
 * كاميرا تجريبية لمقهى سهم: ٧ أيام أرقام مولدة من محاكاة المشهد الاصطناعي («الحقيقة» المحسوبة، لا تحليل بث)،
 * معلّمة synthetic وتظهر «تجريبي» في الواجهة. ما فيه خدمة تحليل مربوطة بها، فتظهر «غير متصلة» بصدق
 * (آخر اتصال = وقت التهيئة). الرمز الدائم بصمة لرمز عشوائي يُرمى، فما أحد يقدر يستخدمه.
 */
async function seedDemoCamera(db: Db, tenantId: string, branchId: string, ownerId: string) {
  const DAY = 86_400_000;
  const end = floorMinute(Date.now());
  const start = riyadhMidnight(riyadhDateOf(end)) - 6 * DAY;
  // المقهى يفتح ٧ص–١١م (مثل ساعات الفرع)؛ خارجها ما يدخل أحد
  const arrivals = (t: number) => {
    const h = new Date(t + 3 * 3_600_000).getUTCHours();
    return h >= 7 && h < 23 ? dailyArrivals(t) : 0;
  };
  const zone = [SCENE_QUEUE_ZONE.x, SCENE_QUEUE_ZONE.y, SCENE_QUEUE_ZONE.w, SCENE_QUEUE_ZONE.h];
  const line = [SCENE_ENTRY_LINE.x1, SCENE_ENTRY_LINE.y1, SCENE_ENTRY_LINE.x2, SCENE_ENTRY_LINE.y2];
  const cam = await one<{ id: string }>(
    db,
    `INSERT INTO cameras (tenant_id, branch_id, name, status, queue_zone, entry_line, token_hash, source, stream_up, last_seen_at, link_state,
                          first_paired_at, paired_at, created_by, created_at)
     VALUES ($1,$2,'كاميرا الكاونتر (تجريبية)','ACTIVE',$3,$4,$5,'SYNTHETIC',false,$6,'OFFLINE',$7,$7,$8,$7) RETURNING id`,
    [tenantId, branchId, zone, line, randomBytes(32), new Date(end), new Date(start), ownerId],
  );
  const scene = new SyntheticScene({ startAt: start, seed: 2026, arrivalsPerMinute: arrivals, emptyStartSeconds: 0, render: false });
  const agg = new MinuteAggregator({ hasZone: true, hasLine: true });
  const buckets: MinuteBucket[] = [];
  while (scene.t < end) {
    const { t, truth } = scene.next();
    buckets.push(...agg.push({ t, people: truth.people, queue: truth.queue, entries: truth.entries, arrivals: 0, departures: truth.departures.length }));
  }
  buckets.push(...agg.flush(end));
  for (let i = 0; i < buckets.length; i += 2000) {
    const part = buckets.slice(i, i + 2000);
    await db.query(
      `INSERT INTO camera_stats (tenant_id, camera_id, bucket_start, frames, people_avg, people_max, queue_avg, queue_max, entries, wait_seconds, cpu_ms, synthetic)
       SELECT $1, $2, to_timestamp(u.s / 1000.0), u.f, u.pa, u.pm, u.qa, u.qm, u.e, u.w, 0, true
       FROM unnest($3::bigint[], $4::int[], $5::numeric[], $6::int[], $7::numeric[], $8::int[], $9::int[], $10::int[]) AS u(s, f, pa, pm, qa, qm, e, w)`,
      [
        tenantId,
        cam.id,
        part.map((b) => b.start),
        part.map((b) => b.frames),
        part.map((b) => b.peopleAvg),
        part.map((b) => b.peopleMax),
        part.map((b) => b.queueAvg),
        part.map((b) => b.queueMax),
        part.map((b) => b.entries),
        part.map((b) => b.waitSeconds),
      ],
    );
  }
  for (const [kind, at] of [['CREATED', start], ['PAIRED', start], ['ONLINE', start], ['STREAM_LOST', end]] as const) {
    await db.query(`INSERT INTO camera_events (tenant_id, camera_id, kind, at, actor_id) VALUES ($1,$2,$3,$4,$5)`, [tenantId, cam.id, kind, new Date(at), kind === 'CREATED' ? ownerId : null]);
  }
  await db.query(`INSERT INTO camera_settings (tenant_id, queue_alert_length, service_per_staff_hour, updated_by) VALUES ($1,5,30,$2)`, [tenantId, ownerId]);
  console.log(`✓ كاميرا تجريبية: ${buckets.length} دقيقة أرقام اصطناعية (٧ أيام)، وتظهر غير متصلة`);
}

/**
 * موردون وأسعار وأمر شراء تجريبي لمقهى سهم. الأسماء معلّمة «تجريبي» وبدون أرقام تواصل (ما نخترع أرقامًا حقيقية).
 * الأمر معتمد وبانتظار الاستلام، فالاستلام نفسه (المخزون والقيد) يتم من الواجهة أو الاختبار.
 */
async function seedSahmPurchasing(db: Db, tenantId: string, ownerId: string, branchIds: string[], itemIds: Record<string, string>) {
  const supplier = async (nameAr: string, terms: number, vatNumber: string | null, notes: string) =>
    (
      await one<{ id: string }>(
        db,
        `INSERT INTO suppliers (tenant_id, name_ar, vat_number, city, payment_terms_days, notes, created_by) VALUES ($1,$2,$3,'الرياض',$4,$5,$6) RETURNING id`,
        [tenantId, nameAr, vatNumber, terms, notes, ownerId],
      )
    ).id;
  // رقم ضريبي تجريبي بصيغة صحيحة — ليس رقمًا حقيقيًا
  const roaster = await supplier('محمصة الحي (تجريبي)', 30, '399999999910003', 'مورد تجريبي للعرض');
  const roaster2 = await supplier('محمصة الشمال (تجريبي)', 15, null, 'مورد تجريبي للمقارنة');
  const dairy = await supplier('ألبان الصباح (تجريبي)', 7, null, 'مورد تجريبي للعرض');
  const bakery = await supplier('مخبز الحارة (تجريبي)', 0, null, 'مورد تجريبي للعرض');
  const offer = async (supplierId: string, item: string, packLabel: string, packSize: number, unitPrice: number, preferred: boolean, history: number[] = []) => {
    const si = await one<{ id: string }>(
      db,
      `INSERT INTO supplier_items (tenant_id, supplier_id, item_id, pack_label, pack_size, unit_price, lead_time_days, preferred) VALUES ($1,$2,$3,$4,$5,$6,2,$7) RETURNING id`,
      [tenantId, supplierId, itemIds[item], packLabel, packSize, unitPrice, preferred],
    );
    // سجل أسعار سابق (الأقدم أولًا) ثم السعر الحالي
    const prices = [...history, unitPrice];
    for (let i = 0; i < prices.length; i++) {
      await db.query(
        `INSERT INTO supplier_item_prices (tenant_id, supplier_item_id, unit_price, pack_size, source, recorded_by, recorded_at) VALUES ($1,$2,$3,$4,'MANUAL',$5, now() - make_interval(days => $6))`,
        [tenantId, si.id, prices[i], packSize, ownerId, (prices.length - 1 - i) * 45],
      );
    }
  };
  await offer(roaster, 'coffee', 'كيس ١ كجم', 1000, 9000, true, [8200, 8600]);
  await offer(roaster2, 'coffee', 'كيس ١ كجم', 1000, 9600, false);
  await offer(dairy, 'milk', 'كرتون ١٢ لتر', 12000, 6600, true, [6300]);
  await offer(dairy, 'oat', 'كرتون ٦ لتر', 6000, 8400, true);
  await offer(bakery, 'croissant', 'صندوق ٢٠ حبة', 20, 8000, true);
  await offer(bakery, 'cookies', 'صندوق ٢٤ حبة', 24, 5400, true);

  // أمر شراء معتمد ومُرسل بالطباعة، بانتظار الاستلام في فرع الحزم (ضريبة ١٥٪ لأن المورد مسجل)
  const poId = '7a5f0e3c-1d2b-4c8e-9f60-5a1b2c3d4e01';
  const lines = [
    { item: 'coffee', label: 'كيس ١ كجم', size: 1000, qty: 5, price: 9000 },
  ];
  const subtotal = lines.reduce((t, l) => t + l.qty * l.price, 0);
  const vat = Math.round((subtotal * 1500) / 10000);
  const no = await one<{ n: number }>(db, `SELECT next_tenant_counter($1,'purchase_order') AS n`, [tenantId]);
  await db.query(
    `INSERT INTO purchase_orders (id, tenant_id, branch_id, supplier_id, po_no, status, expected_date, vat_rate_bp, subtotal, vat, total, notes, created_by,
                                  submitted_at, approved_at, approval_mode, approved_by, sent_at, sent_by, sent_via)
     VALUES ($1,$2,$3,$4,$5,'SENT', (now() AT TIME ZONE 'Asia/Riyadh')::date + 2, 1500, $6, $7, $8, 'أمر تجريبي للعرض', $9, now(), now(), 'OWNER_SELF', $9, now(), $9, 'PRINT')`,
    [poId, tenantId, branchIds[0], roaster, no.n, subtotal, vat, subtotal + vat, ownerId],
  );
  for (const [i, l] of lines.entries()) {
    await db.query(
      `INSERT INTO purchase_order_lines (tenant_id, po_id, item_id, pack_label, pack_size, quantity, unit_price, line_subtotal, line_vat, sort) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [tenantId, poId, itemIds[l.item], l.label, l.size, l.qty, l.price, l.qty * l.price, Math.round((l.qty * l.price * 1500) / 10000), i],
    );
  }
  for (const action of ['purchase_order.created', 'purchase_order.submitted', 'purchase_order.sent']) {
    await db.query(`INSERT INTO audit_logs (tenant_id, actor_user_id, actor_type, action, entity_type, entity_id, after) VALUES ($1,$2,'USER',$3,'purchase_order',$4,$5)`, [
      tenantId,
      ownerId,
      action,
      poId,
      JSON.stringify(action === 'purchase_order.sent' ? { via: 'PRINT' } : action === 'purchase_order.submitted' ? { autoApproval: 'OWNER_SELF' } : { poNo: no.n }),
    ]);
  }

  // ميزانية شهرية لفرع الحزم، وإعدادات اعتماد: المحاسب يعتمد حتى ٢٠٠٠ ريال، ومدير الفرع حتى ٥٠٠
  await db.query(`INSERT INTO expense_budgets (tenant_id, branch_id, category, monthly_amount, updated_by) VALUES ($1,$2,NULL,500000,$3), ($1,$2,'MAINTENANCE',80000,$3)`, [
    tenantId,
    branchIds[0],
    ownerId,
  ]);
  await db.query(
    `INSERT INTO spend_settings (tenant_id, expense_limits, purchase_limits, expense_auto_approve_max, purchase_auto_approve_max, budget_warn_bp, updated_by) VALUES ($1,$2,$3,NULL,NULL,8000,$4)`,
    [tenantId, JSON.stringify({ ACCOUNTANT: 200000, BRANCH_MANAGER: 50000 }), JSON.stringify({ GENERAL_MANAGER: 1000000, BRANCH_MANAGER: 100000 }), ownerId],
  );
}

async function seedSahm(db: Db) {
  const r = await demoTenant(db, {
    slug: 'sahm',
    nameAr: 'مقهى سهم',
    nameEn: 'SAHM',
    type: 'CAFE',
    plan: 'GROWTH',
    // سيناريو ٢: نمو + فرعين + كاميرتين
    cameras: 2,
    // رقم ضريبي تجريبي بصيغة صحيحة — ليس رقمًا حقيقيًا (المنشأة معلّمة تجريبية)
    vatNumber: '399999999900003',
    owner: { fullName: 'مالك سهم (تجريبي)', email: 'owner@sahm.demo.tasanad.local', phone: '+966500000101' },
    branches: [
      { code: 'HZM', nameAr: 'سهم الحزم', district: 'الحزم', lat: 24.5781, lng: 46.6772 },
      { code: 'AQQ', nameAr: 'سهم العقيق', district: 'العقيق', lat: 24.7685, lng: 46.6264 },
    ],
  });
  if (!r) return;
  const { tenantId, ownerId, branchIds } = r;
  const tpl = businessType('CAFE');
  const cats = await categoriesFor(db, tenantId, tpl);

  await seedDemoCamera(db, tenantId, branchIds[0]!, ownerId);

  // الموظفون: كاشير لفرع الحزم وموظف مطبخ
  const cashierId = await demoUser(db, { fullName: 'كاشير الحزم (تجريبي)', email: 'cashier@sahm.demo.tasanad.local', phone: '+966500000102' });
  Object.assign(credentials.at(-1)!, { tenant: 'مقهى سهم', role: 'CASHIER' });
  await db.query(`INSERT INTO memberships (tenant_id, user_id, role, branch_ids) VALUES ($1,$2,'CASHIER',$3)`, [tenantId, cashierId, [branchIds[0]]]);
  const kitchenId = await demoUser(db, { fullName: 'باريستا العقيق (تجريبي)', email: 'barista@sahm.demo.tasanad.local', phone: '+966500000103' });
  Object.assign(credentials.at(-1)!, { tenant: 'مقهى سهم', role: 'KITCHEN' });
  await db.query(`INSERT INTO memberships (tenant_id, user_id, role, branch_ids) VALUES ($1,$2,'KITCHEN',$3)`, [tenantId, kitchenId, [branchIds[1]]]);

  // المكونات — التكلفة بالهللة لكل وحدة أساسية
  const items: Record<string, { nameAr: string; unit: 'g' | 'ml' | 'pcs'; cost: number; min: number; stock: [number, number] }> = {
    coffee: { nameAr: 'بن مختص', unit: 'g', cost: 10, min: 1000, stock: [3000, 1620] },
    milk: { nameAr: 'حليب كامل الدسم', unit: 'ml', cost: 0.6, min: 5000, stock: [20000, 2400] },
    oat: { nameAr: 'حليب شوفان', unit: 'ml', cost: 1.5, min: 2000, stock: [5000, 3000] },
    condensed: { nameAr: 'حليب مكثف محلى', unit: 'ml', cost: 1.2, min: 500, stock: [3000, 2000] },
    choco: { nameAr: 'صوص شوكولاتة', unit: 'ml', cost: 2, min: 300, stock: [2000, 1500] },
    matcha: { nameAr: 'ماتشا بودرة', unit: 'g', cost: 40, min: 100, stock: [500, 300] },
    ice: { nameAr: 'ثلج', unit: 'g', cost: 0.05, min: 5000, stock: [30000, 30000] },
    hotCup: { nameAr: 'كوب ورقي حار', unit: 'pcs', cost: 35, min: 100, stock: [300, 110] },
    coldCup: { nameAr: 'كوب بلاستيك بارد', unit: 'pcs', cost: 45, min: 100, stock: [300, 200] },
    lid: { nameAr: 'غطاء كوب', unit: 'pcs', cost: 10, min: 200, stock: [600, 110] },
    croissant: { nameAr: 'كرواسون', unit: 'pcs', cost: 450, min: 10, stock: [30, 20] },
    cookies: { nameAr: 'كوكيز', unit: 'pcs', cost: 250, min: 10, stock: [40, 25] },
    muffin: { nameAr: 'مافن شوكولاتة', unit: 'pcs', cost: 500, min: 10, stock: [30, 15] },
    dateCake: { nameAr: 'كيك التمر (شريحة)', unit: 'pcs', cost: 550, min: 8, stock: [20, 12] },
  };
  const itemIds: Record<string, string> = {};
  for (const [key, it] of Object.entries(items)) {
    const row = await one<{ id: string }>(db, `INSERT INTO inventory_items (tenant_id, name_ar, unit, cost_per_unit, min_level) VALUES ($1,$2,$3,$4,$5) RETURNING id`, [tenantId, it.nameAr, it.unit, it.cost, it.min]);
    itemIds[key] = row.id;
    await openingStock(db, tenantId, branchIds[0]!, row.id, it.stock[0], it.cost, ownerId);
    await openingStock(db, tenantId, branchIds[1]!, row.id, it.stock[1], it.cost, ownerId);
  }
  await seedSahmPurchasing(db, tenantId, ownerId, branchIds, itemIds);

  // مجموعات الإضافات
  const milkGroup = await one<{ id: string }>(db, `INSERT INTO modifier_groups (tenant_id, name_ar, name_en, min_select, max_select) VALUES ($1,'نوع الحليب','Milk',0,1) RETURNING id`, [tenantId]);
  await db.query(`INSERT INTO modifier_options (tenant_id, group_id, name_ar, name_en, price_delta, consumption, sort) VALUES ($1,$2,'حليب شوفان','Oat milk',300,$3,0)`, [
    tenantId,
    milkGroup.id,
    JSON.stringify({ replaces: [{ fromItemId: itemIds.milk, toItemId: itemIds.oat }] }),
  ]);
  const extrasGroup = await one<{ id: string }>(db, `INSERT INTO modifier_groups (tenant_id, name_ar, name_en, min_select, max_select) VALUES ($1,'إضافات','Extras',0,2) RETURNING id`, [tenantId]);
  await db.query(`INSERT INTO modifier_options (tenant_id, group_id, name_ar, name_en, price_delta, consumption, sort) VALUES ($1,$2,'شوت إضافي','Extra shot',400,$3,0)`, [
    tenantId,
    extrasGroup.id,
    JSON.stringify({ adds: [{ itemId: itemIds.coffee, quantity: 18 }] }),
  ]);

  const recipes: Record<string, { lines: [string, number][]; large?: [string, number][]; milk?: boolean; shot?: boolean }> = {
    'آيس لاتيه': { lines: [['coffee', 18], ['milk', 200], ['ice', 150], ['coldCup', 1], ['lid', 1]], large: [['coffee', 27], ['milk', 280], ['ice', 200], ['coldCup', 1], ['lid', 1]], milk: true, shot: true },
    'لاتيه ساخن': { lines: [['coffee', 18], ['milk', 220], ['hotCup', 1], ['lid', 1]], milk: true, shot: true },
    'أمريكانو': { lines: [['coffee', 18], ['hotCup', 1], ['lid', 1]], shot: true },
    'موكا': { lines: [['coffee', 18], ['milk', 180], ['choco', 30], ['hotCup', 1], ['lid', 1]], milk: true, shot: true },
    'سبانيش لاتيه': { lines: [['coffee', 18], ['milk', 160], ['condensed', 40], ['ice', 150], ['coldCup', 1], ['lid', 1]], milk: true, shot: true },
    'ماتشا': { lines: [['matcha', 4], ['milk', 220], ['hotCup', 1], ['lid', 1]], milk: true },
    'كابتشينو': { lines: [['coffee', 18], ['milk', 150], ['hotCup', 1], ['lid', 1]], milk: true, shot: true },
  };
  const stocked: Record<string, string> = { 'كرواسون': 'croissant', 'كوكيز': 'cookies', 'مافن شوكولاتة': 'muffin', 'كيك التمر': 'dateCake' };

  for (let i = 0; i < tpl.demoProducts.length; i++) {
    const p = tpl.demoProducts[i]!;
    const rec = recipes[p.nameAr];
    const stockKey = stocked[p.nameAr];
    const kind = rec ? 'RECIPE' : stockKey ? 'STOCKED' : 'SIMPLE';
    const prod = await one<{ id: string }>(
      db,
      `INSERT INTO products (tenant_id, category_id, name_ar, name_en, kind, price, cost, inventory_item_id, sort) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [tenantId, cats.get(p.categoryAr) ?? null, p.nameAr, p.nameEn, kind, p.price, kind === 'SIMPLE' ? (p.cost ?? null) : null, stockKey ? itemIds[stockKey] : null, i],
    );
    let largeId: string | null = null;
    for (let s = 0; s < (p.sizes ?? []).length; s++) {
      const size = p.sizes![s]!;
      const v = await one<{ id: string }>(db, `INSERT INTO product_variants (tenant_id, product_id, name_ar, name_en, price_delta, sort) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, [tenantId, prod.id, size.nameAr, size.nameEn, size.priceDelta, s]);
      if (size.nameEn === 'Large') largeId = v.id;
    }
    if (rec) {
      const base = await one<{ id: string }>(db, `INSERT INTO recipes (tenant_id, product_id) VALUES ($1,$2) RETURNING id`, [tenantId, prod.id]);
      for (const [k, q] of rec.lines) await db.query(`INSERT INTO recipe_lines (tenant_id, recipe_id, item_id, quantity) VALUES ($1,$2,$3,$4)`, [tenantId, base.id, itemIds[k], q]);
      if (rec.large && largeId) {
        const lg = await one<{ id: string }>(db, `INSERT INTO recipes (tenant_id, product_id, variant_id) VALUES ($1,$2,$3) RETURNING id`, [tenantId, prod.id, largeId]);
        for (const [k, q] of rec.large) await db.query(`INSERT INTO recipe_lines (tenant_id, recipe_id, item_id, quantity) VALUES ($1,$2,$3,$4)`, [tenantId, lg.id, itemIds[k], q]);
      }
      if (rec.milk) await db.query(`INSERT INTO product_modifier_groups (tenant_id, product_id, group_id, sort) VALUES ($1,$2,$3,0)`, [tenantId, prod.id, milkGroup.id]);
      if (rec.shot) await db.query(`INSERT INTO product_modifier_groups (tenant_id, product_id, group_id, sort) VALUES ($1,$2,$3,1)`, [tenantId, prod.id, extrasGroup.id]);
    }
  }
  console.log(`✓ مقهى سهم: فرعين، ${tpl.demoProducts.length} صنف، ${Object.keys(items).length} مكون، وصفات وإضافات`);
}

async function seedSimpleTenant(
  db: Db,
  input: {
    slug: string;
    nameAr: string;
    nameEn: string;
    type: string;
    email: string;
    phone: string;
    branch: { code: string; nameAr: string; district: string; lat: number; lng: number };
    staff?: { nameAr: string; nameEn: string; services: string[]; hours: [number, number, number][] | null }[];
  },
) {
  const r = await demoTenant(db, {
    slug: input.slug,
    nameAr: input.nameAr,
    nameEn: input.nameEn,
    type: input.type,
    plan: 'LAUNCH',
    vatNumber: null,
    owner: { fullName: `مالك ${input.nameAr} (تجريبي)`, email: input.email, phone: input.phone },
    branches: [input.branch],
  });
  if (!r) return;
  const tpl = businessType(input.type);
  const cats = await categoriesFor(db, r.tenantId, tpl);
  const productIds = new Map<string, string>();
  for (let i = 0; i < tpl.demoProducts.length; i++) {
    const p = tpl.demoProducts[i]!;
    const service = tpl.group === 'SERVICES';
    const row = await one<{ id: string }>(
      db,
      `INSERT INTO products (tenant_id, category_id, name_ar, name_en, kind, price, cost, duration_minutes, sku, sort) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
      [r.tenantId, cats.get(p.categoryAr) ?? null, p.nameAr, p.nameEn, service ? 'SERVICE' : 'SIMPLE', p.price, p.cost ?? null, p.durationMinutes ?? null, service ? null : `${input.slug.toUpperCase()}-${String(i + 1).padStart(3, '0')}`, i],
    );
    productIds.set(p.nameEn, row.id);
  }
  console.log(`✓ ${input.nameAr}: ${tpl.terms.itemsAr} (${tpl.demoProducts.length})`);
  if (input.staff) await seedBookingStaff(db, r.tenantId, r.branchIds[0]!, productIds, input.staff);
}

/**
 * موظفات الحجز في الصالون التجريبي: أوقات خاصة (فترتين بينهما استراحة) أو أوقات الفرع.
 * الأيام: ٠ الأحد … ٥ الجمعة، ٦ السبت. الأوقات بالدقائق من منتصف الليل بتوقيت الرياض.
 */
async function seedBookingStaff(
  db: Db,
  tenantId: string,
  branchId: string,
  productIds: Map<string, string>,
  staff: { nameAr: string; nameEn: string; services: string[]; hours: [number, number, number][] | null }[],
) {
  // الصالون يفتح ١٠ص–١٠م بدل أوقات المحلات التجريبية الافتراضية
  await db.query(`UPDATE branch_hours SET opens_at='10:00', closes_at='22:00' WHERE branch_id=$1`, [branchId]);
  for (let i = 0; i < staff.length; i++) {
    const s = staff[i]!;
    const r = await one<{ id: string }>(
      db,
      `INSERT INTO booking_resources (tenant_id, branch_id, name_ar, name_en, custom_hours, sort) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [tenantId, branchId, s.nameAr, s.nameEn, s.hours !== null, i],
    );
    for (const svc of s.services) {
      const productId = productIds.get(svc);
      if (!productId) throw new Error(`demo service not found: ${svc}`);
      await db.query(`INSERT INTO booking_resource_services (tenant_id, resource_id, product_id) VALUES ($1,$2,$3)`, [tenantId, r.id, productId]);
    }
    for (const [weekday, startMin, endMin] of s.hours ?? []) {
      await db.query(`INSERT INTO booking_resource_hours (tenant_id, resource_id, weekday, start_min, end_min) VALUES ($1,$2,$3,$4,$5)`, [tenantId, r.id, weekday, startMin, endMin]);
    }
  }
  console.log(`✓ الحجوزات: ${staff.length} موظفات بأوقات عمل وخدمات`);
}

const SAT_TO_THU = [6, 0, 1, 2, 3, 4];
const LAMSA_STAFF = [
  {
    nameAr: 'نورة',
    nameEn: 'Noura',
    services: ['Haircut', 'Hair color'],
    // فترتين: ١٠:٠٠–١٣:٣٠ و ١٦:٠٠–٢٢:٠٠ (السبت–الخميس)، والجمعة مساءً فقط
    hours: [...SAT_TO_THU.flatMap((d): [number, number, number][] => [[d, 600, 810], [d, 960, 1320]]), [5, 960, 1320] as [number, number, number]],
  },
  {
    nameAr: 'ريم',
    nameEn: 'Reem',
    services: ['Mani & pedi', 'Facial'],
    // ١٢:٠٠–٢١:٠٠ (السبت–الخميس)، الجمعة إجازة
    hours: SAT_TO_THU.map((d): [number, number, number] => [d, 720, 1260]),
  },
  // أوقات الفرع (١٠ص–١٠م كل الأيام)
  { nameAr: 'سارة', nameEn: 'Sara', services: ['Haircut', 'Hair color', 'Mani & pedi', 'Facial'], hours: null },
];

async function main() {
  const pool = new pg.Pool({ connectionString: url, max: 2 });
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    await seedReference(db);
    console.log(`✓ البيانات المرجعية: ${BUSINESS_TYPES.length} نوع نشاط، ${OFFICIAL_PLANS.length} باقات (الأسعار الرسمية)`);
    if (withDemo) {
      await seedSahm(db);
      await seedSimpleTenant(db, { slug: 'lamsa', nameAr: 'صالون لمسة', nameEn: 'Lamsa Salon', type: 'SALON', email: 'owner@lamsa.demo.tasanad.local', phone: '+966500000201', branch: { code: 'MLQ', nameAr: 'لمسة الملقا', district: 'الملقا', lat: 24.8102, lng: 46.6105 }, staff: LAMSA_STAFF });
      await seedSimpleTenant(db, { slug: 'rukn', nameAr: 'متجر ركن', nameEn: 'Rukn Store', type: 'RETAIL', email: 'owner@rukn.demo.tasanad.local', phone: '+966500000301', branch: { code: 'NRJ', nameAr: 'ركن النرجس', district: 'النرجس', lat: 24.8441, lng: 46.6627 } });
    }
    await db.query('COMMIT');
  } catch (e) {
    await db.query('ROLLBACK');
    throw e;
  } finally {
    db.release();
    await pool.end();
  }
  if (credentials.length) {
    console.log('\nحسابات تجريبية (تظهر مرة واحدة فقط — احفظها الآن):');
    for (const c of credentials) console.log(`  ${c.tenant.padEnd(12)} ${c.role.padEnd(8)} ${c.email}  ${c.password}`);
    console.log('الأرقام والبريد أعلاه وهمية للتجربة المحلية فقط، ولا تُرسل لها رسائل.');
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
