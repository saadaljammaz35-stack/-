import { expect, test, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import { apiLogin, CSRF, expectNoHorizontalOverflow, randomPhone, requireEnv } from './helpers';

/**
 * الحجوزات (القسم 31 والسيناريو 15) من الواجهة، على صالون لمسة التجريبي:
 * - العميل يحجز من المتجر ← صفحة حجزه ← التاجر يشوفه في جدول اليوم ← العميل يلغي من الرابط ← يظهر ملغيًا في القائمة.
 * - السيناريو 15: عميلان يختاران الوقت نفسه عند الموظفة نفسها ويؤكدان معًا: حجز واحد فقط، والثاني يشوف رسالة واضحة
 *   ويختفي الوقت من قائمته. الضمان نفسه قيد استبعاد في قاعدة البيانات، ومغطى بطلبات متزامنة فعلًا في bookings.test.ts.
 * - اللوحة: حجز من الأوقات المتاحة ← تعديل الموعد ← إلغاء بسبب. عميل بدون موعد: لم يحضر يحرر الوقت، ثم حضور ← إنهاء.
 *   إجازة يوم كامل تُخفي أوقات ذاك اليوم من صفحة الحجز.
 * - موظفة جديدة من «الموظفون والأوقات» بأوقات خاصة، وخدمة جديدة بمدتها من المنتجات تظهر لها.
 * كل تشغيل ينشئ موظفة جديدة بأوقات تغطي اليوم كله، فلا تتأثر النتائج بحجوزات تشغيلات سابقة.
 */

const salon = () => ({ id: requireEnv('E2E_SALON_IDENTIFIER'), pw: requireEnv('E2E_SALON_PASSWORD'), slug: requireEnv('E2E_SALON_SLUG') });
const run = String(Date.now()).slice(-6);

interface Setup {
  branchId: string;
  serviceId: string;
  serviceName: string;
  staffId: string;
  staffName: string;
  /** اليوم بتوقيت الرياض كما يحسبه الخادم */
  today: string;
}
let setup: Setup;

test.describe.configure({ mode: 'serial' });

const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

async function slotsFor(request: APIRequestContext, slug: string, date: string): Promise<string[]> {
  const qs = new URLSearchParams({ branchId: setup.branchId, serviceId: setup.serviceId, resourceId: setup.staffId, date });
  const r = await request.get(`/api/store/${slug}/booking/availability?${qs.toString()}`);
  expect(r.ok(), await r.text()).toBeTruthy();
  return ((await r.json()) as { slots: string[] }).slots;
}

/** يفتح صفحة الحجز في المتجر بالخدمة جاهزة ويختار الموظفة واليوم */
async function openStoreBooking(page: Page, slug: string, date: string) {
  await page.goto(`/store/${slug}/book?branchId=${setup.branchId}&serviceId=${setup.serviceId}`);
  await page.locator('label', { has: page.getByTestId('book-staff') }).filter({ hasText: setup.staffName }).click();
  await page.locator(`label:has([data-testid="book-day"][value="${date}"])`).click();
}

/** نتيجة تأكيد الحجز: انتقل لصفحة الحجز، أو ظهرت رسالة أن الوقت راح */
async function outcome(page: Page): Promise<'booked' | 'conflict'> {
  const slotError = page.getByTestId('book-slot-error');
  await expect(async () => {
    expect(/\/booking\//.test(page.url()) || (await slotError.isVisible())).toBeTruthy();
  }).toPass({ timeout: 20_000 });
  return /\/booking\//.test(page.url()) ? 'booked' : 'conflict';
}

/** جدول يوم في لوحة التاجر؛ قائمة الفروع تظهر فقط إذا فيه أكثر من فرع */
async function showDay(page: Page, date: string) {
  await page.goto('/app/bookings');
  await page.getByTestId('bookings-date').fill(date);
  await expect(page.getByTestId('bookings-grid')).toBeVisible();
  const branch = page.getByLabel('الفرع', { exact: true });
  if (await branch.count()) await branch.selectOption(setup.branchId);
}

async function salonPage(browser: Browser) {
  const { id, pw } = salon();
  const ctx = await browser.newContext();
  await apiLogin(ctx.request, id, pw);
  return { ctx, page: await ctx.newPage() };
}

test.beforeAll(async ({ browser }) => {
  const { id, pw, slug } = salon();
  const ctx = await browser.newContext();
  try {
    const active = await apiLogin(ctx.request, id, pw);
    expect(active.permissions).toContain('bookings.manage');
    const list = (await (await ctx.request.get('/api/bookings/resources', { headers: CSRF })).json()) as {
      services: Record<string, { id: string; nameAr: string; durationMinutes: number }[]>;
    };
    const entry = Object.entries(list.services).find(([, v]) => v.length > 0);
    expect(entry, 'the salon needs a bookable service').toBeTruthy();
    const [branchId, services] = entry!;
    const service = services.find((s) => s.nameAr === 'قص شعر') ?? services[0]!;

    // أوقات خاصة تغطي اليوم كله، كل أيام الأسبوع
    const hours = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startMin: 8 * 60, endMin: 23 * 60 }));
    const staffName = `موظفة اختبار ${run}`;
    const r = await ctx.request.post('/api/bookings/resources', {
      headers: CSRF,
      data: { branchId, nameAr: staffName, nameEn: `Test staff ${run}`, serviceIds: [service.id], hours, onlineBookable: true, active: true },
    });
    expect(r.ok(), await r.text()).toBeTruthy();
    const staffId = ((await r.json()) as { id: string }).id;

    const opts = await ctx.request.get(`/api/store/${slug}/booking?branchId=${branchId}`);
    expect(opts.ok(), await opts.text()).toBeTruthy();
    const today = ((await opts.json()) as { today: string }).today;
    setup = { branchId, serviceId: service.id, serviceName: service.nameAr, staffId, staffName, today };
  } finally {
    await ctx.close();
  }
});

