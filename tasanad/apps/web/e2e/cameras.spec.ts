import { expect, request as pwRequest, test } from '@playwright/test';
import { apiLogin, CSRF, requireEnv } from './helpers';

/**
 * الكاميرات (القسم ٣٧ والسيناريو ٢١) من الواجهة:
 * إضافة كاميرا ← رمز الربط يظهر مرة ← خدمة التحليل تربطها وترسل نبضة ← «متصلة» بدون رقم «الآن» قبل أول دقيقة ←
 * البث ينقطع ← «غير متصلة» بدون أرقام مخترعة ← تحديد منطقة الطابور وخط الدخول يوصل لخدمة التحليل ←
 * إيقاف التحليل يرفض الأرقام ← فك الربط يلغي الرمز.
 * خدمة التحليل هنا طلبات بلا كوكي بنفس شكل apps/vision (التشغيل الفعلي للخدمة مغطى في اختبارات الخادم).
 */
const owner = () => ({ id: requireEnv('E2E_OWNER_IDENTIFIER'), pw: requireEnv('E2E_OWNER_PASSWORD') });
const zero = /^(0|٠)$/;

test('cameras (UI): add → pair → online → stream cut shows offline without numbers → zone → pause → unlink', async ({ page, baseURL }) => {
  const { id, pw } = owner();
  const active = await apiLogin(page.request, id, pw);
  expect(active.permissions).toContain('cameras.manage');

  // تشغيل سابق انقطع في نصه: نفك ربط كاميراته حتى يرجع مكانها في الاشتراك
  const before = (await (await page.request.get('/api/cameras', { headers: CSRF })).json()) as { cameras: { id: string; name: string; status: string }[] };
  for (const c of before.cameras.filter((x) => x.name.startsWith('e2e ') && x.status !== 'REVOKED')) {
    expect((await page.request.delete(`/api/cameras/${c.id}`, { headers: CSRF })).ok()).toBeTruthy();
  }

  await page.goto('/app/cameras');
  await expect(page.getByTestId('camera-privacy')).toBeVisible();
  // الكاميرا التجريبية في البيانات التجريبية: «تجريبي» وغير متصلة، وما فيه رقم «الآن»
  const demo = page.getByTestId('camera-card').filter({ hasText: 'كاميرا الكاونتر (تجريبية)' });
  await expect(demo).toHaveAttribute('data-connection', 'OFFLINE');
  await expect(demo.getByText('⚠ تجريبي', { exact: true })).toBeVisible();
  await expect(demo.getByTestId('camera-now-empty')).toBeVisible();

  // ── إضافة كاميرا من الواجهة: رمز الربط يظهر مرة ──
  const name = `e2e باب ${Date.now().toString().slice(-6)}`;
  await page.getByTestId('camera-add').click();
  await page.getByTestId('camera-name').fill(name);
  await page.getByTestId('camera-create').click();
  const code = (await page.getByTestId('camera-pairing-code').innerText()).trim();
  expect(code).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  await page.getByTestId('camera-pairing-done').click();
  const card = page.getByTestId('camera-card').filter({ hasText: name });
  await expect(card).toHaveAttribute('data-connection', 'NEVER');

  // ── خدمة التحليل: بدون كوكي، بالرمز الدائم فقط ──
  const agent = await pwRequest.newContext({ baseURL });
  try {
    const pr = await agent.post('/api/cameras/agent/pair', { data: { code } });
    expect(pr.ok(), await pr.text()).toBeTruthy();
    const { token, cameraId } = (await pr.json()) as { token: string; cameraId: string };
    // الرمز المؤقت يُستخدم مرة وحدة
    expect((await agent.post('/api/cameras/agent/pair', { data: { code } })).status()).toBe(400);
    const auth = { authorization: `Camera ${token}` };
    const beat = (streamUp: boolean) =>
      agent.post('/api/cameras/agent/ingest', {
        headers: auth,
        data: { source: 'SYNTHETIC', heartbeat: { at: Date.now(), streamUp, fps: streamUp ? 5 : null, latencyMs: 40, droppedFrames: 0, reconnects: 0 }, buckets: [] },
      });
    expect((await beat(true)).ok()).toBeTruthy();

    await page.goto(`/app/cameras/${cameraId}`);
    const status = page.getByTestId('camera-connection').first();
    await expect(status).toHaveAttribute('data-connection', 'ONLINE');
    // متصلة لكن ما اكتملت دقيقة: ما نعرض رقمًا
    await expect(page.getByTestId('camera-detail-now-empty')).toBeVisible();
    await expect(page.getByTestId('camera-minutes')).toHaveText(zero);

    // ── انقطاع البث (السيناريو ٢١): حالة عدم الاتصال بدون أرقام جديدة ──
    expect((await beat(false)).ok()).toBeTruthy();
    await page.reload();
    await expect(status).toHaveAttribute('data-connection', 'OFFLINE');
    await expect(page.getByTestId('camera-offline')).toContainText('غير متصلة');
    await expect(page.getByTestId('camera-detail-now-empty')).toBeVisible();
    await expect(page.getByTestId('camera-minutes')).toHaveText(zero);
    await expect(page.getByTestId('camera-no-data')).toBeVisible();
    const events = page.getByTestId('camera-events');
    await expect(events.locator('[data-kind="ONLINE"]')).toHaveCount(1);
    await expect(events.locator('[data-kind="STREAM_LOST"]')).toHaveCount(1);

    await page.goto('/app/cameras');
    await expect(card).toHaveAttribute('data-connection', 'OFFLINE');
    await expect(card.getByTestId('camera-now-empty')).toBeVisible();

    // ── منطقة الطابور وخط الدخول: تتحقق في الواجهة وتوصل لخدمة التحليل ──
    await page.goto(`/app/cameras/${cameraId}`);
    const editor = page.getByTestId('camera-zone-editor');
    await page.getByTestId('camera-zone-on').check();
    await page.getByTestId('camera-line-on').check();
    await editor.getByLabel('العرض', { exact: true }).fill('80');
    await expect(editor.getByText('المنطقة لازم تكون داخل الإطار')).toBeVisible();
    await expect(page.getByTestId('camera-zone-save')).toBeDisabled();
    await editor.getByLabel('العرض', { exact: true }).fill('40');
    await page.getByTestId('camera-line-flip').click();
    await page.getByTestId('camera-zone-save').click();
    await expect(page.getByTestId('camera-zone-msg')).toContainText('انحفظت');
    const cfg = (await (await agent.get('/api/cameras/agent/config', { headers: auth })).json()) as { status: string; queueZone: unknown; entryLine: unknown };
    expect(cfg.queueZone).toEqual({ x: 35, y: 25, w: 40, h: 50 });
    expect(cfg.entryLine).toEqual({ x1: 15, y1: 10, x2: 15, y2: 90 });

    // ── إيقاف التحليل: خدمة التحليل يرجع لها ANALYSIS_PAUSED ──
    await page.getByTestId('camera-pause').click();
    await expect(status).toHaveAttribute('data-connection', 'PAUSED');
    const paused = await beat(true);
    expect(paused.status()).toBe(409);
    expect(((await paused.json()) as { error: { code: string } }).error.code).toBe('ANALYSIS_PAUSED');
    await page.getByTestId('camera-resume').click();
    await expect(status).toHaveAttribute('data-connection', 'NEVER');

    // ── فك الربط: الرمز الدائم يتوقف فورًا ──
    await page.getByTestId('camera-revoke').click();
    await page.getByTestId('camera-revoke-confirm').click();
    await expect(status).toHaveAttribute('data-connection', 'REVOKED');
    await expect(page.getByTestId('camera-pause')).toHaveCount(0);
    expect((await beat(true)).status()).toBe(401);
  } finally {
    await agent.dispose();
  }
});
