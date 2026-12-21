import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { apiLogin, CSRF, expectNoHorizontalOverflow, requireEnv } from './helpers';

/**
 * سيناريو 20: تغيير اللغة والوضع الليلي بدون قص أو أرقام مقلوبة أو تداخل.
 * يمر على الصفحات العامة وصفحات التاجر بكل تركيبة (عربي/إنجليزي × فاتح/داكن) وعلى عرض جوال وسطح مكتب.
 */
const PUBLIC = ['/', '/pricing', '/login', '/forgot', '/signup', '/partners'];
const MERCHANT = [
  '/app',
  '/app/pos',
  '/app/orders',
  '/app/reports',
  '/app/inventory',
  '/app/accounting',
  '/app/staff',
  '/app/gift-cards',
  '/app/cameras',
  '/app/billing',
  '/app/purchasing',
  '/app/purchasing/suppliers',
  '/app/purchasing/payables',
  '/app/purchasing/new',
  '/app/expenses',
  '/app/expenses/advances',
  '/app/expenses/recurring',
  '/app/expenses/budgets',
  '/app/expenses/reports',
  '/app/expenses/settings',
  // «حسابي» مشتركة لكل الأدوار (عرض فقط: ما نغيّر كلمة مرور حساب التجربة)
  '/account',
];
/** صفحة الكاميرا التجريبية (رسوم وجداول ومحرر المنطقة) — المعرف من الخادم */
let cameraPages: string[] = [];
/** تفاصيل المورد وأمر الشراء التجريبيين (المعرفات من الخادم) */
let purchasingPages: string[] = [];
/** بوابة الشريك: مالك المقهى التجريبي ينضم للبرنامج في البداية (الانضمام مرة ثانية ما يغيّر شيء) */
const PARTNER = ['/partner', '/partner/referrals', '/partner/payouts', '/partner/activity', '/partner/library'];
/** صفحات الصالون والمؤسس تُبنى في البداية (تحتاج معرفات) */
let osPages: string[] = [];
let founderSession: Awaited<ReturnType<BrowserContext['cookies']>> = [];
/** صفحات الحجوزات بحساب الصالون التجريبي (نشاط فيه مواعيد) */
const SALON = ['/app/bookings', '/app/bookings/list', '/app/bookings/staff', '/app/bookings/settings', '/app/catalog'];