test('bookings (UI): customer books from the store → booking page → owner sees it → customer cancels from the link', async ({ browser }) => {
  const { slug } = salon();
  const date = addDays(setup.today, 2);
  const customerName = `عميلة متجر ${run}`;

  // ── العميل: من المتجر لصفحة الحجز (جوال) ──
  const customerCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const c = await customerCtx.newPage();
  await c.goto(`/store/${slug}`);
  await c.getByTestId('store-book').click();
  await expect(c).toHaveURL(new RegExp(`/store/${slug}/book`));
  await c.locator('label', { has: c.getByTestId('book-service') }).filter({ hasText: setup.serviceName }).click();
  await c.locator('label', { has: c.getByTestId('book-staff') }).filter({ hasText: setup.staffName }).click();
  await c.locator(`label:has([data-testid="book-day"][value="${date}"])`).click();
  await expect(c.getByTestId('slot').first()).toBeAttached();
  await expectNoHorizontalOverflow(c);
  const startsAt = await c.getByTestId('slot').first().getAttribute('data-slot');
  expect(startsAt).toBeTruthy();
  await c.locator('label:has([data-testid="slot"])').first().click();
  await c.locator('#bk-name').fill(customerName);
  await c.locator('#bk-phone').fill(randomPhone());
  await expect(c.getByTestId('book-summary')).toContainText(setup.staffName);
  await c.getByTestId('book-confirm').click();
  await expect(c).toHaveURL(/\/booking\/[A-Za-z0-9_-]{20,}$/);
  // رابط الحجز سري: ترويسات الصفحة نفسها (مثل صفحتي البطاقة والدعوة)
  const res = await c.request.get(new URL(c.url()).pathname);
  expect(res.headers()['referrer-policy']).toBe('no-referrer');
  expect(res.headers()['cache-control']).toContain('no-store');
  expect(res.headers()['x-robots-tag']).toContain('noindex');
  await expect(c.getByTestId('customer-booking-status')).toContainText('مؤكد');
  await expect(c.getByText(setup.staffName)).toBeVisible();
  await expectNoHorizontalOverflow(c);
  // رابط الحجز سري: لا يُسرَّب في Referer ولا يُفهرس
  await expect(c.locator('meta[name="referrer"]')).toHaveAttribute('content', 'no-referrer');
  await expect(c.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);

  // ── التاجر: الحجز في جدول اليوم عند الموظفة نفسها ──
  const { ctx: ownerCtx, page } = await salonPage(browser);
  await showDay(page, date);
  const column = page.getByTestId('bookings-column').filter({ hasText: setup.staffName });
  const card = column.getByTestId('booking-card').filter({ hasText: customerName });
  await expect(card).toBeVisible();
  await card.click();
  await expect(page.getByTestId('booking-status')).toContainText('مؤكد');
  await expect(page.getByTestId('booking-detail')).toContainText('من المتجر');
  await expect(page.getByTestId('booking-manage-url')).toContainText('/booking/');
  await page.keyboard.press('Escape');

  // ── العميل يلغي من رابطه ──
  await c.getByTestId('customer-cancel').click();
  await c.getByTestId('customer-cancel-confirm').click();
  await expect(c.getByTestId('customer-booking-status')).toContainText('ملغي');

  // ── التاجر: ملغي في القائمة، والوقت رجع متاحًا ──
  await page.goto('/app/bookings/list');
  await page.getByTestId('bookings-search').fill(customerName);
  await expect(page.locator('tr', { hasText: customerName })).toContainText('ملغي');
  expect(await slotsFor(page.request, slug, date)).toContain(startsAt);

  await Promise.all([customerCtx.close(), ownerCtx.close()]);
});

