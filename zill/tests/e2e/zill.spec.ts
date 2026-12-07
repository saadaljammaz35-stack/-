import { readFileSync } from 'node:fs';
import { test, expect, planDemoTrip, shot, waitForMap } from './fixtures';

/**
 * 21 user scenarios. Every scenario runs on each of the four viewport projects in
 * playwright.config.ts. Assertions use stable test ids, roles and real API responses.
 */

test('S01 home: hero, trip planner, live info cards, RTL Arabic by default', async ({ page }, info) => {
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('إلى أين وجهتك؟');
  await expect(page.getByTestId('origin-select')).toBeVisible();
  await expect(page.getByTestId('destination-select')).toBeVisible();
  await expect(page.getByTestId('find-route')).toBeVisible();
  // Weather is either real values with a source or an honest "unavailable" state — never invented.
  await expect(page.getByTestId('weather-card')).toContainText(/Open-Meteo|غير متاح/);
  await expect(page.getByTestId('sun-card')).toBeVisible();
  await expect(page.getByTestId('data-status-card')).toBeVisible();
  await shot(page, info.project.name, '01-home');
});

test('S02 data modes: demo banner, switch to real OSM dataset and back', async ({ page }, info) => {
  await page.goto('/');
  await expect(page.getByTestId('demo-banner')).toHaveText('بيئة تجريبية — البيانات لا تمثل إرشادات ميدانية معتمدة');
  await page.getByTestId('dataset-real').click();
  await expect(page.getByTestId('real-banner')).toBeVisible();
  await expect(page.getByTestId('demo-banner')).toHaveCount(0);
  await expect(page.getByTestId('data-status-card')).toContainText('OpenStreetMap');
  await shot(page, info.project.name, '02-home-real-data');
  await page.getByTestId('dataset-demo').click();
  await expect(page.getByTestId('demo-banner')).toBeVisible();
});

test('S03 route comparison: candidates, one recommendation, comparison table, explanations', async ({ page }, info) => {
  await planDemoTrip(page);
  const cards = page.getByTestId('route-card');
  const n = await cards.count();
  expect(n).toBeGreaterThanOrEqual(2);
  await expect(page.locator('[data-testid="route-card"][data-recommended="true"]')).toHaveCount(1);
  await expect(page.getByTestId('compare-table').locator('tbody tr')).toHaveCount(n);
  await expect(page.getByTestId('explanations')).toBeVisible();
  await expect(page.getByTestId('plan-status')).toHaveCount(0);
  await expect(page.getByTestId('exposure-legend').first()).toBeVisible();
  await shot(page, info.project.name, '03-routes', true);
  // WebGL canvases are not redrawn in full-page captures: add a viewport shot of the map.
  await page.getByTestId('zill-map').scrollIntoViewIfNeeded();
  await waitForMap(page);
  await shot(page, info.project.name, '03-routes-map');
});

test('S04 selecting an alternative route updates the selection state', async ({ page }) => {
  await planDemoTrip(page);
  const buttons = page.getByTestId('select-route');
  await expect(buttons.nth(1)).toBeVisible();
  await buttons.nth(1).click();
  await expect(buttons.nth(1)).toHaveAttribute('aria-pressed', 'true');
  await expect(buttons.nth(0)).toHaveAttribute('aria-pressed', 'false');
  await page.getByTestId('recalculate').click();
  await expect(page.getByTestId('route-card').first()).toBeVisible();
});

test('S05 navigation view: turn-by-turn steps for the chosen route', async ({ page }, info) => {
  await planDemoTrip(page);
  await page.locator('[data-testid="route-card"][data-recommended="true"]').getByTestId('start-navigation').click();
  await expect(page).toHaveURL(/\/navigate$/);
  const steps = page.getByTestId('steps-list').locator('li');
  await expect(steps.first()).toBeVisible();
  expect(await steps.count()).toBeGreaterThanOrEqual(2);
  await expect(page.getByTestId('track-me')).toBeVisible();
  await waitForMap(page);
  await shot(page, info.project.name, '05-navigate');
});

