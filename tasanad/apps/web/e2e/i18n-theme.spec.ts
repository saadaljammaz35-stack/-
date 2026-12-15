import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { apiLogin, expectNoHorizontalOverflow, requireEnv } from './helpers';

/**
 * سيناريو 20: تغيير اللغة والوضع الليلي بدون قص أو أرقام مقلوبة أو تداخل.
 * يمر على الصفحات العامة وصفحات التاجر بكل تركيبة (عربي/إنجليزي × فاتح/داكن) وعلى عرض جوال وسطح مكتب.
 */
const PUBLIC = ['/', '/pricing', '/login', '/signup'];
const MERCHANT = ['/app', '/app/pos', '/app/orders', '/app/reports', '/app/inventory', '/app/accounting', '/app/staff', '/app/gift-cards', '/app/billing'];

// دخول واحد للملف كله (بدل دخول لكل تركيبة) ثم يُعاد استخدام كوكي الجلسة
let session: Awaited<ReturnType<BrowserContext['cookies']>> = [];
test.beforeAll(async ({ browser }, info) => {
  const ctx = await browser.newContext({ baseURL: info.project.use.baseURL });
  await apiLogin(ctx.request, requireEnv('E2E_OWNER_IDENTIFIER'), requireEnv('E2E_OWNER_PASSWORD'));
  session = (await ctx.cookies()).filter((c) => c.name === 'tsn_session');
  expect(session, 'session cookie').toHaveLength(1);
  await ctx.close();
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
        test(`${locale}/${theme}: public + merchant pages`, async ({ page, context, baseURL }) => {
          await context.addCookies([
            { name: 'tsn_locale', value: locale, url: baseURL! },
            { name: 'tsn_theme', value: theme, url: baseURL! },
          ]);
          for (const p of PUBLIC) await checkPage(page, p, locale, theme);

          await context.addCookies(session);
          for (const p of MERCHANT) await checkPage(page, p, locale, theme);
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