test('scenario 15 (UI): two customers confirm the same time → exactly one booking, the other gets a clear message', async ({ browser, page }) => {
  const { id, pw, slug } = salon();
  const date = addDays(setup.today, 3);
  const slots = await slotsFor(page.request, slug, date);
  expect(slots.length).toBeGreaterThan(2);
  const target = slots[1]!;

  const contexts = await Promise.all([browser.newContext(), browser.newContext()]);
  const pages = await Promise.all(contexts.map((x) => x.newPage()));
  for (const [i, p] of pages.entries()) {
    await openStoreBooking(p, slug, date);
    await p.locator(`label:has([data-slot="${target}"])`).click();
    await p.locator('#bk-name').fill(`عميل سباق ${i + 1} ${run}`);
    await p.locator('#bk-phone').fill(randomPhone());
    await expect(p.getByTestId('book-confirm')).toBeEnabled();
  }

  // التأكيد من الاثنين في اللحظة نفسها
  await Promise.all(pages.map((p) => p.getByTestId('book-confirm').click()));
  const outcomes = await Promise.all(pages.map(outcome));
  expect([...outcomes].sort()).toEqual(['booked', 'conflict']);

  const winner = pages[outcomes.indexOf('booked')]!;
  const loser = pages[outcomes.indexOf('conflict')]!;
  await expect(winner.getByTestId('customer-booking-status')).toContainText('مؤكد');
  await expect(loser.getByTestId('book-slot-error')).toContainText('انحجز');
  // الوقت المحجوز اختفى من قائمة الثاني، وباقي الأوقات متاحة له
  await expect(loser.locator(`[data-slot="${target}"]`)).toHaveCount(0);
  await expect(loser.getByTestId('slot').first()).toBeAttached();
  await expect(loser.getByTestId('book-confirm')).toHaveCount(0);

  // في قاعدة البيانات: حجز واحد فقط في ذاك الوقت عند الموظفة
  await apiLogin(page.request, id, pw);
  const day = (await (await page.request.get(`/api/bookings/day?branchId=${setup.branchId}&date=${date}`, { headers: CSRF })).json()) as {
    bookings: { resourceId: string; startsAt: string; status: string }[];
  };
  const same = day.bookings.filter((b) => b.resourceId === setup.staffId && Date.parse(b.startsAt) === Date.parse(target) && b.status === 'CONFIRMED');
  expect(same).toHaveLength(1);

  await Promise.all(contexts.map((x) => x.close()));
});

