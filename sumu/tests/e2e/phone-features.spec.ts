import { expect, test } from '@playwright/test';
import { PASSWORD, Phone, url } from './phone.ts';

/** ترتيب الأيقونات كما يراه اللاعب: يمين لليسار ثم من فوق لتحت. */
async function order(phone: Phone, prefix = 'app-'): Promise<string[]> {
  return phone.page.locator(`[data-testid^="${prefix}"]`).evaluateAll(
    (tiles, cut) =>
      tiles
        .filter((tile) => tile.getClientRects().length > 0)
        .map((tile) => ({
          id: (tile.getAttribute('data-testid') ?? '').slice(cut),
          box: tile.getBoundingClientRect(),
        }))
        .sort((a, b) =>
          Math.abs(a.box.top - b.box.top) > 20 ? a.box.top - b.box.top : b.box.right - a.box.right,
        )
        .map(({ id }) => id),
    prefix.length,
  );
}

async function openArrange(phone: Phone): Promise<void> {
  await phone.tap('open-arrange');
  await phone.see('arrange');
}

test.describe('ترتيب التطبيقات (القسم 5)', () => {
  test('تبديل بضغطتين: «إلغاء» ما يغيّر، و«تم» ينحفظ بعد إعادة الفتح', async ({ browser }) => {
    const phone = await Phone.open(browser);
    await phone.tap('start-demo');
    await phone.see('home');
    const before = await order(phone);
    const [first, second] = [before[0]!, before[5]!];

    await openArrange(phone);
    await phone.tap(`tile-${first}`);
    await phone.shows('arrange-message', /^اخترت /);
    await phone.tap(`tile-${second}`);
    await phone.shows('arrange-message', /^تبدّل /);
    await phone.tap('arrange-cancel');
    await phone.see('home');
    expect(await order(phone)).toEqual(before);

    await openArrange(phone);
    await phone.tap(`tile-${first}`);
    await phone.tap(`tile-${second}`);
    await phone.tap('arrange-done');
    await phone.see('home');
    const swapped = before.map((id) => (id === first ? second : id === second ? first : id));
    await expect.poll(() => order(phone)).toEqual(swapped);
    await phone.reopen();
    await phone.see('home');
    await expect.poll(() => order(phone)).toEqual(swapped);

    await openArrange(phone);
    await phone.tap('arrange-reset');
    await phone.tap('arrange-done');
    await expect.poll(() => order(phone)).toEqual(before);
    await phone.close();
  });

  test('سحب بعد ضغطة مطوّلة، وإزالة اختصار ما تمس البيانات', async ({ browser }) => {
    const phone = await Phone.open(browser);
    await phone.tap('start-demo');
    await phone.see('home');
    await openArrange(phone);
    const before = await order(phone, 'tile-');
    const [from, to] = await Promise.all(
      [before[0]!, before[2]!].map((id) => phone.id(`tile-${id}`).boundingBox()),
    );
    const mouse = phone.page.mouse;
    await mouse.move(from!.x + from!.width / 2, from!.y + 30);
    await mouse.down();
    await phone.page.waitForTimeout(350);
    await mouse.move(to!.x + to!.width / 2, to!.y + 32, { steps: 12 });
    await mouse.up();
    const moved = [before[1]!, before[2]!, before[0]!, ...before.slice(3)];
    await expect.poll(() => order(phone, 'tile-')).toEqual(moved);

    // البنك ثابت، وغيره ينشال من الشاشة ويرجع من «كل التطبيقات».
    for (const pinned of ['main_bank', 'identity'])
      await expect(phone.page.getByTestId(`remove-${pinned}`)).toHaveCount(0);
    const gone = 'contracts';
    await phone.tap(`remove-${gone}`);
    await phone.tap('arrange-done');
    await phone.see('home');
    await expect.poll(() => order(phone)).not.toContain(gone);
    await phone.shows('home-balance', '36,750 ر.س');
    await phone.tap('open-all-apps');
    await phone.tap(`pin-${gone}`);
    await phone.tap('back');
    await expect.poll(() => order(phone)).toContain(gone);
    await phone.close();
  });
});

