import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { test, expect, planDemoTrip, shot, waitForMap } from './fixtures';

/**
 * iOS app build (playwright.device.config.ts). The page is served as Capacitor serves it and no
 * `/api/…` route exists on the network: the engines must answer inside the app.
 */

/** Switch to the demo district (the app opens on the real data). */
async function useDemo(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByTestId('dataset-demo').click();
  await expect(page.getByTestId('demo-banner')).toBeVisible();
}

/** Records every request that would have gone to a ZILL server API. */
function watchServerApi(page: Page): string[] {
  const hits: string[] = [];
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (u.pathname.startsWith('/api/')) hits.push(`${r.method()} ${u.pathname}`);
  });
  return hits;
}

test('D01 starts without a server on the real data: home, data modes and status report on-device engines', async ({ page }, info) => {
  const api = watchServerApi(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('إلى أين وجهتك؟');
  // First launch: the real OpenStreetMap study area, not the demo district.
  await expect(page.getByTestId('real-banner')).toBeVisible();
  await expect(page.getByTestId('demo-banner')).toHaveCount(0);
  await expect(page.getByTestId('data-status-card')).toContainText('OpenStreetMap');
  await expect(page.getByTestId('sun-card')).toContainText('الشروق'); // computed on the device at any hour
  await shot(page, `device-${info.project.name}`, '01-home');
  await page.getByTestId('dataset-demo').click();
  await expect(page.getByTestId('demo-banner')).toHaveText('بيئة تجريبية — البيانات لا تمثل إرشادات ميدانية معتمدة');
  await page.getByTestId('dataset-real').click();
  await expect(page.getByTestId('real-banner')).toBeVisible();
  await page.goto('/status');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('حالة النظام');
  await expect(page.getByTestId('health-runtime')).toHaveText('هذا الجهاز (دون خادم)');
  await expect(page.getByTestId('health-checks')).not.toContainText('"ok": false');
  // The engines ran in the API Web Worker, not in the inline fallback.
  expect(await page.evaluate(() => (globalThis as { __zillApiMode?: string }).__zillApiMode)).toBe('worker');
  expect(api).toEqual([]);
});

test('D02 plans and compares routes on the device, then shows turn-by-turn steps', async ({ page }, info) => {
  const api = watchServerApi(page);
  await planDemoTrip(page);
  await expect(page.locator('[data-testid="route-card"][data-recommended="true"]')).toHaveCount(1);
  await expect(page.getByTestId('explanations')).toContainText('يقلل التعرض المباشر للشمس');
  await shot(page, `device-${info.project.name}`, '02-routes');
  await page.locator('[data-testid="route-card"][data-recommended="true"]').getByTestId('start-navigation').click();
  await expect(page).toHaveURL(/\/navigate$/);
  expect(await page.getByTestId('steps-list').locator('li').count()).toBeGreaterThanOrEqual(2);
  expect(api).toEqual([]);
});

test('D03 exposure map: shadows are computed on the device for demo and real data', async ({ page }, info) => {
  const api = watchServerApi(page);
  await useDemo(page);
  await page.goto('/map');
  await waitForMap(page);
  await page.getByTestId('map-date').fill('2026-06-21');
  await page.getByTestId('map-time').fill('600');
  const status = page.getByTestId('shadow-status');
  await expect(status).toContainText('°');
  const morning = await status.textContent();
  await page.getByTestId('map-time').fill('960');
  await expect.poll(async () => await status.textContent()).not.toBe(morning);
  await page.getByTestId('map-time').fill('1380');
  await expect(status).toContainText('لا توجد شمس مباشرة (ليل)');
  // Real OpenStreetMap area (1 046 buildings) — the heaviest shadow computation.
  await page.goto('/');
  await page.getByTestId('dataset-real').click();
  await page.goto('/map');
  await waitForMap(page);
  await page.getByTestId('map-date').fill('2026-06-21');
  await page.getByTestId('map-time').fill('570');
  await expect(page.getByTestId('map-time-value')).toHaveText('09:30');
  await expect(status).toContainText('°', { timeout: 30_000 });
  await shot(page, `device-${info.project.name}`, '03-map-real');
  expect(api).toEqual([]);
});

test('D04 ZILL Control on the device: closure kept on this phone across restarts and applied to routing', async ({ page }, info) => {
  const reason = `device closure ${info.project.name}`;
  await useDemo(page);
  await page.goto('/control');
  await expect(page.getByTestId('control-auth')).toContainText('على هذا الجهاز فقط');
  await expect(page.getByTestId('control-device-note')).toBeVisible();
  await page.getByTestId('segment-search').fill('N1:40:100');
  await page.getByRole('option', { name: /N1:40:100/ }).first().click();
  await page.getByTestId('restriction-status').selectOption('CLOSED');
  await page.getByTestId('restriction-reason').fill(reason);
  await page.getByTestId('restriction-save').click();
  await expect(page.getByTestId('restriction-list')).toContainText(reason);
  await expect(page.getByTestId('audit-log')).toContainText('device-operator');

  // The web view reloads (e.g. the app is restarted): the closure is still there.
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('لوحة التحكم التشغيلية');
  await expect(page.getByTestId('restriction-list')).toContainText(reason);

  await planDemoTrip(page);
  const row = page.locator('dt', { hasText: 'قيود نشطة من لوحة التحكم' }).locator('xpath=following-sibling::dd[1]');
  await expect(row).toHaveText('1');

  await page.goto('/control');
  await page.getByTestId('restriction-list').locator('li', { hasText: reason }).getByTestId('restriction-delete').click();
  await expect(page.getByTestId('restriction-list')).toHaveCount(0);
});

test('D05 service availability set on the device reaches the services list', async ({ page }) => {
  await useDemo(page);
  await page.goto('/control');
  const sel = page.getByTestId('service-status-w1');
  await expect(sel).toHaveValue('AVAILABLE');
  await sel.selectOption('UNAVAILABLE');
  await expect(sel).toHaveValue('UNAVAILABLE');
  await page.goto('/services?type=water');
  await expect(page.getByTestId('services-list')).toContainText('غير متاح');
  await page.goto('/control');
  await page.getByTestId('service-status-w1').selectOption('AVAILABLE');
  await expect(page.getByTestId('service-status-w1')).toHaveValue('AVAILABLE');
});

test('D06 Research Lab runs on the device and exports CSV', async ({ page }, info) => {
  await useDemo(page);
  await page.goto('/research');
  // The field is filled by the page once it has started; typing earlier would be reset.
  await expect(page.getByTestId('research-date')).not.toHaveValue('');
  await page.getByTestId('research-date').fill('2026-06-21');
  await page.getByLabel(/عدد الحالات|Cases/).fill('8');
  await page.getByTestId('research-run').click();
  await expect(page.getByTestId('research-summary')).toBeVisible({ timeout: 60_000 });
  const rows = page.getByTestId('research-table').locator('tbody tr');
  expect(await rows.count()).toBeGreaterThanOrEqual(8);
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-csv').click()]);
  const csv = readFileSync((await dl.path()) as string, 'utf8');
  expect(csv.trim().split('\n').length).toBe((await rows.count()) + 1);
  await shot(page, `device-${info.project.name}`, '06-research');
});

test('D07 works offline: routing and shadows keep working without any network', async ({ page, context }) => {
  // Only the app's own files are reachable (as when the phone has no connection).
  await context.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort('internetdisconnected'));
  await planDemoTrip(page);
  await expect(page.locator('[data-testid="route-card"][data-recommended="true"]')).toHaveCount(1);
  await page.goto('/map');
  await page.getByTestId('map-date').fill('2026-06-21');
  await page.getByTestId('map-time').fill('600');
  await expect(page.getByTestId('shadow-status')).toContainText('°');
  await page.goto('/');
  await expect(page.getByTestId('weather-card')).toContainText('غير متاح');
});