test('bookings (UI): dashboard booking from listed times → reschedule → cancel with a reason', async ({ page }) => {
  const { id, pw } = salon();
  await apiLogin(page.request, id, pw);
  const date = addDays(setup.today, 4);
  const name = `عميل لوحة ${run}`;

  await showDay(page, date);
  await page.getByTestId('booking-new').click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('#nb-service').selectOption(setup.serviceId);
  await dialog.locator('#nb-staff').selectOption(setup.staffId);
  await expect(dialog.locator('#nb-date')).toHaveValue(date);
  await dialog.locator('label:has([data-testid="slot"])').first().click();
  await dialog.locator('#nb-name').fill(name);
  await dialog.getByTestId('booking-save').click();
  await expect(dialog.getByTestId('booking-created')).toBeVisible();
  await expect(dialog.getByTestId('booking-manage-url')).toContainText('/booking/');
  await dialog.getByRole('button', { name: 'تم', exact: true }).click();

  const card = page.getByTestId('bookings-column').filter({ hasText: setup.staffName }).getByTestId('booking-card').filter({ hasText: name });
  await expect(card).toBeVisible();
  await expect(card).toContainText(setup.serviceName);
  const found = (await (await page.request.get(`/api/bookings?search=${encodeURIComponent(name)}`, { headers: CSRF })).json()) as { items: { id: string; source: string }[] };
  expect(found.items).toHaveLength(1);
  const [booking] = found.items;
  expect(booking!.source).toBe('STAFF');
  const bookingId = booking!.id;

  // ── تعديل الموعد: اليوم اللي بعده، ثالث وقت متاح ──
  await card.click();
  await page.getByTestId('booking-reschedule').click();
  const form = page.getByTestId('booking-reschedule-form');
  await form.locator('#rs-date').fill(addDays(date, 1));
  await expect(form.getByTestId('slot').nth(2)).toBeAttached();
  const newStart = await form.getByTestId('slot').nth(2).getAttribute('data-slot');
  await form.locator('label:has([data-testid="slot"])').nth(2).click();
  await form.getByTestId('booking-reschedule-save').click();
  await expect(form).toHaveCount(0);
  await expect(page.getByTestId('booking-detail')).toContainText('عُدّل موعده');
  const moved = (await (await page.request.get(`/api/bookings/${bookingId}`, { headers: CSRF })).json()) as { startsAt: string; rescheduledCount: number };
  expect(Date.parse(moved.startsAt)).toBe(Date.parse(newStart!));
  expect(moved.rescheduledCount).toBe(1);

  // ── الإلغاء يحتاج سببًا ──
  await page.getByTestId('booking-cancel').click();
  await expect(page.getByTestId('booking-cancel-confirm')).toBeDisabled();
  await page.locator('#bk-reason').fill('العميل اعتذر');
  await page.getByTestId('booking-cancel-confirm').click();
  await expect(page.getByTestId('booking-status')).toContainText('ملغي');
});

