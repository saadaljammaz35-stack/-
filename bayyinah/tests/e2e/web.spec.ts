import { type Page, expect, test } from "@playwright/test";

const PASSWORD = "Truth-Before-Trust-2026";
const unique = (p: string) => `${p}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}@example.com`;

async function register(page: Page, name = "Sara", locale: "ar" | "en" = "ar") {
  await page.goto(`/${locale}/register`);
  await page.locator("#display_name").fill(name);
  await page.locator("#email").fill(unique("e2e"));
  await page.locator("#password").fill(PASSWORD);
  for (const cb of await page.locator('input[type="checkbox"]').all()) {
    const label = await cb.evaluate((el) => (el.labels?.[0]?.textContent ?? ""));
    if (!/18/.test(label)) await cb.check();
  }
  await page.locator('form button[type="submit"]').click();
  await page.waitForURL(new RegExp(`/${locale}/app$`));
}

test.describe("public site", () => {
  test("Arabic is RTL with the required headline; English is LTR", async ({ page }) => {
    await page.goto("/ar");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.locator("html")).toHaveAttribute("lang", "ar");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("في عالم يستطيع فيه الذكاء الاصطناعي تقليد الحقيقة");
    await expect(page.getByRole("link", { name: "افحص محتوى" })).toBeVisible();
    await expect(page.getByRole("link", { name: "اكتشف التقنية" })).toBeVisible();
    await page.goto("/en");
    await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
  });

  test("root redirects to Arabic and security headers are set", async ({ page }) => {
    const res = await page.goto("/");
    expect(page.url()).toMatch(/\/ar$/);
    const headers = res!.headers();
    expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(headers["x-frame-options"]).toBe("DENY");
  });

  test("theme toggle switches to dark and persists", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto("/en");
    const toggle = page.getByRole("button", { name: /Theme/ });
    await toggle.click(); // system -> light
    await toggle.click(); // light -> dark
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  });

  test("skip link and single h1 on every public page", async ({ page }) => {
    for (const path of ["/ar", "/ar/about", "/ar/technology", "/ar/how-it-works", "/ar/research", "/ar/privacy", "/ar/faq", "/ar/contact", "/ar/demo"]) {
      await page.goto(path);
      await expect(page.locator("h1")).toHaveCount(1);
      await page.keyboard.press("Tab");
      await expect(page.locator(".skip-link")).toBeFocused();
    }
  });

  test("contact form submits for real", async ({ page }) => {
    await page.goto("/en/contact");
    await page.locator("#c-name").fill("E2E Tester");
    await page.locator("#c-email").fill("tester@example.com");
    await page.locator("#c-message").fill("Interested in a research collaboration on Arabic fraud detection.");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByText("Your message arrived")).toBeVisible();
  });
});

test.describe("account and analysis", () => {
  test("register, analyse a scam message, see explained evidence, export, delete", async ({ page }) => {
    await register(page);
    await page.goto("/ar/app/scan/text");
    await page.locator("#scan-text").fill("عميلنا العزيز، معك موظف من البنك. سيتم إيقاف حسابك خلال ساعة، أرسل لي رمز التحقق اللي وصلك");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "ابدأ التحليل" }).click();
    await page.waitForURL(/\/ar\/app\/analyses\/[0-9a-f-]{36}$/);
    await expect(page.getByText("خطر مرتفع").first()).toBeVisible({ timeout: 150_000 });
    await expect(page.locator("mark.evidence").first()).toBeVisible();
    await expect(page.getByText("ليس احتمالًا معايرًا", { exact: false })).toBeVisible();
    const report = page.getByRole("link", { name: "تقرير قابل للطباعة (HTML)" });
    const href = await report.getAttribute("href");
    const res = await page.request.get(href!);
    expect(res.status()).toBe(200);
    expect(await res.text()).toContain('dir="rtl"');
    await page.getByRole("button", { name: "حذف التحليل والملفات" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "حذف" }).click();
    await page.waitForURL(/\/ar\/app\/analyses$/);
  });

  test("unauthenticated app access redirects to login with a safe next", async ({ page }) => {
    await page.goto("/en/app/settings");
    await page.waitForURL(/\/en\/login\?next=/);
    expect(new URL(page.url()).searchParams.get("next")).toBe("/en/app/settings");
  });

  test("bottom navigation on phones @mobile", async ({ page }) => {
    await register(page, "Mobile");
    const nav = page.locator("nav").filter({ has: page.getByRole("link", { name: "فحص جديد" }) }).last();
    await expect(nav).toBeVisible();
    await nav.getByRole("link", { name: "السجل" }).click();
    await page.waitForURL(/\/ar\/app\/analyses$/);
  });
});

test.describe("trust circle", () => {
  test("pairing by invite code and challenge-response across two accounts", async ({ browser }) => {
    const owner = await (await browser.newContext()).newPage();
    const contact = await (await browser.newContext()).newPage();
    await register(owner, "Owner", "en");
    await register(contact, "Brother", "en");
    await owner.goto("/en/app/trust");
    await owner.locator("#label").fill("Brother");
    await owner.getByRole("button", { name: "Create invite code" }).click();
    const code = (await owner.locator("code").first().textContent())!.trim();
    await contact.goto("/en/app/trust");
    await contact.locator("#code").fill(code);
    await contact.getByRole("button", { name: "Accept invitation" }).click();
    await owner.reload();
    await owner.locator("#summary").fill("A call claiming to be my brother asking for 5,000 SAR");
    await owner.getByRole("button", { name: "Send verification request" }).click();
    await contact.reload();
    const shown = (await contact.locator("p.font-mono").first().textContent())!.trim();
    expect(shown).toMatch(/^\d{6}$/);
    await owner.reload();
    // Both the invite form and the challenge form name their field "code": target by label.
    await owner.getByLabel("Type the code the caller read out").fill(shown);
    await owner.getByRole("button", { name: "Check code" }).click();
    await expect(owner.getByText("Correct code")).toBeVisible();
  });
});
