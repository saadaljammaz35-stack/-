import { test as base, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Shared fixture: fails a test on any uncaught page error and on any console error that comes
 * from the app itself (errors from third-party tile servers are recorded but tolerated).
 */
export const test = base.extend<{ problems: string[] }>({
  problems: [
    async ({ page, baseURL }, use) => {
      const problems: string[] = [];
      page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
      page.on('console', (m) => {
        if (m.type() !== 'error') return;
        const url = m.location().url ?? '';
        const external = url && baseURL && !url.startsWith(baseURL);
        if (!external) problems.push(`console: ${m.text()} @ ${url}`);
      });
      await use(problems);
      expect(problems, problems.join('\n')).toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };

export const DEMO = { origin: 'demo-west-a', destination: 'demo-east-gate', departureLocal: '2026-06-21T10:30' } as const;

/** Full-page screenshot into docs/screenshots/<viewport>/ when ZILL_E2E_SCREENSHOTS=1. */
export async function shot(page: Page, project: string, name: string, fullPage = false): Promise<void> {
  if (process.env.ZILL_E2E_SCREENSHOTS !== '1') return;
  const dir = join(process.cwd(), 'docs', 'screenshots', project);
  mkdirSync(dir, { recursive: true });
  // Full-page captures stamp fixed elements (the mobile bottom bar) mid-page, so phones and
  // tablets are captured as the visible viewport.
  const wide = (page.viewportSize()?.width ?? 0) >= 1024;
  await page.screenshot({ path: join(dir, `${name}.jpg`), type: 'jpeg', quality: 80, fullPage: fullPage && wide, animations: 'disabled' });
}

/** Choose demo origin and destination on the home page and open the comparison. */
export async function planDemoTrip(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByTestId('demo-banner')).toBeVisible();
  await page.getByTestId('origin-select').selectOption(DEMO.origin);
  await page.getByTestId('destination-select').selectOption(DEMO.destination);
  // A fixed daytime departure keeps the scenario deterministic whatever time the suite runs.
  await page.getByRole('radio', { name: 'في وقت محدد' }).click();
  await page.getByTestId('departure-input').fill(DEMO.departureLocal);
  await expect(page.getByTestId('departure-input')).toHaveValue(DEMO.departureLocal);
  await page.getByTestId('find-route').click();
  await expect(page).toHaveURL(/\/routes$/);
  await expect(page.getByTestId('route-card').first()).toBeVisible({ timeout: 30_000 });
}

/** Wait until the MapLibre canvas has been created and sized. */
export async function waitForMap(page: Page): Promise<void> {
  const canvas = page.getByTestId('zill-map').locator('canvas.maplibregl-canvas').first();
  await expect(canvas).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => (await canvas.boundingBox())?.height ?? 0).toBeGreaterThan(150);
}