test('S06 exposure map: 13 layers and real shadow recomputation from the time slider', async ({ page }, info) => {
  await page.goto('/map');
  await waitForMap(page);
  await expect(page.getByTestId('layer-list').locator('input[type="checkbox"][data-testid^="layer-"]')).toHaveCount(13);
  await page.getByTestId('map-date').fill('2026-06-21');
  await page.getByTestId('map-time').fill('600');
  await expect(page.getByTestId('map-time-value')).toHaveText('10:00');
  const status = page.getByTestId('shadow-status');
  await expect(status).toContainText('°');
  const morning = await status.textContent();
  await page.getByTestId('map-time').fill('960');
  await expect(page.getByTestId('map-time-value')).toHaveText('16:00');
  await expect.poll(async () => await status.textContent()).not.toBe(morning);
  await expect(status).toContainText('°');
  await shot(page, info.project.name, '06-map');
});

test('S07 exposure map at night reports no direct sun; layers and 3D toggle respond', async ({ page }) => {
  await page.goto('/map');
  await waitForMap(page);
  await page.getByTestId('map-date').fill('2026-06-21');
  await page.getByTestId('map-time').fill('1380');
  await expect(page.getByTestId('map-time-value')).toHaveText('23:00');
  await expect(page.getByTestId('shadow-status')).toContainText('لا توجد شمس مباشرة (ليل)');
  const layer = page.getByTestId('layer-shadows');
  await expect(layer).toBeChecked();
  await layer.uncheck();
  await expect(layer).not.toBeChecked();
  await page.getByTestId('layer-basemap').check();
  await expect(page.getByTestId('layer-basemap')).toBeChecked();
  const toggle3d = page.getByTestId('map-3d');
  const before = await toggle3d.getAttribute('aria-pressed');
  await toggle3d.click();
  await expect(toggle3d).not.toHaveAttribute('aria-pressed', before ?? '');
});

test('S08 pick a trip origin directly on the map', async ({ page }) => {
  await page.goto('/map?pick=origin');
  await expect(page.getByTestId('pick-banner')).toBeVisible();
  await waitForMap(page);
  const box = await page.getByTestId('zill-map').boundingBox();
  if (!box) throw new Error('map has no box');
  // The view is fitted to the dataset area, so its centre lies inside the data area.
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2 + 20);
  await expect(page).toHaveURL(/\/$/);
  const label = await page.getByTestId('origin-select').locator('option').first().textContent();
  expect(label).toMatch(/\d/); // a map pick shows its coordinates instead of "choose a place"
});

test('S09 services: filter by type, sort by device location, route to a service', async ({ page, context }, info) => {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: 21.4225, longitude: 39.8262 });
  await page.goto('/services');
  const items = page.getByTestId('services-list').locator(':scope > li');
  await expect(items.first()).toBeVisible();
  const all = await items.count();
  await page.goto('/services?type=water');
  await expect(items.first()).toBeVisible();
  const water = await items.count();
  expect(water).toBeGreaterThan(0);
  expect(water).toBeLessThan(all);
  await page.getByRole('button', { name: 'رتّب حسب موقعي' }).click();
  await expect(items.first()).toContainText(/م|km/);
  await shot(page, info.project.name, '09-services');
  await items.first().getByRole('button', { name: 'مسار إلى هنا' }).click();
  await expect(page).toHaveURL(/\/$/);
});

test('S10 settings: route mode, tolerance, English UI persisted across reloads', async ({ page }, info) => {
  await page.goto('/settings');
  await page.getByTestId('mode-shade').check();
  await expect(page.getByTestId('mode-shade')).toBeChecked();
  await page.getByTestId('max-increase').fill('30');
  await shot(page, info.project.name, '10-settings', true);
  await page.getByTestId('language-select').selectOption('en');
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Where are you heading?');
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Where are you heading?');
  await page.goto('/settings');
  await expect(page.getByTestId('mode-shade')).toBeChecked();
  await expect(page.getByTestId('max-increase')).toHaveValue('30');
});

