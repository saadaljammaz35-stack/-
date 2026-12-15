import './env.js';
import pg from 'pg';
import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { createApp } from '../main.js';
import { seedReference } from '../scripts/seed.js';
import { hashPassword } from '../common/crypto.js';
import { resetRateLimits } from '../common/rate-limit.js';
import assert from 'node:assert/strict';
import { MockPaymentProvider } from '../modules/payments/mock-provider.js';
import { loadConfig } from '../config.js';

export interface Ctx {
  app: NestExpressApplication;
  base: string;
  /** اتصال بصلاحية المنصة للتحقق المباشر من القاعدة. */
  admin: pg.Pool;
  close: () => Promise<void>;
}

/** يشغّل التطبيق كاملًا على منفذ عشوائي فوق قاعدة الاختبار بعد تفريغها. */
export async function boot(): Promise<Ctx> {
  const owner = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL_OWNER, max: 1 });
  await resetDatabase(owner);
  await owner.end();
  // صلاحية المنصة (تتجاوز عزل المنشآت) لقراءة النتائج والتحقق منها في الاختبارات
  const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL_PLATFORM, max: 3 });
  resetRateLimits();
  const app = await createApp({ logger: ['error', 'warn'] });
  await app.listen(0, '127.0.0.1');
  const addr = app.getHttpServer().address() as { port: number };
  return {
    app,
    base: `http://127.0.0.1:${addr.port}/api`,
    admin,
    close: async () => {
      await app.close();
      await admin.end();
    },
  };
}

export async function resetDatabase(admin: pg.Pool): Promise<void> {
  const r = await admin.query(`SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename <> 'schema_migrations'`);
  const tables = r.rows.map((x) => `"${x.tablename}"`).join(', ');
  await admin.query(`TRUNCATE ${tables} RESTART IDENTITY CASCADE`);
  const c = await admin.connect();
  try {
    await c.query('BEGIN');
    await seedReference(c);
    await c.query('COMMIT');
  } finally {
    c.release();
  }
}

/** عميل HTTP بسيط يحفظ الكوكي ويرسل ترويسة الحماية من CSRF. */
export class Client {
  /** كوكي الجلسة (tsn_session=...) */
  cookie: string | null = null;
  /** بقية الكوكيز (مثل كوكي الإحالة tsn_ref) */
  jar = new Map<string, string>();
  /** ترويسات Set-Cookie لآخر طلب (للتحقق من خصائص الكوكي) */
  lastSetCookies: string[] = [];
  constructor(
    private readonly base: string,
    private readonly extraHeaders: Record<string, string> = {},
  ) {}