test('إخفاء الأرصدة يشمل كل الشاشات وقارئ الشاشة، ويبقى بعد إعادة الفتح', async ({ browser }) => {
  const phone = await Phone.open(browser);
  await phone.tap('start-demo');
  await phone.shows('home-balance', '36,750 ر.س');
  await phone.tap('toggle-balance');
  await expect(phone.id('home-balance')).toHaveAttribute('aria-label', /مخفي/);
  await phone.reopen();
  await expect(phone.id('home-balance')).toHaveAttribute('aria-label', /مخفي/);
  const leaks = () =>
    phone.page.evaluate(() => {
      const shown = [...document.querySelectorAll('*')].filter(
        (element) => element.getClientRects().length > 0,
      );
      return shown.flatMap((element) => {
        const own = [...element.childNodes]
          .filter((node) => node.nodeType === Node.TEXT_NODE)
          .map((node) => node.textContent ?? '');
        return [...own, element.getAttribute('aria-label') ?? ''].filter((text) =>
          /36[,.]?750|64[,.]?000|100[,.]?000/.test(text),
        );
      });
    });
  expect(await leaks()).toEqual([]);
  await phone.tap('home-balance-card');
  await phone.see('bank');
  expect(await leaks()).toEqual([]);
  await phone.tap('bank-tab-accounts');
  await phone.see('accounts');
  expect(await leaks()).toEqual([]);
  await phone.tap('bank-tab-index');
  await phone.tap('entry-row');
  await phone.see('transaction-details');
  expect(await leaks()).toEqual([]);
  await phone.close();
});

test('كشف الحساب: تصنيف الداخل والخارج، وتفاصيل كل عملية بمرجعها', async ({ browser }) => {
  const phone = await Phone.open(browser);
  await phone.tap('start-demo');
  await phone.tap('home-balance-card');
  await phone.see('bank');
  await phone.page.getByText('عرض الكل').last().click();
  await phone.see('transactions');
  await expect.poll(() => phone.rows()).toHaveLength(4);
  await phone.page.getByRole('radio', { name: 'خارج' }).click();
  await expect.poll(() => phone.rows()).toHaveLength(1);
  expect((await phone.rows())[0]).toContain('شراء استوديو');
  await phone.page.getByRole('radio', { name: 'داخل' }).click();
  await expect.poll(() => phone.rows()).toHaveLength(3);
  await phone.tapRow('entry-row', /راتب/);
  await phone.see('transaction-details');
  expect(await phone.text('reference')).toMatch(/^SM-/);
  await phone.tap('copy-reference');
  expect(await phone.page.evaluate(() => navigator.clipboard.readText())).toMatch(/^SM-/);
  await phone.close();
});

test('نسيت كلمة المرور: رمز الاستعادة يرجّع الحساب ويطلّع الأجهزة القديمة', async ({ browser }) => {
  const old = await Phone.open(browser);
  const { username, code } = await old.register('ناسي');
  await old.enterHome();
  const fresh = await Phone.open(browser);
  await fresh.tap('go-login');
  await fresh.fill('username', username);
  await fresh.fill('password', 'wrong-wrong-1');
  await fresh.tap('submit-login');
  await fresh.see('login-error');
  await fresh.page.getByText('نسيت كلمة المرور').click();
  await fresh.see('recovery-code');
  await fresh.fill('username', username);
  await fresh.fill('recovery-code', code);
  await fresh.fill('password', 'river-window-77');
  await fresh.tap('submit-recover');
  await fresh.see('recovery-code-value');
  expect(await fresh.text('recovery-code-value')).not.toBe(code);
  await fresh.tap('code-saved');
  await fresh.see('home');

  // الجهاز القديم يطلع من نفسه، وكلمة المرور القديمة ما عاد تنفع.
  await old.see('signed-out-expired');
  await old.login(username, PASSWORD);
  await old.see('login-error');
  await Promise.all([old.close(), fresh.close()]);
});

