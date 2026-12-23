import { type Browser, expect, type Route, test } from '@playwright/test';
import { Phone } from './phone.ts';

/** لاعب معه 50 ومستفيد محفوظ، واقف على شاشة المراجعة بمبلغ 20. */
async function readyToConfirm(browser: Browser): Promise<{ sender: Phone; receiver: Phone }> {
  const [sender, receiver] = await Promise.all([Phone.open(browser), Phone.open(browser)]);
  await Promise.all([sender.register('مرسل'), receiver.register('مستلم', 'palm')]);
  await receiver.enterHome();
  const publicNo = await receiver.publicNo();
  await sender.earnFifty();
  await sender.tap('back-home');
  await sender.openTransfer();
  await sender.addBeneficiary(publicNo);
  await sender.review('20');
  return { sender, receiver };
}

const isConfirm = (route: Route) => route.request().method() === 'POST';

async function expectOneDebit({ sender, receiver }: { sender: Phone; receiver: Phone }) {
  await sender.reopen();
  await sender.shows('home-balance', '30 ر.س');
  await receiver.shows('home-balance', '20 ر.س');
  await sender.tap('home-balance-card');
  await sender.tap('bank-tab-more');
  await sender.tap('bank-statement');
  await expect.poll(() => sender.rows()).toHaveLength(2);
  await Promise.all([sender.close(), receiver.close()]);
}

test('ضاع الرد بعد التنفيذ: نشيّك بنفس المرجع ونطلع نفس الإيصال', async ({ browser }) => {
  const pair = await readyToConfirm(browser);
  const { sender } = pair;
  let sent = 0;
  await sender.context.route('**/v1/transfers', async (route) => {
    if (!isConfirm(route)) return route.fallback();
    sent += 1;
    await route.fetch();
    await route.abort('connectionreset');
  });
  await sender.tap('confirm-transfer');
  await sender.see('receipt');
  await sender.shows('receipt-title', 'تم التحويل');
  expect(sent).toBe(1);
  await expectOneDebit(pair);
});

test('الطلب ما وصل: ما نقول فشل، والإعادة بضغطة اللاعب وبنفس المرجع', async ({ browser }) => {
  const pair = await readyToConfirm(browser);
  const { sender, receiver } = pair;
  const keys: (string | undefined)[] = [];
  let down = true;
  await sender.context.route('**/v1/transfers', async (route) => {
    if (!isConfirm(route)) return route.fallback();
    keys.push(route.request().headers()['idempotency-key']);
    if (down) return route.abort('internetdisconnected');
    return route.fallback();
  });
  await sender.tap('confirm-transfer');
  await sender.see('transfer-checking');
  await sender.see('resend-transfer');
  await receiver.shows('home-balance', '0 ر.س');
  // ما فيه إعادة إرسال آلية مهما طال الانتظار.
  await sender.page.waitForTimeout(3_000);
  expect(keys).toHaveLength(1);
  down = false;
  await sender.tap('resend-transfer');
  await sender.see('receipt');
  expect(keys).toHaveLength(2);
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toBe(keys[0]);
  await expectOneDebit(pair);
});

test('انقفل التطبيق والحوالة في الطريق: يفتح على نتيجتها', async ({ browser }) => {
  const pair = await readyToConfirm(browser);
  const { sender } = pair;
  await sender.context.route('**/v1/transfers', async (route) => {
    if (!isConfirm(route)) return route.fallback();
    await route.fetch();
    // الرد ما يوصل أبداً، والاعتراض يبقى: إزالته تكمل الطلب المعلّق وتوصل الرد للصفحة القديمة.
  });
  await sender.tap('confirm-transfer');
  await sender.see('transfer-sending');
  await expect(pair.receiver.id('home-balance')).toContainText('20');
  await sender.reopen();
  await sender.see('receipt');
  await sender.shows('receipt-title', 'تم التحويل');
  await expectOneDebit(pair);
});