// دخول واحد للملف كله (بدل دخول لكل تركيبة) ثم يُعاد استخدام كوكي الجلسة
let session: Awaited<ReturnType<BrowserContext['cookies']>> = [];
let salonSession: Awaited<ReturnType<BrowserContext['cookies']>> = [];
/** صفحات الصالون العامة: المتجر، صفحة الحجز بخدمة مختارة، وصفحة حجز عميل حقيقي */
let salonPublic: string[] = [];
test.beforeAll(async ({ browser }, info) => {
  const ctx = await browser.newContext({ baseURL: info.project.use.baseURL });
  await apiLogin(ctx.request, requireEnv('E2E_OWNER_IDENTIFIER'), requireEnv('E2E_OWNER_PASSWORD'));
  session = (await ctx.cookies()).filter((c) => c.name === 'tsn_session');
  expect(session, 'session cookie').toHaveLength(1);
  const joined = await ctx.request.post('/api/partners/join', { headers: CSRF, data: { acceptTerms: true } });
  expect(joined.ok(), await joined.text()).toBeTruthy();
  const cams = (await (await ctx.request.get('/api/cameras', { headers: CSRF })).json()) as { cameras: { id: string; name: string }[] };
  const demoCamera = cams.cameras.find((c) => c.name === 'كاميرا الكاونتر (تجريبية)');
  expect(demoCamera, 'demo camera from the seed').toBeTruthy();
  cameraPages = [`/app/cameras/${demoCamera!.id}`];
  const sups = (await (await ctx.request.get('/api/suppliers?pageSize=1', { headers: CSRF })).json()) as { items: { id: string }[] };
  const pos = (await (await ctx.request.get('/api/purchase-orders?pageSize=1', { headers: CSRF })).json()) as { items: { id: string }[] };
  expect(sups.items[0] && pos.items[0], 'demo supplier and purchase order from the seed').toBeTruthy();
  purchasingPages = [`/app/purchasing/suppliers/${sups.items[0]!.id}`, `/app/purchasing/orders/${pos.items[0]!.id}`];
  await ctx.close();

  // TASANAD OS بحساب المؤسس: النظرة العامة وصفحات الشركاء
  const founder = await browser.newContext({ baseURL: info.project.use.baseURL });
  const fl = await founder.request.post('/api/auth/login', { headers: CSRF, data: { identifier: requireEnv('E2E_FOUNDER_EMAIL'), password: requireEnv('E2E_FOUNDER_PASSWORD') } });
  expect(fl.ok(), await fl.text()).toBeTruthy();
  founderSession = (await founder.cookies()).filter((c) => c.name === 'tsn_session');
  expect(founderSession, 'founder session cookie').toHaveLength(1);
  const partners = (await (await founder.request.get('/api/os/partners', { headers: CSRF })).json()) as { partners: { id: string }[] };
  expect(partners.partners.length).toBeGreaterThan(0);
  osPages = ['/os', '/os/partners', '/os/partners/payouts', `/os/partners/${partners.partners[0]!.id}`];
  await founder.close();

  const salon = await browser.newContext({ baseURL: info.project.use.baseURL });
  const slug = requireEnv('E2E_SALON_SLUG');
  await apiLogin(salon.request, requireEnv('E2E_SALON_IDENTIFIER'), requireEnv('E2E_SALON_PASSWORD'));
  salonSession = (await salon.cookies()).filter((c) => c.name === 'tsn_session');
  expect(salonSession, 'salon session cookie').toHaveLength(1);
  // حجز من اللوحة بعد أسبوع في أول وقت متاح لأي موظف، لعرض صفحة العميل
  const store = (await (await salon.request.get(`/api/store/${slug}`)).json()) as { branches: { id: string }[] };
  const branchId = store.branches[0]!.id;
  const opts = (await (await salon.request.get(`/api/store/${slug}/booking?branchId=${branchId}`)).json()) as { today: string; services: { id: string }[] };
  const serviceId = opts.services[0]!.id;
  const date = new Date(Date.parse(`${opts.today}T12:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10);
  const slots = (await (await salon.request.get(`/api/store/${slug}/booking/availability?branchId=${branchId}&serviceId=${serviceId}&date=${date}`)).json()) as { slots: string[] };
  const r = await salon.request.post('/api/bookings', {
    headers: CSRF,
    data: { id: crypto.randomUUID(), branchId, serviceId, resourceId: null, startsAt: slots.slots[0], customer: { name: 'عميلة العرض' } },
  });
  expect(r.ok(), await r.text()).toBeTruthy();
  const { manageToken } = (await r.json()) as { manageToken: string };
  salonPublic = [`/store/${slug}`, `/store/${slug}/book?branchId=${branchId}&serviceId=${serviceId}`, `/booking/${manageToken}`];
  await salon.close();
});

async function checkPage(page: Page, path: string, locale: 'ar' | 'en', theme: 'light' | 'dark') {
  await page.goto(path);
  await page.waitForLoadState('networkidle');
  const html = page.locator('html');
  await expect(html).toHaveAttribute('dir', locale === 'ar' ? 'rtl' : 'ltr');
  await expect(html).toHaveAttribute('lang', locale);
  await expect(html).toHaveAttribute('data-theme', theme);
  await expectNoHorizontalOverflow(page);

  // الأرقام والمبالغ معزولة باتجاه LTR فلا تنقلب داخل النص العربي
  const bad = await page.evaluate(() =>
    [...document.querySelectorAll('.num')]
      .filter((el) => {
        const cs = getComputedStyle(el);
        return cs.direction !== 'ltr' || !cs.unicodeBidi.includes('isolate');
      })
      .map((el) => el.textContent),
  );
  expect(bad, `numbers without LTR isolation on ${path}`).toEqual([]);

  // لا نص مقصوص داخل الأزرار والروابط في الشريط العلوي/الجانبي
  const clipped = await page.evaluate(() =>
    [...document.querySelectorAll('header a, header button, nav a, nav button')]
      .filter((el) => (el as HTMLElement).offsetParent !== null && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflow !== 'visible')
      .map((el) => el.textContent?.trim()),
  );
  expect(clipped, `clipped header/nav text on ${path}`).toEqual([]);

  // خلفية الصفحة تتبع الوضع (فاتح = فاتحة، داكن = داكنة)
  const bgLum = await page.evaluate(() => {
    const m = getComputedStyle(document.body).backgroundColor.match(/\d+(\.\d+)?/g)!.map(Number);
    return (0.2126 * m[0]! + 0.7152 * m[1]! + 0.0722 * m[2]!) / 255;
  });
  if (theme === 'dark') expect(bgLum).toBeLessThan(0.35);
  else expect(bgLum).toBeGreaterThan(0.75);
}

for (const viewport of [
  { name: 'mobile', width: 390, height: 844 },
  { name: 'desktop', width: 1280, height: 900 },
]) {
  test.describe(`scenario 20 — ${viewport.name}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    for (const locale of ['ar', 'en'] as const) {
      for (const theme of ['light', 'dark'] as const) {
        test(`${locale}/${theme}: public + merchant + partner + booking + OS pages`, async ({ page, context, baseURL }) => {
          // ٤٧ صفحة لكل تركيبة: وقت أطول من الافتراضي
          test.setTimeout(360_000);
          await context.addCookies([
            { name: 'tsn_locale', value: locale, url: baseURL! },
            { name: 'tsn_theme', value: theme, url: baseURL! },
          ]);
          for (const p of PUBLIC) await checkPage(page, p, locale, theme);
          for (const p of salonPublic) await checkPage(page, p, locale, theme);

          await context.addCookies(session);
          for (const p of MERCHANT) await checkPage(page, p, locale, theme);
          for (const p of cameraPages) await checkPage(page, p, locale, theme);
          for (const p of purchasingPages) await checkPage(page, p, locale, theme);
          for (const p of PARTNER) await checkPage(page, p, locale, theme);

          // نفس اسم الكوكي: جلسة الصالون تحل محل جلسة المقهى
          await context.addCookies(salonSession);
          for (const p of SALON) await checkPage(page, p, locale, theme);

          await context.addCookies(founderSession);
          for (const p of osPages) await checkPage(page, p, locale, theme);
        });
      }
    }
  });
}

test('scenario 20: toggles switch language and theme in place', async ({ page }) => {
  await page.goto('/pricing');
  const html = page.locator('html');
  await expect(html).toHaveAttribute('dir', 'rtl');
  // سعر باقة «نمو» الافتراضية يظهر بترتيب صحيح في اللغتين
  await expect(page.getByTestId('quote-summary')).toContainText('1,680');

  await page.getByTestId('toggle-locale').first().click();
  await expect(html).toHaveAttribute('dir', 'ltr');
  await expect(html).toHaveAttribute('lang', 'en');
  await expect(page.getByTestId('quote-summary')).toContainText('1,680');
  await expectNoHorizontalOverflow(page);

  // حسب الجهاز ← داكن ← فاتح
  await page.getByTestId('toggle-theme').first().click();
  await expect(html).toHaveAttribute('data-theme', 'dark');
  await page.getByTestId('toggle-theme').first().click();
  await expect(html).toHaveAttribute('data-theme', 'light');

  // الاختيار محفوظ بعد إعادة التحميل
  await page.reload();
  await expect(html).toHaveAttribute('dir', 'ltr');
  await expect(html).toHaveAttribute('data-theme', 'light');
  await page.getByTestId('toggle-locale').first().click();
  await expect(html).toHaveAttribute('dir', 'rtl');
});
