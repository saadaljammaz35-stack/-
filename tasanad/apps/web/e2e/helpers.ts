import { expect, type APIRequestContext, type Page } from '@playwright/test';

export function randomPhone(): string {
  return `05${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
}

export function toE164(local: string): string {
  return `+966${local.slice(1)}`;
}

/** يقرأ آخر رمز تحقق من صندوق الرسائل التجريبي (متاح في التطوير فقط). */
export async function latestOtp(request: APIRequestContext, phoneE164: string): Promise<string> {
  for (let i = 0; i < 20; i++) {
    const r = await request.get('/api/dev/outbox');
    expect(r.ok(), 'dev outbox must be enabled for e2e').toBeTruthy();
    const body = (await r.json()) as { messages: { recipient: string; template: string; payload: { code?: string } }[] };
    const m = body.messages.find((x) => x.recipient === phoneE164 && x.template === 'OTP' && x.payload.code);
    if (m?.payload.code) return m.payload.code;
    await new Promise((res) => setTimeout(res, 250));
  }
  throw new Error(`no OTP for ${phoneE164}`);
}

export async function login(page: Page, identifier: string, password: string) {
  await page.goto('/login');
  await page.getByTestId('login-identifier').fill(identifier);
  await page.getByTestId('login-password').fill(password);
  await page.getByTestId('login-submit').click();
}

/** لا تمرير أفقي: لا قص ولا تداخل يخرج عن عرض الصفحة. */
export async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, `horizontal overflow on ${page.url()}`).toBeLessThanOrEqual(1);
}

export function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is required for this e2e test`);
  return v;
}