test('ضغطتان سريعتان على التأكيد: حوالة وحدة', async ({ browser }) => {
  const pair = await readyToConfirm(browser);
  await pair.sender.id('confirm-transfer').dblclick();
  await pair.sender.see('receipt');
  await expectOneDebit(pair);
});

test('انتهى العرض: ما يتأكد إلا بعرض جديد يراجعه اللاعب', async ({ browser }) => {
  const [sender, receiver] = await Promise.all([Phone.open(browser), Phone.open(browser)]);
  await Promise.all([sender.register('مرسل'), receiver.register('مستلم')]);
  await receiver.enterHome();
  const publicNo = await receiver.publicNo();
  await sender.earnFifty();
  await sender.tap('back-home');
  await sender.openTransfer();
  await sender.addBeneficiary(publicNo);
  let shorten = true;
  await sender.context.route('**/v1/transfers/quote', async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { expiresAt: string };
    if (shorten) body.expiresAt = new Date(Date.now() + 2_500).toISOString();
    await route.fulfill({ response, json: body });
  });
  await sender.review('20');
  await sender.see('quote-expired');
  await expect(sender.page.getByTestId('confirm-transfer')).toHaveCount(0);
  shorten = false;
  await sender.tap('renew-quote');
  await sender.see('confirm-transfer');
  await receiver.shows('home-balance', '0 ر.س');
  await sender.tap('confirm-transfer');
  await sender.see('receipt');
  await receiver.shows('home-balance', '20 ر.س');
  await Promise.all([sender.close(), receiver.close()]);
});

test('الرصيد انصرف من جهاز ثاني: رفض واضح، والمستفيد والمبلغ باقيين', async ({ browser }) => {
  const [first, receiver] = await Promise.all([Phone.open(browser), Phone.open(browser)]);
  const [{ username }] = await Promise.all([
    first.register('صاحب جهازين'),
    receiver.register('مستلم'),
  ]);
  await receiver.enterHome();
  const publicNo = await receiver.publicNo();
  await first.earnFifty();
  await first.tap('back-home');
  await first.openTransfer();
  await first.addBeneficiary(publicNo);
  await first.review('40');

  const second = await Phone.open(browser);
  await second.login(username);
  await second.see('home');
  await second.openTransfer();
  await second.tap(`beneficiary-${publicNo}`);
  await second.review('30');
  await second.tap('confirm-transfer');
  await second.see('receipt');

  await first.tap('confirm-transfer');
  await first.see('transfer-rejected');
  await expect(first.id('transfer-rejected')).toContainText('رصيدك ما يكفي');
  await first.tap('edit-again');
  await first.see('transfer');
  await expect(first.id('amount')).toHaveValue('40.00');
  await expect(first.id(`beneficiary-${publicNo}`)).toHaveAttribute('aria-checked', 'true');
  await first.see('amount-problem');
  await first.fill('amount', '20');
  await expect(first.id('review-transfer')).toBeEnabled();
  await receiver.shows('home-balance', '30 ر.س');
  await Promise.all([first.close(), second.close(), receiver.close()]);
});

test('بلا اتصال: آخر تحديث ظاهر، والتأكيد موقوف لين يرجع', async ({ browser }) => {
  const { sender, receiver } = await readyToConfirm(browser);
  await sender.context.setOffline(true);
  await expect(sender.id('confirm-transfer')).toBeDisabled({ timeout: 35_000 });
  await sender.tap('edit-transfer');
  await sender.tap('back');
  await sender.see('bank');
  await sender.shows('bank-balance', '50 ر.س');
  await expect(sender.page.getByText('ما فيه اتصال').last()).toBeVisible();
  await sender.context.setOffline(false);
  await expect(sender.page.getByText('ما فيه اتصال')).toHaveCount(0, { timeout: 35_000 });
  await sender.tap('bank-tile-transfer');
  await expect(sender.id('amount')).toHaveValue('20.00');
  await sender.tap('review-transfer');
  await sender.tap('confirm-transfer');
  await sender.see('receipt');
  await receiver.shows('home-balance', '20 ر.س');
  await Promise.all([sender.close(), receiver.close()]);
});
