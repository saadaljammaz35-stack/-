import { execFileSync } from "node:child_process";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { totp } from "./totp";

// Admin console E2E: there is no default admin. A normal account is promoted with
// the operator CLI, and the console refuses to open until TOTP MFA is enrolled.
const ADMIN_URL = process.env.BAYYINAH_ADMIN_URL ?? "http://127.0.0.1:3001";
const PYTHON = process.env.BAYYINAH_PYTHON ?? path.resolve(__dirname, "../../.venv/bin/python");
const PASSWORD = "Truth-Before-Trust-2026";

async function registerViaApi(request: import("@playwright/test").APIRequestContext, email: string) {
  const r = await request.post("/api/v1/auth/register", {
    data: { email, password: PASSWORD, display_name: "Ops", locale: "en", accept_terms: true, accept_privacy_notice: true, client: "mobile" },
  });
  expect(r.status()).toBe(201);
}

test.describe("admin console", () => {
  test("non-staff accounts are refused", async ({ page, request }) => {
    const email = `e2e-user-${Date.now()}@example.com`;
    await registerViaApi(request, email);
    await page.goto(`${ADMIN_URL}/en`);
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("alert")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Overview" })).toHaveCount(0);
  });

  test("promoted admin must enrol TOTP, then sees real counts", async ({ page, request }) => {
    const email = `e2e-admin-${Date.now()}@example.com`;
    await registerViaApi(request, email);
    execFileSync(PYTHON, ["-m", "bayyinah_api.cli", "grant-role", email, "admin"], { cwd: path.resolve(__dirname, "../.."), stdio: "pipe" });

    await page.goto(`${ADMIN_URL}/en`);
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.getByRole("button", { name: "Enable two-step verification" }).click();
    const secret = (await page.locator("code").first().textContent())!.trim();
    await page.getByLabel("Code from your authenticator app").fill(totp(secret));
    await page.getByRole("button", { name: "Verify" }).click();

    await expect(page.getByRole("heading", { name: "Overview", level: 1 })).toBeVisible();
    // The users tile shows a database count (≥ the two accounts this file created), never a placeholder.
    const usersTile = page.locator("p", { hasText: /^Users$/ }).locator("xpath=following-sibling::p[1]");
    expect(Number(await usersTile.textContent())).toBeGreaterThanOrEqual(1);

    await page.getByRole("link", { name: "Users & roles" }).click();
    await expect(page.getByRole("cell", { name: email })).toBeVisible();
    await page.getByRole("link", { name: "Audit log" }).click();
    await expect(page.getByText("cli.role_grant").first()).toBeVisible();
  });
});