  async req<T = any>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; body: T }> {
    const res = await fetch(this.base + path, {
      method,
      headers: {
        'content-type': 'application/json',
        'x-requested-with': 'tasanad',
        ...(this.cookieHeader() ? { cookie: this.cookieHeader() } : {}),
        ...this.extraHeaders,
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    this.lastSetCookies = res.headers.getSetCookie();
    for (const sc of this.lastSetCookies) {
      const m = /^([^=;\s]+)=([^;]*)/.exec(sc);
      if (!m) continue;
      const [, name = '', value = ''] = m;
      if (name === 'tsn_session') this.cookie = value ? `tsn_session=${value}` : null;
      else if (value) this.jar.set(name, value);
      else this.jar.delete(name);
    }
    const text = await res.text();
    let parsed: unknown = text;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      /* نص */
    }
    return { status: res.status, body: parsed as T };
  }
  private cookieHeader(): string {
    return [this.cookie, ...[...this.jar].map(([k, v]) => `${k}=${v}`)].filter(Boolean).join('; ');
  }
  get<T = any>(p: string) {
    return this.req<T>('GET', p);
  }
  post<T = any>(p: string, b?: unknown, h?: Record<string, string>) {
    return this.req<T>('POST', p, b ?? {}, h);
  }
  put<T = any>(p: string, b?: unknown) {
    return this.req<T>('PUT', p, b ?? {});
  }
}

export async function latestOtp(base: string, phone: string): Promise<string> {
  const r = await fetch(`${base}/dev/outbox`);
  const j = (await r.json()) as { messages: { recipient: string; template: string; payload: { code?: string } }[] };
  const m = j.messages.find((x) => x.recipient === phone && x.template === 'OTP');
  if (!m?.payload.code) throw new Error(`no OTP for ${phone}`);
  return m.payload.code;
}

let phoneSeq = 10_000_000;
export function newPhone(): string {
  phoneSeq += Math.floor(Math.random() * 1000) + 1;
  return `+9665${String(phoneSeq).padStart(8, '0').slice(-8)}`;
}

/** تسجيل تاجر جديد وتوثيق جواله عبر المسار الحقيقي. */
export async function registerMerchant(
  base: string,
  name = 'تاجر تجريبي',
  opts: { client?: Client; referralCode?: string } = {},
): Promise<{ client: Client; phone: string; email: string; password: string }> {
  const client = opts.client ?? new Client(base);
  const phone = newPhone();
  const email = `m${phone.slice(-8)}@test.tasanad.local`;
  const password = `Pass${randomUUID().slice(0, 8)}12`;
  const reg = await client.post('/auth/register', { fullName: name, email, phone, password, acceptTerms: true, ...(opts.referralCode ? { referralCode: opts.referralCode } : {}) });
  if (reg.status >= 300) throw new Error(`register failed ${reg.status} ${JSON.stringify(reg.body)}`);
  const code = await latestOtp(base, phone);
  const v = await client.post('/auth/verify-otp', { phone, code, purpose: 'VERIFY_PHONE' });
  if (v.status >= 300) throw new Error(`verify failed ${v.status} ${JSON.stringify(v.body)}`);
  return { client, phone, email, password };
}

export async function createStaff(admin: pg.Pool, role: string): Promise<{ email: string; password: string }> {
  const email = `${role.toLowerCase()}${Date.now()}${Math.floor(Math.random() * 1e6)}@staff.test.tasanad.local`;
  const password = `Staff${randomUUID().slice(0, 8)}9`;
  await admin.query(`INSERT INTO users (full_name, email, phone, password_hash, phone_verified_at, platform_role) VALUES ($1,$2,$3,$4,now(),$5)`, [
    `فريق ${role}`,
    email,
    newPhone(),
    await hashPassword(password),
    role,
  ]);
  return { email, password };
}

export async function login(base: string, identifier: string, password: string): Promise<Client> {
  const c = new Client(base);
  const r = await c.post('/auth/login', { identifier, password });
  if (r.status >= 300) throw new Error(`login failed ${r.status} ${JSON.stringify(r.body)}`);
  return c;
}

export const uuid = () => randomUUID();

/** محاكي مزود الدفع بنفس سر التوقيع المستخدم في بيئة الاختبار. */
export const provider = new MockPaymentProvider(loadConfig());

/** يرسل حدث دفع موقّع لنفس مسار الإشعارات الحقيقي. */
export async function sendPaymentEvent(base: string, ref: string, outcome: 'PAID' | 'FAILED', amount: number, opts: { signature?: string; raw?: string } = {}) {
  const raw = opts.raw ?? JSON.stringify(provider.buildEvent(ref, outcome, amount));
  const r = await fetch(`${base}/webhooks/payments/mock`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-mock-signature': opts.signature ?? provider.sign(raw) },
    body: raw,
  });
  return { status: r.status, body: (await r.json()) as any };
}

export const refOf = (redirectUrl: string) => new URL(redirectUrl).searchParams.get('ref')!;

/** وردية مفتوحة لفرع. */
export async function openShift(c: Client, branchId: string, openingFloat = 0): Promise<string> {
  const id = randomUUID();
  const r = await c.post('/pos/shifts', { id, branchId, openingFloat });
  if (r.status !== 200) throw new Error(`open shift ${r.status} ${JSON.stringify(r.body)}`);
  return id;
}

