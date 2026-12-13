import { expect, test, type APIRequestContext } from '@playwright/test';
import { requireEnv } from './helpers';

/**
 * سيناريو 11: بيع بدون اتصال ← إغلاق الصفحة (إعادة تشغيل) ← رجوع الاتصال ← مزامنة مرة واحدة بلا فقد ولا تكرار.
 * يحتاج مستخدمًا عنده صلاحية البيع في منشأة فيها منتج بدون أحجام وإضافات (مثل كاشير مقهى سهم التجريبي محليًا).
 */
const H = { 'x-requested-with': 'tasanad' };

interface MeLite {
  memberships: { tenantId: string; status: string }[];
  active: { tenantId: string; branchIds: string[] | null; permissions: string[] } | null;
}

async function shiftOrders(request: APIRequestContext, branchId: string): Promise<{ id: string; orders: number } | null> {
  const r = await request.get(`/api/pos/shifts/current?branchId=${branchId}`, { headers: H });
  expect(r.ok()).toBeTruthy();
  const text = await r.text();
  if (!text) return null;
  const s = JSON.parse(text) as { id: string; totals: { orders: number } };
  return { id: s.id, orders: s.totals.orders };
}

test('scenario 11: offline sale survives a restart and syncs exactly once', async ({ page, context }) => {
  const identifier = requireEnv('E2E_POS_IDENTIFIER');
  const password = requireEnv('E2E_POS_PASSWORD');
  const req = page.request;

  // دخول عبر الواجهة البرمجية بنفس سياق المتصفح (الكوكي مشتركة)
  const login = await req.post('/api/auth/login', { headers: H, data: { identifier, password } });
  expect(login.ok(), await login.text()).toBeTruthy();
  let me = (await (await req.get('/api/auth/me', { headers: H })).json()) as MeLite;
  if (!me.active) {
    const tenantId = process.env.E2E_POS_TENANT_ID ?? me.memberships[0]?.tenantId;
    expect(tenantId, 'user has no tenant').toBeTruthy();
    expect((await req.post('/api/auth/switch-tenant', { headers: H, data: { tenantId } })).ok()).toBeTruthy();
    me = (await (await req.get('/api/auth/me', { headers: H })).json()) as MeLite;
  }
  expect(me.active?.permissions).toContain('pos.sell');

  // نفس منطق الصفحة لاختيار الفرع: أول فرع مسموح
  const dash = (await (await req.get('/api/dashboard', { headers: H })).json()) as { branches: { id: string }[] };
  const branchId = dash.branches.find((b) => !me.active!.branchIds || me.active!.branchIds.includes(b.id))?.id;
  expect(branchId).toBeTruthy();

  const menu = (await (await req.get(`/api/pos/menu?branchId=${branchId}`, { headers: H })).json()) as {
    products: { nameAr: string; variants: unknown[]; modifierGroupIds: string[] }[];
  };
  const simple = menu.products.find((p) => p.variants.length === 0 && p.modifierGroupIds.length === 0);
  expect(simple, 'need a product without variants/modifiers').toBeTruthy();

  await page.goto('/app/pos');
  await expect(page.getByTestId('pos')).toBeVisible();
  if (await page.getByTestId('open-shift').isVisible().catch(() => false)) {
    await page.getByTestId('open-shift').click();
  }
  await expect(page.getByTestId('pos-product').first()).toBeVisible();
  await expect(page.getByTestId('pending-count')).toHaveText('0', { timeout: 15_000 });
  const before = await shiftOrders(req, branchId!);
  expect(before).not.toBeNull();

  // ── بدون اتصال ──
  await context.setOffline(true);
  await page.getByTestId('pos-product').filter({ hasText: simple!.nameAr }).first().click();
  await expect(page.getByTestId('cart')).toBeVisible();
  await page.getByTestId('pay-open').click();
  await page.getByTestId('method-CASH').click();
  await page.getByTestId('pay-confirm').click();
  await expect(page.getByTestId('receipt')).toContainText('محفوظ على الجهاز');
  await expect(page.getByTestId('pending-count')).toHaveText('1');

  const queued = await page.evaluate(
    () =>
      new Promise<{ opId: string; payload: unknown }[]>((resolve, reject) => {
        const open = indexedDB.open('tasanad-pos');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const all = open.result.transaction('queue').objectStore('queue').getAll();
          all.onsuccess = () => resolve(all.result as { opId: string; payload: unknown }[]);
          all.onerror = () => reject(all.error);
        };
      }),
  );
  expect(queued).toHaveLength(1);
  const op = queued[0]!;

  // «إعادة تشغيل»: نغلق الصفحة وهي بدون اتصال، ثم يرجع الاتصال
  await page.close();
  await context.setOffline(false);

  const page2 = await context.newPage();
  await page2.goto('/app/pos');
  await expect(page2.getByTestId('pending-count')).toHaveText('0', { timeout: 20_000 });

  const after = await shiftOrders(page2.request, branchId!);
  expect(after?.id).toBe(before!.id);
  expect(after!.orders).toBe(before!.orders + 1);

  const order = await page2.request.get(`/api/orders/${op.opId}`, { headers: H });
  expect(order.ok()).toBeTruthy();

  // إعادة إرسال نفس العملية (كأن الجهاز ما استلم الرد) لا تنشئ طلبًا ثانيًا
  const replay = await page2.request.post('/api/pos/sync', { headers: H, data: { ops: [{ opId: op.opId, kind: 'order.create', payload: op.payload }] } });
  expect(replay.ok()).toBeTruthy();
  const rr = (await replay.json()) as { results: { opId: string; status: string }[] };
  expect(rr.results[0]?.status).toBe('APPLIED');
  const again = await shiftOrders(page2.request, branchId!);
  expect(again!.orders).toBe(before!.orders + 1);
});