test('D08 honest copy for the app build: about, privacy and Control scope', async ({ page }) => {
  await page.goto('/about');
  await expect(page.getByTestId('about-device-build')).toContainText('تعمل دون إنترنت');
  await expect(page.locator('#privacy')).toContainText('لا تُرسل إحداثيات الرحلة إلى أي خادم');
  await expect(page.locator('#sources')).toContainText('يُجلب من الجوال مباشرة');
  await page.goto('/settings');
  await expect(page.getByText('لا تُرسل إحداثيات الرحلة إلى أي خادم', { exact: false })).toBeVisible();
});

test('D09 places map (the Map tab) on the device: real places and services as pins, chosen by keyboard', async ({ page }, info) => {
  const api = watchServerApi(page);
  await page.goto('/');
  await page.getByRole('link', { name: 'الخريطة', exact: true }).filter({ visible: true }).first().click();
  await expect(page).toHaveURL(/\/places$/);
  await expect(page.getByTestId('real-banner')).toBeVisible();
  await waitForMap(page);
  await expect(page.getByTestId('place-pin')).toHaveCount(14);
  await expect(page.getByTestId('service-pin')).toHaveCount(10);
  await shot(page, `device-${info.project.name}`, '09-places');
  // Pins are buttons: reachable and usable without touch.
  const gate = page.getByRole('button', { name: /^باب الملك ف/ });
  await gate.focus();
  await page.keyboard.press('Enter');
  const card = page.getByTestId('place-card');
  await expect(card).toContainText('OpenStreetMap node/3210622327');
  await card.getByTestId('place-start').click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByTestId('origin-select')).toHaveValue('osm-node-3210622327');
  expect(api).toEqual([]);
});
