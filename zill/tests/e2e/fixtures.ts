import { test as base, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Shared fixture: fails a test on any uncaught page error and on any console error that comes
 * from the app itself (errors from third-party tile servers are recorded but tolerated).
 */
export const test = base.extend<{ problems: string[] }>({
  problems: [
    async ({ page, baseURL, browserName }, use, info) => {
      const problems: string[] = [];
      // WebKit reports loads that a test's own page.goto/reload cancels (prefetches, map worker,
      // tiles) as errors: "… due to access control checks" and MapLibre's "Worker failed to load".
      // Only those, and only within 3 s of a top-level navigation, are recorded as notes instead.
      let lastNavigation = -Infinity;
      page.on('request', (r) => {
        if (r.isNavigationRequest() && r.frame() === page.mainFrame()) lastNavigation = Date.now();
      });
      const cancelledByNavigation = (msg: string) =>
        browserName === 'webkit' && Date.now() - lastNavigation < 3000 && /due to access control checks\.?$|Worker failed to load/.test(msg);
      const record = (msg: string) => {
        if (cancelledByNavigation(msg)) info.annotations.push({ type: 'webkit-cancelled-by-navigation', description: msg });
        else problems.push(msg);
      };
      page.on('pageerror', (e) => record(`pageerror: ${e.message}`));
      page.on('console', (m) => {
        if (m.type() !== 'error') return;
        const url = m.location().url ?? '';
        const external = url && baseURL && !url.startsWith(baseURL);
        if (!external) record(`console: ${m.text()} @ ${url}`);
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
  await page.getByTestId('dataset-demo').click(); // the iOS app opens on the real data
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