export const csv = (rows: string[][]) => Buffer.from(['name_ar,category,price,cost', ...rows.map((r) => r.join(','))].join('\n'), 'utf8').toString('base64');

export interface Onboarded {
  merchant: Client;
  tenantId: string;
  requestId: string;
  branchIds: string[];
  products: Map<string, string>;
  checkout: { invoiceId: string; amount: number };
  providerRef: string;
}

/** ينفذ مسار التاجر كاملًا. يرجع كل المعرفات اللازمة لبقية الاختبارات. */
export async function onboard(
  ctx: Ctx,
  founder: Client,
  label: string,
  opts: { branches: number; cameras: number; products: string[][]; referralCode?: string; checkpoints?: (step: string, data: any) => Promise<void> | void },
): Promise<Onboarded> {
  const check = opts.checkpoints ?? (() => undefined);
  const { client: merchant } = await registerMerchant(ctx.base, `مالك ${label}`, { referralCode: opts.referralCode });

  const quote = await merchant.post('/quotes', { planCode: 'GROWTH', branchCount: opts.branches, cameraCount: opts.cameras, withApplication: false });
  assert.equal(quote.status, 201, JSON.stringify(quote.body));
  await check('quote', quote.body);

  const idem = `checkout-${uuid()}`;
  const co = await merchant.post('/checkouts', { quoteId: quote.body.quoteId, businessNameAr: label, businessTypeCode: 'CAFE' }, { 'idempotency-key': idem });
  assert.equal(co.status, 201, JSON.stringify(co.body));
  const again = await merchant.post('/checkouts', { quoteId: quote.body.quoteId, businessNameAr: label, businessTypeCode: 'CAFE' }, { 'idempotency-key': idem });
  assert.equal(again.body.checkoutId, co.body.checkoutId, 'نفس مفتاح منع التكرار يرجع نفس الطلب');
  const providerRef = new URL(co.body.redirectUrl).searchParams.get('ref')!;
  assert.ok(providerRef.startsWith('mock_platform_'));

  // حدث دفع موقّع يُرسل مرتين (إعادة إرسال من المزود)
  const event = provider.buildEvent(providerRef, 'PAID', co.body.amount);
  const raw = JSON.stringify(event);
  const sig = provider.sign(raw);
  const send = () =>
    fetch(`${ctx.base}/webhooks/payments/mock`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-mock-signature': sig }, body: raw }).then(async (r) => ({ status: r.status, body: (await r.json()) as any }));
  const [w1, w2] = await Promise.all([send(), send()]);
  assert.equal(w1.status, 200, JSON.stringify(w1.body));
  assert.equal(w2.status, 200, JSON.stringify(w2.body));
  await check('webhook', { w1: w1.body, w2: w2.body, providerRef, tenantId: co.body.tenantId });

  const st = await merchant.get('/onboarding');
  assert.equal(st.status, 200, JSON.stringify(st.body));
  assert.equal(st.body.stage, 'PAID_WAITING_DATA');
  const progressBefore = st.body.progress;

  const biz = await merchant.put('/onboarding/business', {
    nameAr: label,
    businessTypeCode: 'CAFE',
    contactPhone: '+966511111111',
    contactEmail: 'owner@test.tasanad.local',
    city: 'الرياض',
    vatRegistered: true,
    vatNumber: '399999999900003',
    pricesIncludeVat: true,
  });
  assert.equal(biz.status, 200, JSON.stringify(biz.body));
  const hours = Array.from({ length: 7 }, (_, d) => ({ weekday: d, opensAt: '07:00', closesAt: '23:00', closed: false }));
  const branchPayload = Array.from({ length: opts.branches }, (_, i) => ({ code: `B${i + 1}`, nameAr: `${label} فرع ${i + 1}`, city: 'الرياض', hours }));
  const br = await merchant.put('/onboarding/branches', { branches: branchPayload });
  assert.equal(br.status, 200, JSON.stringify(br.body));
  const tooMany = await merchant.put('/onboarding/branches', { branches: [...branchPayload, { code: 'BX', nameAr: 'فرع زائد', city: 'الرياض' }] });
  assert.equal(tooMany.status, 400, 'ما يقدر يضيف فروع أكثر من المدفوع');

  const up = await merchant.post('/onboarding/files', { purpose: 'PRODUCTS', fileName: 'products.csv', contentBase64: csv(opts.products) });
  assert.equal(up.status, 201, JSON.stringify(up.body));
  assert.equal(up.body.preview.validCount, opts.products.length, JSON.stringify(up.body.preview.errors));
  const batchId = up.body.preview.batchId as string;

  const sub = await merchant.post('/onboarding/submit');
  assert.equal(sub.status, 200, JSON.stringify(sub.body));
  assert.equal(sub.body.stage, 'DATA_SUBMITTED');
  assert.ok(sub.body.progress > progressBefore, 'نسبة الإنجاز تزيد فعليًا مع المهام المكتملة');
  const locked = await merchant.put('/onboarding/business', { ...biz.body.businessData, nameAr: 'تعديل بعد الإرسال' });
  assert.ok([400, 409].includes(locked.status), 'البيانات مقفلة بعد الإرسال');
  const requestId = sub.body.id as string;
  await check('submitted', sub.body);

  // فريق تسنّد
  for (const to of ['UNDER_REVIEW', 'CONFIGURING', 'IMPORTING_PRODUCTS']) {
    const r = await founder.post(`/os/onboarding/${requestId}/transition`, { to });
    assert.equal(r.status, 200, `${to}: ${JSON.stringify(r.body)}`);
  }
  const early = await founder.post(`/os/onboarding/${requestId}/deliver`);
  assert.equal(early.status, 409, 'ما يصير التسليم قبل الجاهزية');
  const imp = await founder.post(`/os/onboarding/${requestId}/import/${batchId}`);
  assert.equal(imp.status, 200, JSON.stringify(imp.body));
  const impAgain = await founder.post(`/os/onboarding/${requestId}/import/${batchId}`);
  assert.equal(impAgain.status, 409, 'الاستيراد ما يتكرر');
  for (const to of ['TESTING', 'READY_FOR_DELIVERY']) {
    const r = await founder.post(`/os/onboarding/${requestId}/transition`, { to });
    assert.equal(r.status, 200, `${to}: ${JSON.stringify(r.body)}`);
  }

  // قبل التسليم: التاجر ما يقدر يبيع
  const before = await merchant.get('/dashboard');
  assert.equal(before.status, 403, 'المنشأة غير مفعّلة قبل التسليم');

  const deliveredAt = Date.now();
  const del = await founder.post(`/os/onboarding/${requestId}/deliver`);
  assert.equal(del.status, 200, JSON.stringify(del.body));
  await check('delivered', { ...del.body, deliveredAt, tenantId: co.body.tenantId });
  const delAgain = await founder.post(`/os/onboarding/${requestId}/deliver`);
  assert.equal(delAgain.status, 409, 'التسليم مرة وحدة');

  const state = await merchant.get('/onboarding');
  const branchIds = (state.body.branches as { id: string }[]).map((b) => b.id);
  const menu = await merchant.get(`/pos/menu?branchId=${branchIds[0]}`);
  assert.equal(menu.status, 200, JSON.stringify(menu.body));
  const products = new Map<string, string>((menu.body.products as { id: string; nameAr: string }[]).map((p) => [p.nameAr, p.id]));
  return { merchant, tenantId: co.body.tenantId, requestId, branchIds, products, checkout: { invoiceId: co.body.invoiceId, amount: co.body.amount }, providerRef };
}