test('S11 dark theme toggles and persists', async ({ page }, info) => {
  await page.goto('/');
  const html = page.locator('html');
  const initial = await html.getAttribute('data-theme');
  await page.getByTestId('theme-toggle').click();
  const next = initial === 'dark' ? 'light' : 'dark';
  await expect(html).toHaveAttribute('data-theme', next);
  await page.reload();
  await expect(html).toHaveAttribute('data-theme', next);
  if (next === 'dark') await shot(page, info.project.name, '11-home-dark');
});

test('S12 ZILL Control: auth mode stated, KPIs, services, forecast chart, audit log', async ({ page }, info) => {
  await page.goto('/control');
  await expect(page.getByTestId('control-auth')).toContainText('وضع محلي');
  await expect(page.getByTestId('restriction-form')).toBeVisible();
  await expect(page.getByTestId('services-table').locator('tbody tr').first()).toBeVisible();
  await expect(page.locator('figure svg[role="group"]')).toBeVisible();
  // Fresh in-memory store: the audit log may be empty, but its section is always rendered.
  await expect(page.getByRole('heading', { name: 'سجل التدقيق' })).toBeVisible();
  await shot(page, info.project.name, '12-control', true);
  await page.getByTestId('zill-map').scrollIntoViewIfNeeded();
  await waitForMap(page);
  await shot(page, info.project.name, '12-control-map');
});

test('S13 ZILL Control: a closure is saved, shown, applied to routing, then removed', async ({ page }, info) => {
  const reason = `e2e closure ${info.project.name}`;
  await page.goto('/control');
  await page.getByTestId('segment-search').fill('S2:-80:40');
  await page.getByRole('option', { name: /S2:-80:40/ }).first().click();
  await page.getByTestId('restriction-status').selectOption('CLOSED');
  await page.getByTestId('restriction-reason').fill(reason);
  await page.getByTestId('restriction-save').click();
  const list = page.getByTestId('restriction-list');
  await expect(list).toContainText(reason);
  await expect(page.getByTestId('control-alerts')).toContainText(/مغلق/);
  await expect(page.getByTestId('audit-log')).toContainText('local-operator');

  // Routing sees the active restriction.
  await planDemoTrip(page);
  const row = page.locator('dt', { hasText: 'قيود نشطة من لوحة التحكم' }).locator('xpath=following-sibling::dd[1]');
  await expect(row).toHaveText('1');

  await page.goto('/control');
  const item = page.getByTestId('restriction-list').locator('li', { hasText: reason });
  await item.getByTestId('restriction-delete').click();
  await expect(page.getByTestId('restriction-list')).toHaveCount(0);
});

