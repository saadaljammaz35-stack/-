import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import type { Browser } from 'playwright';
import { auditSite } from '../src/audit.ts';
import { buildSite } from '../src/site/index.ts';
import { extractSite } from '../src/extract.ts';
import { composeMessage } from '../src/message.ts';
import { openBrowser, sendViaContactForm } from '../src/send.ts';
import { Store } from '../src/store.ts';
import { startFixtureServer, testConfig, type FixtureServer } from './helpers.ts';

let server: FixtureServer;
let browser: Browser;
const cfg = testConfig();

before(async () => {
  server = await startFixtureServer();
  browser = await openBrowser(cfg);
});
after(async () => {
  await browser?.close();
  await server?.close();
});

test(
  'pipeline: audit → extract → build → send through the real contact form',
  { timeout: 120_000 },
  async () => {
    const store = new Store(cfg.dataDir);
    const lead = store.add({
      name: 'مجمع عيادات الابتسامة لطب الأسنان',
      website: `${server.url}/`,
      source: 'manual',
      status: 'found',
      phone: '+966 11 234 5678',
    });

    const audit = await auditSite(`${server.url}/`, cfg);
    assert.equal(audit.https, false);
    assert.ok(audit.score >= 60, `score ${audit.score}`);
    store.update(lead, { audit, status: 'audited' });

    const site = await extractSite(audit.finalUrl, cfg);
    assert.equal(site.lang, 'ar');
    assert.equal(site.form?.pageUrl, `${server.url}/contact.html`);
    assert.equal(site.brandColor, '#1a7fb5', 'brand colour read from the page CSS');
    store.update(lead, { site, status: 'extracted' });

    const build = await buildSite(lead, cfg, { engine: 'template' });
    const html = readFileSync(path.join(build.dir, 'index.html'), 'utf8');
    assert.match(html, /dir="rtl"/);
    assert.match(html, /noindex/);
    assert.ok(html.includes('تنظيف الأسنان'), 'their real services are used');
    assert.ok(
      build.assets.includes('assets/img-1.jpg'),
      'their photos are copied, not hotlinked',
    );
    assert.ok(existsSync(path.join(build.dir, 'robots.txt')));
    store.update(lead, { build, status: 'built' });

    server.servePreview(build.dir);
    store.update(lead, {
      deploy: { provider: 'local', url: `${server.url}/preview/`, deployedAt: '' },
      status: 'approved',
    });
    const message = composeMessage(lead, cfg, 'ar');
    const shots = path.join(cfg.outDir, 'screenshots');

    const dry = await sendViaContactForm(browser, lead, message, cfg, {
      confirm: false,
      lang: 'ar',
      screenshotsDir: shots,
    });
    assert.equal(dry.outcome, 'dry_run', dry.reason);
    assert.equal(server.submissions.length, 0, 'a dry run never submits');
    assert.ok(existsSync(dry.screenshots[0] ?? ''), 'dry run saves a screenshot');

    const sent = await sendViaContactForm(browser, lead, message, cfg, {
      confirm: true,
      lang: 'ar',
      screenshotsDir: shots,
    });
    assert.equal(sent.outcome, 'sent', sent.reason);
    assert.equal(server.submissions.length, 1);
    const post = server.submissions[0];
    assert.ok(post);
    assert.equal(post.get('fullname'), 'Yazeed Ahmad');
    assert.equal(post.get('email'), 'hello@studio.example');
    assert.equal(post.get('mobile'), '+966 50 000 0000');
    assert.equal(post.get('dept'), 'general', 'picks the "general enquiry" option');
    assert.equal(post.get('agree'), 'on', 'ticks the required consent box');
    assert.equal(post.get('newsletter'), null, 'leaves optional boxes alone');
    assert.equal(post.get('website_hp'), '', 'never fills the honeypot');
    assert.ok(
      post.get('msg')?.includes(`${server.url}/preview/`),
      'message carries the preview link',
    );
    assert.match(post.get('subject') ?? '', /تصميم جديد مقترح/);
  },
);

test(
  'send: a CAPTCHA-protected form is handed to a human, never bypassed',
  { timeout: 60_000 },
  async () => {
    const store = new Store(cfg.dataDir);
    const lead = store.add({
      name: 'Captcha Co',
      website: `${server.url}/`,
      source: 'manual',
      status: 'approved',
    });
    lead.site = {
      url: server.url,
      finalUrl: `${server.url}/`,
      lang: 'en',
      dir: 'ltr',
      title: '',
      description: '',
      headings: [],
      paragraphs: [],
      services: [],
      images: [],
      emails: [],
      phones: [],
      socials: {},
      pages: [],
      contactPage: `${server.url}/contact-captcha.html`,
    };
    const before = server.submissions.length;
    const res = await sendViaContactForm(browser, lead, 'hello', cfg, {
      confirm: true,
      lang: 'en',
      screenshotsDir: path.join(cfg.outDir, 's'),
    });
    assert.equal(res.outcome, 'needs_manual');
    assert.match(res.reason, /reCAPTCHA/);
    assert.equal(server.submissions.length, before);
  },
);