test('bookings (UI): no-show frees the time → walk-in → check-in → complete; time off hides the day from the store', async ({ page, browser }) => {
  const { id, pw, slug } = salon();
  await apiLogin(page.request, id, pw);
  // عميل بدون موعد: بدأ قبل دقائق (الموظف يقدر يسجل حتى ٣٠ دقيقة للخلف)، وبأي ساعة من اليوم
  const startsAt = new Date(Math.floor((Date.now() - 5 * 60_000) / 300_000) * 300_000).toISOString();
  async function walkIn(name: string) {
    const r = await page.request.post('/api/bookings', {
      headers: CSRF,
      data: { id: crypto.randomUUID(), branchId: setup.branchId, serviceId: setup.serviceId, resourceId: setup.staffId, startsAt, customer: { name }, allowOutsideHours: true },
    });
    expect(r.ok(), await r.text()).toBeTruthy();
    return (await r.json()) as { id: string; bookingNo: string };
  }
  async function openFromList(name: string, bookingNo: string) {
    await page.getByTestId('bookings-search').fill(name);
    await page.getByTestId('bookings-row').filter({ hasText: bookingNo }).click();
    await expect(page.getByTestId('booking-detail')).toBeVisible();
  }

  const absent = await walkIn(`ما حضر ${run}`);
  await page.goto('/app/bookings/list');
  await openFromList(`ما حضر ${run}`, absent.bookingNo);
  await page.getByTestId('booking-no-show').click();
  await expect(page.getByTestId('booking-status')).toContainText('لم يحضر');
  await page.keyboard.press('Escape');

  // «لم يحضر» يحرر الوقت: حجز ثاني في الوقت نفسه عند الموظفة نفسها ينجح
  const present = await walkIn(`حاضرة ${run}`);
  await openFromList(`حاضرة ${run}`, present.bookingNo);
  await page.getByTestId('booking-check-in').click();
  await expect(page.getByTestId('booking-status')).toContainText('حاضر');
  await expect(page.getByTestId('booking-no-show')).toHaveCount(0);
  await page.getByTestId('booking-complete').click();
  await expect(page.getByTestId('booking-status')).toContainText('مكتمل');
  await expect(page.getByTestId('booking-cancel')).toHaveCount(0);
  await page.keyboard.press('Escape');

  // ── إجازة يوم كامل من «الموظفون والأوقات» ──
  const off = addDays(setup.today, 5);
  expect((await slotsFor(page.request, slug, off)).length).toBeGreaterThan(0);
  await page.goto('/app/bookings/staff');
  const staffCard = page.locator('section', { has: page.getByTestId('resource-card') }).filter({ hasText: setup.staffName });
  await staffCard.getByTestId('resource-block').click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('#bk-from').fill(off);
  await dialog.locator('#bk-to').fill(off);
  await dialog.getByTestId('block-save').click();
  await expect(dialog).toHaveCount(0);
  await expect(staffCard).toContainText('الإجازات القادمة');
  expect(await slotsFor(page.request, slug, off)).toEqual([]);

  // العميل يشوف اليوم بدون أوقات
  const customerCtx = await browser.newContext();
  const c = await customerCtx.newPage();
  await openStoreBooking(c, slug, off);
  await expect(c.getByTestId('no-slots')).toBeVisible();
  await customerCtx.close();
});

test('bookings (UI): new service with a duration in the catalog → new staff member with custom hours offers it', async ({ page }) => {
  const { id, pw } = salon();
  await apiLogin(page.request, id, pw);
  const serviceName = `استشارة ${run}`;

  // ── خدمة جديدة بمدتها من المنتجات ──
  await page.goto('/app/catalog');
  await page.getByRole('button', { name: 'منتج جديد' }).click();
  const product = page.getByRole('dialog');
  await product.locator('#p-name').fill(serviceName);
  await product.locator('#p-kind').selectOption('SERVICE');
  await product.locator('#p-price').fill('50');
  await product.getByTestId('product-duration').fill('3');
  await expect(product.getByRole('button', { name: 'احفظ', exact: true })).toBeDisabled();
  await product.getByTestId('product-duration').fill('30');
  await product.getByRole('button', { name: 'احفظ', exact: true }).click();
  await expect(product).toHaveCount(0);
  await expect(page.locator('tr', { hasText: serviceName })).toContainText('30');

  // ── موظفة جديدة بأوقات خاصة تقدّم الخدمة ──
  const staffName = `موظفة واجهة ${run}`;
  await page.goto('/app/bookings/staff');
  await page.getByTestId('resource-new').click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('#rs-name').fill(staffName);
  await dialog.locator('#rs-branch').selectOption(setup.branchId);
  await dialog.locator('label', { hasText: serviceName }).locator('input[type="checkbox"]').check();
  await dialog.getByTestId('resource-custom-hours').check();
  await dialog.getByTestId('resource-save').click();
  await expect(dialog).toHaveCount(0);
  const card = page.locator('section', { has: page.getByTestId('resource-card') }).filter({ hasText: staffName });
  await expect(card).toContainText(serviceName);
  await expect(card).toContainText('10:00–22:00');
});
