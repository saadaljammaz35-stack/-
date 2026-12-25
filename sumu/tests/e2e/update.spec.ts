import { expect, test } from '@playwright/test';
import { Phone } from './phone.ts';

/** يحوّل المحفوظ في الجهاز لشكل نسخة أقدم: الخانات الجديدة ناقصة منه. */
const age = (phone: Phone, sameVersion: boolean) =>
  phone.page.evaluate((keep) => {
    const key = Object.keys(localStorage).find((name) => name.startsWith('sumu.cache.'))!;
    const saved = JSON.parse(localStorage.getItem(key)!) as {
      buster: string;
      clientState: { queries: { queryKey: unknown[]; state: { data: unknown } }[] };
    };
    if (!keep) saved.buster = 'v1';
    const home = saved.clientState.queries.filter((query) => query.queryKey[0] === 'home');
    for (const query of home) query.state.data = {};
    localStorage.setItem(key, JSON.stringify(saved));
    return home.length;
  }, sameVersion);

const saved = (phone: Phone) =>
  phone.page.evaluate(() =>
    Object.entries(localStorage).some(
      ([key, value]) => key.startsWith('sumu.cache.') && String(value).includes('"home"'),
    ),
  );

test('بعد تحديث اللعبة: المحفوظ من النسخة القديمة ما يعطل الشاشة، واللاعب باقي داخل', async ({
  browser,
}) => {
  const phone = await Phone.open(browser);
  await phone.register('محدث');
  await phone.enterHome();
  await expect.poll(() => saved(phone)).toBe(true);
  expect(await age(phone, false)).toBeGreaterThan(0);
  await phone.reopen();
  await phone.see('home-balance');
  await phone.close();
});

test('محفوظ خربان لأي سبب: «جرّب مرة ثانية» تمسحه وترجع الشاشة', async ({ browser }) => {
  const phone = await Phone.open(browser);
  await phone.register('خربان');
  await phone.enterHome();
  await expect.poll(() => saved(phone)).toBe(true);
  expect(await age(phone, true)).toBeGreaterThan(0);
  // نثبت المحفوظ الخربان على الشاشة: التحديث ما يوصل قبل ما تنعرض.
  await phone.context.route('**/v1/home*', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    await route.fallback();
  });
  await phone.reopen();
  await phone.see('crash');
  await phone.context.unroute('**/v1/home*');
  await phone.tap('crash-retry');
  await phone.see('home-balance');
  // الخلل هنا مقصود ومسجل.
  phone.crashes.length = 0;
  await phone.close();
});
