import { expect, test } from '@playwright/test';
import { Phone } from './phone.ts';

test.describe('أول إثبات نجاح (القسم 38)', () => {
  test('حسابان: مهمة 50، حوالة 20، ثم إغلاق وفتح بلا أي تكرار', async ({ browser }) => {
    const [salem, noura] = await Promise.all([Phone.open(browser), Phone.open(browser)]);
    await Promise.all([salem.register('سالم', 'falcon'), noura.register('نورة', 'star')]);
    await noura.enterHome();
    await noura.shows('home-balance', '0 ر.س');
    const nouraNo = await noura.publicNo();

    // المهمة: الحل الغلط يشرح الفرق ولا يعطي شي، والصحيح ينزل 50 مرة وحدة.
    await salem.tap('start-task');
    await salem.tap('accept-task');
    await salem.see('submit-task');
    const { right, wrong } = await salem.shipments();
    await salem.tap(wrong);
    await salem.tap('submit-task');
    await salem.see('task-wrong');
    await salem.tap(right);
    await salem.tap('submit-task');
    await salem.see('task-completed');
    await salem.shows('reward-title', 'وصلتك مكافأة المهمة');
    await salem.shows('reward-amount', '+50 ر.س');
    await salem.tap('back-home');
    await salem.shows('home-balance', '50 ر.س');

    // المستفيد والمراجعة: ما ينخصم شي قبل التأكيد.
    await salem.openTransfer();
    await salem.addBeneficiary(nouraNo);
    await salem.review('20');
    await salem.shows('review-name', 'نورة');
    await salem.shows('review-amount', '20 ر.س');
    await salem.shows('review-debit', /20 ر\.س/);
    await salem.shows('review-after', '30 ر.س');
    await salem.see('nothing-debited');
    await noura.shows('home-balance', '0 ر.س');

    await salem.tap('confirm-transfer');
    await salem.see('receipt');
    await salem.shows('receipt-title', 'تم التحويل');
    const reference = await salem.text('reference');

    // نورة توصلها الحوالة وهي فاتحة جوالها، بلا تحديث يدوي.
    await noura.see('toast');
    await noura.shows('home-balance', '20 ر.س');

    await Promise.all([salem.reopen(), noura.reopen()]);
    await salem.shows('home-balance', '30 ر.س');
    await noura.shows('home-balance', '20 ر.س');

    for (const phone of [salem, noura]) {
      await phone.tap('home-balance-card');
      await phone.tap('bank-tab-more');
      await phone.tap('bank-statement');
      await phone.see('transactions');
    }
    await expect.poll(() => salem.rows()).toHaveLength(2);
    const [sent, reward] = await salem.rows();
    expect(sent).toContain('حوالة إلى نورة');
    expect(sent).toContain('20');
    expect(reward).toContain('مكافأة مهمة');
    await expect.poll(() => noura.rows()).toHaveLength(1);
    expect((await noura.rows())[0]).toContain('حوالة من سالم');

    // إيصال واحد بالمرجع نفسه عند الطرفين.
    for (const phone of [salem, noura]) {
      await phone.tapRow('entry-row', /حوالة/);
      await phone.see('transaction-details');
      expect(await phone.text('reference')).toBe(reference);
    }
    await Promise.all([salem.close(), noura.close()]);
  });

  test('نسخة العرض المعزولة: 36,750 ثم 35,750', async ({ browser }) => {
    const phone = await Phone.open(browser);
    await phone.tap('start-demo');
    await phone.see('home');
    await phone.see('demo-tag');
    await phone.shows('home-balance', '36,750 ر.س');
    await phone.openTransfer();
    await expect(phone.id('review-transfer')).toBeDisabled();
    await phone.tap('preset-1000');
    await phone.shows('fee', 'مجانًا');
    await phone.shows('balance-after', '35,750 ر.س');
    await phone.tap('review-transfer');
    await phone.shows('review-name', 'فهد');
    await phone.tap('confirm-transfer');
    await phone.see('receipt');
    await phone.reopen();
    await phone.shows('home-balance', '35,750 ر.س');
    await phone.close();
  });

  test('عالم العرض ما يشوف عالم اللعب ولا العكس', async ({ browser }) => {
    const [player, visitor] = await Promise.all([Phone.open(browser), Phone.open(browser)]);
    await player.register('لاعب حقيقي');
    await player.enterHome();
    const publicNo = await player.publicNo();
    await visitor.tap('start-demo');
    await visitor.openTransfer();
    await visitor.fill('player-search', publicNo);
    await visitor.see('search-empty');
    await Promise.all([player.close(), visitor.close()]);
  });
});