test('S14 ZILL Control: service availability change reaches the public services list', async ({ page }) => {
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

test('S15 Research Lab: batch run with summary, per-case table and CSV export', async ({ page }, info) => {
  await page.goto('/research');
  // The field is filled by the page once it has started; typing earlier would be reset.
  await expect(page.getByTestId('research-date')).not.toHaveValue('');
  await page.getByTestId('research-date').fill('2026-06-21');
  await page.getByLabel(/عدد الحالات|Cases/).fill('8');
  await page.getByTestId('research-run').click();
  await expect(page.getByTestId('research-summary')).toBeVisible({ timeout: 45_000 });
  const rows = page.getByTestId('research-table').locator('tbody tr');
  expect(await rows.count()).toBeGreaterThanOrEqual(8);
  await expect(page.getByText('نتائج على بيانات تجريبية محاكاة', { exact: false })).toBeVisible();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-csv').click()]);
  expect(dl.suggestedFilename()).toMatch(/^zill-research-demo-district-2026-06-21-[0-9a-f]+\.csv$/);
  const csv = readFileSync((await dl.path()) as string, 'utf8');
  const lines = csv.trim().split('\n');
  expect(lines.length).toBe((await rows.count()) + 1);
  expect(lines[0]).toContain('caseId');
  await shot(page, info.project.name, '15-research', true);
});

test('S16 Research Lab: JSON export is self-describing; results never cross datasets', async ({ page }) => {
  await page.goto('/research');
  // The field is filled by the page once it has started; typing earlier would be reset.
  await expect(page.getByTestId('research-date')).not.toHaveValue('');
  await page.getByTestId('research-date').fill('2026-06-21');
  await page.getByLabel(/عدد الحالات|Cases/).fill('5');
  await page.getByTestId('research-run').click();
  await expect(page.getByTestId('research-summary')).toBeVisible({ timeout: 45_000 });
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-json').click()]);
  const json = JSON.parse(readFileSync((await dl.path()) as string, 'utf8')) as { datasetMode: string; datasetVersion: string; results: unknown[]; summary: { cases: number } };
  expect(json.datasetMode).toBe('demo');
  expect(json.datasetVersion).toMatch(/^[0-9a-f]+$/);
  expect(json.results.length).toBe(json.summary.cases);
  // Switching to the real dataset hides the demo run.
  await page.goto('/');
  await page.getByTestId('dataset-real').click();
  await page.goto('/research');
  await expect(page.getByTestId('research-table')).toHaveCount(0);
});

test('S17 API: validation errors are structured and leak no internals', async ({ request }) => {
  const bad = await request.post('/api/routes', { data: { datasetId: 'demo-district', origin: { lngLat: [999, 999] } } });
  expect(bad.status()).toBe(422); // well-formed JSON that fails the schema
  const body = await bad.json();
  expect(body.error.code).toBe('VALIDATION_FAILED');
  expect(JSON.stringify(body)).not.toMatch(/\bat \S+:\d+|node_modules|stack/i);
  const unknown = await request.get('/api/datasets/no-such-dataset');
  expect(unknown.status()).toBe(404);
  const malformed = await request.post('/api/routes', { headers: { 'content-type': 'application/json' }, data: Buffer.from('{not json') });
  expect(malformed.status()).toBe(400);
  const solar = await request.get('/api/solar?lat=95&lng=39.8');
  expect(solar.status()).toBe(422);
  const ok = await request.get('/api/solar?lat=21.4225&lng=39.8262');
  expect(ok.status()).toBe(200);
  const s = await ok.json();
  expect(typeof s.position.altitudeDegrees).toBe('number');
  const routes = await request.post('/api/routes', {
    data: { datasetId: 'demo-district', origin: { placeId: 'demo-west-a' }, destination: { placeId: 'demo-east-gate' }, departureIso: '2026-06-21T09:00:00Z' },
  });
  expect(routes.status()).toBe(200);
  const r = await routes.json();
  expect(r.status).toBe('OK');
  expect(r.routes.length).toBeGreaterThan(0);
});

test('S18 security headers on pages and APIs', async ({ request }) => {
  for (const path of ['/', '/api/health']) {
    const res = await request.get(path);
    const h = res.headers();
    expect(h['content-security-policy']).toContain("default-src 'self'");
    expect(h['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(h['x-frame-options']).toBe('DENY');
    expect(h['x-content-type-options']).toBe('nosniff');
    expect(h['referrer-policy']).toBeTruthy();
    expect(h['x-powered-by']).toBeUndefined();
  }
});

test('S19 accessibility basics: skip link, landmarks, names for every control', async ({ page }) => {
  for (const path of ['/', '/places', '/routes', '/settings', '/control']) {
    await page.goto(path);
    await expect(page.locator('main#main')).toHaveCount(1);
    const unnamed = await page.evaluate(() => {
      const bad: string[] = [];
      const visible = (el: Element) => {
        const r = (el as HTMLElement).getBoundingClientRect();
        return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
      };
      for (const el of document.querySelectorAll('button, a[href], select, input:not([type="hidden"]), textarea, [role="button"]')) {
        if (!visible(el)) continue;
        const he = el as HTMLElement;
        const labelled = he.getAttribute('aria-label') || he.getAttribute('aria-labelledby') || he.getAttribute('title');
        const labels = (el as HTMLInputElement).labels;
        const text = he.innerText?.trim();
        if (!labelled && !(labels && labels.length) && !text && !(el.querySelector('img[alt]:not([alt=""])'))) bad.push(he.outerHTML.slice(0, 120));
      }
      for (const img of document.querySelectorAll('img')) if (!img.hasAttribute('alt')) bad.push(img.outerHTML.slice(0, 120));
      return bad;
    });
    expect(unnamed, `${path}: ${unnamed.join('\n')}`).toEqual([]);
  }
  await page.goto('/');
  await page.keyboard.press('Tab');
  const skip = page.locator('a.skip-link');
  await expect(skip).toBeFocused();
  await expect(skip).toBeInViewport();
});

test('S20 status, about, welcome and the web app manifest', async ({ page, request }, info) => {
  await page.goto('/status');
  await expect(page.getByTestId('health-checks').locator('li').first()).toBeVisible();
  await shot(page, info.project.name, '20-status', true);
  await page.goto('/about');
  for (const id of ['sources', 'privacy', 'licenses', 'disclaimer']) await expect(page.locator(`#${id}`)).toHaveCount(1);
  await page.goto('/welcome');
  await shot(page, info.project.name, '20-welcome');
  await page.getByTestId('welcome-start').click();
  await expect(page).toHaveURL(/\/$/);
  const m = await request.get('/manifest.webmanifest');
  expect(m.status()).toBe(200);
  const manifest = await m.json();
  expect(manifest.icons.map((i: { sizes: string }) => i.sizes)).toEqual(['192x192', '512x512']);
  for (const i of manifest.icons as { src: string }[]) expect((await request.get(i.src)).status()).toBe(200);
});

test('S21 places map (the Map tab): only place and service pins; a pin opens a card that sets the trip', async ({ page }, info) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'الخريطة', exact: true }).filter({ visible: true }).first().click();
  await expect(page).toHaveURL(/\/places$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('خريطة الأماكن');
  await expect(page.getByTestId('demo-banner')).toBeVisible();
  await waitForMap(page);
  // The demo district has 6 places and 9 services — each is a named pin, nothing else is drawn.
  await expect(page.getByTestId('place-pin')).toHaveCount(6);
  await expect(page.getByTestId('service-pin')).toHaveCount(9);
  await expect(page.getByTestId('map-time')).toHaveCount(0);
  await expect(page.getByTestId('place-card')).toHaveCount(0);

  // A place that is both a start and a destination offers both actions.
  await page.getByRole('button', { name: /^السوق الجنوبي \(تجريبي\)/ }).click();
  const card = page.getByTestId('place-card');
  await expect(card).toContainText('السوق الجنوبي (تجريبي)');
  await expect(card).toContainText('نقطة انطلاق أو وجهة');
  await expect(card.getByTestId('place-start')).toBeVisible();
  await shot(page, info.project.name, '21-places-card');
  await card.getByTestId('place-go').click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByTestId('destination-select')).toHaveValue('demo-south-market');

  // A residence is only a starting point; a service card shows its status from the data.
  await page.goto('/places');
  await waitForMap(page);
  await page.getByRole('button', { name: /^سكن غربي أ \(تجريبي\)/ }).click();
  await expect(card.getByTestId('place-start')).toBeVisible();
  await expect(card.getByTestId('place-go')).toHaveCount(0);
  await page.getByTestId('service-pin').first().click();
  await expect(card.getByText('متاح', { exact: true })).toBeVisible();
  await expect(card).toContainText('ZILL Research Demo (synthetic)');
  await page.keyboard.press('Escape');
  await expect(card).toHaveCount(0);
});