test('الحظر يمنع التحويل، والحذف يخفي المستفيد ويبقي السجل', async ({ browser }) => {
  const [sender, other] = await Promise.all([Phone.open(browser), Phone.open(browser)]);
  await Promise.all([sender.register('مرسل'), other.register('محظوظ', 'star')]);
  await other.enterHome();
  const [otherNo] = [await other.publicNo()];
  await sender.earnFifty();
  await sender.tap('back-home');
  const senderNo = await sender.publicNo();
  await sender.openTransfer();
  await sender.addBeneficiary(otherNo);
  await sender.review('5');
  await sender.tap('confirm-transfer');
  await sender.tap('receipt-done');

  await other.openTransfer();
  await other.addBeneficiary(senderNo);
  await other.page.goto(`${url()}/bank/more`);
  await other.tap('bank-beneficiaries');
  await other.tap(`saved-${senderNo}`);
  await other.tap('block-player');
  await other.tap('confirm-action');
  await expect(other.page.getByTestId(`saved-${senderNo}`)).toHaveCount(0);

  await sender.tap('bank-tile-transfer');
  await sender.tap(`beneficiary-${otherNo}`);
  await sender.fill('amount', '5');
  await sender.see('recipient-problem');
  await expect(sender.id('review-transfer')).toBeDisabled();
  await sender.tap('back');
  await sender.tap('bank-tab-more');
  await sender.tap('bank-beneficiaries');
  await sender.tap(`saved-${otherNo}`);
  await sender.fill('nickname', 'جاري القديم');
  await sender.tap('save-nickname');
  await expect(sender.page.getByText('جاري القديم').last()).toBeVisible();
  await sender.tap(`saved-${otherNo}`);
  await sender.tap('remove-beneficiary');
  await sender.tap('confirm-action');
  await expect(sender.page.getByTestId(`saved-${otherNo}`)).toHaveCount(0);
  await sender.tap('back');
  await sender.tap('bank-transfers');
  await sender.see('transfer-history');
  await expect.poll(() => sender.rows('transfer-row')).toHaveLength(1);

  await other.page.goto(`${url()}/settings/blocked`);
  await other.tap(`unblock-${senderNo}`);
  await expect(other.page.getByTestId(`unblock-${senderNo}`)).toHaveCount(0);
  await Promise.all([sender.close(), other.close()]);
});

test('إنشاء الشخصية يكمل من نفس الخطوة بعد إغلاق التطبيق', async ({ browser }) => {
  const phone = await Phone.open(browser);
  await phone.tap('go-register');
  await phone.fill('username', `e2e_${Date.now().toString(36)}`);
  await phone.fill('password', PASSWORD);
  await phone.tap('submit-register');
  await phone.tap('code-saved');
  await phone.fill('display-name', 'واقف بالنص');
  await phone.tap('create-next');
  await phone.see('create-step-2');
  await phone.reopen();
  await phone.see('create-step-2');
  await phone.tap('create-next');
  await phone.tap('create-next');
  await phone.id('create-submit').dblclick();
  await phone.see('start');
  await phone.enterHome();
  await phone.shows('home-balance', '0 ر.س');
  await phone.tap('open-profile');
  await phone.shows('profile-name', 'واقف بالنص');
  await phone.close();
});

test('رابط لشاشة داخلية: قبل الدخول يطلب الحساب، وبعده يفتح العملية نفسها', async ({ browser }) => {
  const phone = await Phone.open(browser);
  const { username } = await phone.register('صاحب رابط');
  await phone.earnFifty();
  await phone.tap('open-reward-entry');
  await phone.see('transaction-details');
  const link = phone.page.url();
  expect(link).toMatch(/\/bank\/transactions\/[\w-]+$/);

  const stranger = await Phone.open(browser);
  await stranger.page.goto(link);
  await stranger.see('go-login');
  await stranger.createAccount('غريب');
  // الرابط يفتح وجهته بعد الدخول، لكن العملية ليست له. ورسالة البداية تنتظره في الرئيسية.
  await stranger.see('load-error');
  await expect(stranger.page.getByText('50.00')).toHaveCount(0);
  await stranger.tap('back');
  await stranger.see('start');

  const other = await Phone.open(browser);
  await other.page.goto(link);
  await other.login(username);
  await other.see('transaction-details');
  await Promise.all([phone.close(), stranger.close(), other.close()]);
});

test('حذف الحساب: يحتاج كلمة المرور والعبارة، وبعده ما ينفع الدخول', async ({ browser }) => {
  const phone = await Phone.open(browser);
  const { username } = await phone.register('راحل');
  await phone.enterHome();
  await phone.page.goto(`${url()}/settings/delete`);
  await expect(phone.id('submit-delete')).toBeDisabled();
  await phone.fill('current-password', PASSWORD);
  await phone.fill('delete-phrase', 'احذف حسابي');
  await phone.tap('submit-delete');
  await phone.see('signed-out-deleted');
  await phone.login(username);
  await phone.see('login-error');
  await phone.close();
});
