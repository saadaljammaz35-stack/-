import { randomBytes } from 'node:crypto';
import { type ApiClient, createClient } from '@sumu/contracts';
import {
  type Browser,
  type BrowserContext,
  expect,
  type Locator,
  type Page,
} from '@playwright/test';

export const url = () => process.env['E2E_URL']!;
export const PASSWORD = 'roof-olive-41';

/** أحرف اتجاه غير مرئية تلفّ الأرقام داخل النص العربي. */
const plain = (text: string) =>
  text
    .replace(/[\u200e\u200f\u2066-\u2069]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/** جوال لاعب واحد: تخزينه مستقل، وإغلاقه يعني إغلاق الصفحة مع بقاء التخزين. */
export class Phone {
  readonly context: BrowserContext;
  page: Page;
  /** أخطاء غير متوقعة في شيفرة التطبيق. كل اختبار ينتهي وهي فاضية. */
  readonly crashes: string[] = [];

  private constructor(context: BrowserContext, page: Page) {
    this.context = context;
    this.page = page;
    this.#listen(page);
  }

  #listen(page: Page): void {
    page.on('pageerror', (error) => this.crashes.push(String(error.stack ?? error)));
    page.on('console', (message) => {
      if (message.type() === 'error' && !message.text().startsWith('Failed to load resource'))
        this.crashes.push(message.text());
    });
  }

  static async open(
    browser: Browser,
    {
      width = 414,
      height = 896,
      scale = 1,
    }: { width?: number; height?: number; scale?: number } = {},
  ): Promise<Phone> {
    const context = await browser.newContext({
      viewport: { width, height },
      deviceScaleFactor: scale,
      locale: 'ar-SA',
      timezoneId: 'Asia/Riyadh',
      hasTouch: true,
      isMobile: true,
      permissions: ['clipboard-read', 'clipboard-write'],
    });
    context.setDefaultTimeout(10_000);
    const phone = new Phone(context, await context.newPage());
    await phone.page.goto(url());
    return phone;
  }

  /** إغلاق التطبيق كاملاً ثم فتحه: الذاكرة تروح، والمحفوظ في الجهاز يبقى. */
  async reopen(): Promise<void> {
    await this.page.close();
    this.page = await this.context.newPage();
    this.#listen(this.page);
    await this.page.goto(url());
  }

  async close(): Promise<void> {
    expect(this.crashes, 'أخطاء داخل التطبيق').toEqual([]);
    await this.context.close();
  }

  /** نفس حساب هذا الجوال عبر واجهة الخادم، للقراءة والمطابقة مع الشاشة. */
  async client(): Promise<ApiClient> {
    const token = await this.page.evaluate(() => localStorage.getItem('sumu.session'));
    expect(token).not.toBeNull();
    return createClient({ baseUrl: url, token: () => token, fetch: (...call) => fetch(...call) });
  }

  /** الشاشات السابقة تبقى في الشجرة تحت الحالية، فنأخذ آخر عنصر ظاهر. */
  id(testId: string): Locator {
    return this.page.getByTestId(testId).filter({ visible: true }).last();
  }

  tap = (testId: string) => this.id(testId).click();
  /** زر الهروب يقفل النافذة المفتوحة، بعد ما تصير هي اللي تسمع لوحة المفاتيح. */
  async escape(): Promise<void> {
    await expect(this.page.locator('[role="dialog"]').last()).toBeVisible();
    await this.page.keyboard.press('Escape');
  }
  /** أول صف ينطبق عليه الوصف المقروء. */
  tapRow = (testId: string, label: RegExp) =>
    this.page
      .getByTestId(testId)
      .filter({ visible: true })
      .and(this.page.getByLabel(label))
      .first()
      .click();
  fill = (testId: string, text: string) => this.id(testId).fill(text);
  see = (testId: string) => expect(this.id(testId)).toBeVisible();
  text = async (testId: string) => plain(await this.id(testId).innerText());
  /** مبلغ أو نص بعينه. المبالغ تُقارن بقيمتها، سواء كتبتها الشاشة 30 أو 30.00. */
  shows = (testId: string, text: string | RegExp) =>
    expect
      .poll(async () => (await this.text(testId)).replace(/(\d)\.00(?= ر\.س|$)/, '$1'))
      .toEqual(typeof text === 'string' ? text : expect.stringMatching(text));

  /** عناوين الصفوف كما يقرؤها قارئ الشاشة: الاسم والمبلغ والوقت. */
  async rows(testId = 'entry-row'): Promise<string[]> {
    const labels = await this.page
      .getByTestId(testId)
      .filter({ visible: true })
      .evaluateAll((rows) => rows.map((row) => row.getAttribute('aria-label') ?? ''));
    return labels.map(plain);
  }

  async register(name: string, avatar = 'falcon'): Promise<{ username: string; code: string }> {
    const account = await this.createAccount(name, avatar);
    await this.see('start');
    return account;
  }

  async createAccount(
    name: string,
    avatar = 'falcon',
  ): Promise<{ username: string; code: string }> {
    const username = `e2e_${randomBytes(5).toString('hex')}`;
    await this.tap('go-register');
    await this.fill('username', username);
    await this.fill('password', PASSWORD);
    await this.tap('submit-register');
    await this.see('recovery-code-value');
    const code = await this.text('recovery-code-value');
    await this.tap('code-saved');
    await this.fill('display-name', name);
    await this.tap(`avatar-${avatar}`);
    for (const step of [2, 3, 4]) {
      await this.tap('create-next');
      await this.see(`create-step-${step}`);
    }
    await this.tap('create-submit');
    return { username, code };
  }

  async enterHome(): Promise<void> {
    await this.tap('start-skip');
    await this.see('home');
  }

  async login(username: string, password = PASSWORD): Promise<void> {
    await this.tap('go-login');
    await this.fill('username', username);
    await this.fill('password', password);
    await this.tap('submit-login');
  }

  /** يقرأ الطلب من الشاشة كما يقرؤه اللاعب، ويطابقه مع الشحنات الثلاث. */
  async shipments(): Promise<{ right: string; wrong: string }> {
    const found = await this.page.evaluate(() => {
      const shown = (element: Element) => element.getClientRects().length > 0;
      const labels = [...document.querySelectorAll('[aria-label]')]
        .filter(shown)
        .map((element) => element.getAttribute('aria-label') ?? '');
      const wanted = ['رقم الطلب', 'الوجهة', 'المحتوى'].map((name) =>
        labels.find((label) => label.startsWith(`${name}، `))?.slice(name.length + 2),
      );
      const options = [...document.querySelectorAll('[data-testid^="shipment-"]')]
        .filter(shown)
        .map((element) => ({
          id: element.getAttribute('data-testid') ?? '',
          label: element.getAttribute('aria-label') ?? '',
        }));
      const matches = ({ label }: { label: string }) =>
        wanted.every((value) => value !== undefined && label.includes(value));
      return {
        right: options.filter(matches).map(({ id }) => id),
        wrong: options.filter((option) => !matches(option)).map(({ id }) => id),
      };
    });
    expect(found.right).toHaveLength(1);
    expect(found.wrong).toHaveLength(2);
    return { right: found.right[0]!, wrong: found.wrong[0]! };
  }

  /** من شاشة البداية إلى المكافأة. */
  async earnFifty(): Promise<void> {
    await this.tap('start-task');
    await this.tap('accept-task');
    await this.see('submit-task');
    const { right } = await this.shipments();
    await this.tap(right);
    await this.tap('submit-task');
    await this.see('task-completed');
  }

  async publicNo(): Promise<string> {
    await this.tap('open-profile');
    await this.see('profile');
    const publicNo = await this.text('public-no');
    await this.tap('back');
    await this.see('home');
    return publicNo;
  }

  async addBeneficiary(publicNo: string): Promise<void> {
    await this.fill('player-search', publicNo);
    await this.tap(`player-${publicNo}`);
    await this.tap('save-beneficiary');
    await this.see(`beneficiary-${publicNo}`);
  }

  async openTransfer(): Promise<void> {
    await this.tap('home-balance-card');
    await this.see('bank');
    await this.tap('bank-tile-transfer');
    await this.see('transfer');
  }

  /** يكتب المبلغ وينتظر عرض الخادم ثم يفتح المراجعة. */
  async review(amount: string): Promise<void> {
    await this.fill('amount', amount);
    await expect(this.id('review-transfer')).toBeEnabled();
    await this.tap('review-transfer');
    await this.see('review');
  }
}
