import assert from 'node:assert/strict';
import test from 'node:test';
import * as cheerio from 'cheerio';
import { scoreHtml } from '../src/audit.ts';
import { makeBrief } from '../src/site/brief.ts';
import { finalizeHtml } from '../src/site/index.ts';
import { cityFrom, palette, renderTemplate } from '../src/site/template.ts';
import { renderApple } from '../src/site/apple.ts';
import { extractHtml } from '../src/site/claude.ts';
import { analyze, detectCaptcha, dominantColor } from '../src/extract.ts';
import { parseRobots } from '../src/http.ts';
import { composeMessage, observation } from '../src/message.ts';
import { planValues } from '../src/send.ts';
import { placeToLead } from '../src/find.ts';
import type { Lead } from '../src/types.ts';
import { slugify } from '../src/util.ts';
import { fixture, testConfig } from './helpers.ts';

const NOW = new Date('2026-12-01');

function lead(overrides: Partial<Lead> = {}): Lead {
  return {
    id: 'smile-clinic',
    name: 'مجمع عيادات الابتسامة',
    website: 'http://smile.example/',
    source: 'manual',
    status: 'extracted',
    category: 'عيادة أسنان',
    address: 'حي النخيل، الرياض 12382، السعودية',
    phone: '+966 11 234 5678',
    rating: 4.7,
    reviewCount: 213,
    hours: ['السبت: 9:00 ص – 9:00 م'],
    reviews: [
      {
        author: 'سارة',
        rating: 5,
        text: 'تعامل راقي ونتيجة ممتازة في التبييض، أنصح فيهم بقوة.',
      },
    ],
    history: [],
    createdAt: '',
    updatedAt: '',
    ...overrides,
  };
}

test('audit: an old table-and-font site scores as needing a redesign', () => {
  const audit = scoreHtml(fixture('index.html'), {
    finalUrl: 'http://smile.example/',
    status: 200,
    ms: 900,
    bytes: 4000,
    now: NOW,
  });
  const codes = audit.issues.map((i) => i.code);
  for (const code of [
    'not_mobile',
    'no_https',
    'stale_copyright',
    'legacy_html',
    'old_jquery',
    'old_platform',
    'table_layout',
    'weak_title',
  ]) {
    assert.ok(codes.includes(code), `expected ${code} in ${codes.join(',')}`);
  }
  assert.ok(audit.score >= 80, `score ${audit.score}`);
  assert.equal(audit.issues[0]?.code, 'not_mobile', 'issues are sorted by weight');
});

test('audit: a modern site scores low', () => {
  const html = `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Acme Dental — Riyadh</title><meta name="description" content="Family dentistry"><link rel="icon" href="/f.ico"></head>
    <body><header></header><main><h1>Acme Dental</h1></main><footer>© 2026 Acme</footer></body></html>`;
  const audit = scoreHtml(html, {
    finalUrl: 'https://acme.example/',
    status: 200,
    ms: 400,
    bytes: 2000,
    now: NOW,
  });
  assert.equal(audit.score, 0, JSON.stringify(audit.issues));
});

test('audit: parked domains are flagged', () => {
  const audit = scoreHtml(
    '<html><body>This domain is for sale! Buy this domain today.</body></html>',
    {
      finalUrl: 'https://x.example/',
      status: 200,
      ms: 100,
      bytes: 100,
      now: NOW,
    },
  );
  assert.ok(audit.issues.some((i) => i.code === 'parked'));
});

test('extract: reads language, services, contacts and the contact form', () => {
  const base = 'http://smile.example/';
  const pages = [
    { url: base, title: 'الرئيسية', $: cheerio.load(fixture('index.html')) },
    {
      url: `${base}about.html`,
      title: 'من نحن',
      kind: 'about',
      $: cheerio.load(fixture('about.html')),
    },
    {
      url: `${base}contact.html`,
      title: 'اتصل بنا',
      kind: 'contact',
      $: cheerio.load(fixture('contact.html')),
    },
  ];
  const info = analyze(pages, base);
  assert.equal(info.lang, 'ar');
  assert.equal(info.dir, 'rtl');
  assert.deepEqual(info.services.slice(0, 3), [
    'تنظيف الأسنان',
    'تقويم الأسنان',
    'زراعة الأسنان',
  ]);
  assert.ok(info.phones.includes('+966112345678'));
  assert.ok(info.emails.includes('info@smile-clinic.example'));
  assert.equal(info.logo, `${base}images/logo.png`);
  assert.ok(info.images.includes(`${base}images/clinic.jpg`));
  assert.ok(!info.images.some((i) => i.includes('logo')), 'logo is not a content photo');
  assert.match(info.about ?? '', /رعاية أسنان شاملة/);
  assert.equal(info.form?.pageUrl, `${base}contact.html`);
  assert.equal(info.form?.hasCaptcha, false);
  assert.ok(info.form?.fields.some((f) => f.type === 'textarea'));
});

test('extract: CAPTCHA detection and brand colour', () => {
  assert.equal(detectCaptcha(fixture('contact-captcha.html')), 'recaptcha');
  assert.equal(detectCaptcha('<div class="cf-turnstile"></div>'), 'turnstile');
  assert.equal(detectCaptcha(fixture('contact.html')), undefined);
  assert.equal(
    dominantColor(
      'a{color:#1a7fb5} b{color:#1A7FB5} c{color:#fff} d{color:#333} e{color:#e11d48}',
    ),
    '#1a7fb5',
  );
});

test('robots.txt: only the * group applies', () => {
  const r = parseRobots(
    'User-agent: Googlebot\nDisallow: /\n\nUser-agent: *\nDisallow: /private/\nAllow: /private/ok\n',
  );
  assert.deepEqual(r, { allow: ['/private/ok'], disallow: ['/private/'] });
});

test('places: social-only websites count as no website', () => {
  const l = placeToLead(
    { id: 'p1', displayName: { text: 'Cafe' }, websiteUri: 'https://instagram.com/cafe' },
    'q',
  );
  assert.equal(l.status, 'no_website');
  assert.equal(l.website, undefined);
});

test('template: renders RTL, escapes content, links phone and WhatsApp', () => {
  const l = lead({ name: 'Smile <script>alert(1)</script>' });
  const html = renderTemplate(makeBrief(l, { images: ['assets/img-1.jpg'] }, 'ar'));
  assert.match(html, /<html lang="ar" dir="rtl">/);
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(html.includes('Smile &lt;script&gt;'));
  assert.ok(html.includes('href="tel:+966112345678"'));
  assert.ok(
    html.includes('https://wa.me/966112345678') === false,
    'landlines get no WhatsApp link',
  );
  assert.ok(html.includes('assets/img-1.jpg'));
  assert.ok(html.includes('تعامل راقي'));
  assert.ok(!/<form/i.test(html));
});

test('template: mobile numbers get a WhatsApp button; brand colours stay readable', () => {
  const html = renderTemplate(
    makeBrief(lead({ phone: '0551234567' }), { images: [] }, 'ar'),
  );
  assert.ok(html.includes('https://wa.me/966551234567'));
  assert.equal(
    palette('#fde047').brand === '#fde047',
    false,
    'a pale yellow is darkened for white text',
  );
  assert.equal(cityFrom('King Fahd Rd, Al Olaya, Riyadh 12211, Saudi Arabia'), 'Riyadh');
});

test('finalize: noindex, visible concept notice, and no live forms', () => {
  const cfg = testConfig();
  const out = finalizeHtml(
    '<html><head><title>x</title></head><body><form action="/x"><input></form></body></html>',
    lead(),
    cfg,
    'ar',
  );
  assert.match(out, /<meta name="robots" content="noindex, nofollow" \/>/);
  assert.match(out, /تصميم مقترح لـ مجمع عيادات الابتسامة من Studio Nabd/);
  assert.ok(!/<form/i.test(out));
});

test('claude output: the HTML document is cut out of any surrounding text', () => {
  assert.equal(
    extractHtml('Sure!\n```html\n<!DOCTYPE html><html><body>x</body></html>\n```'),
    '<!DOCTYPE html><html><body>x</body></html>\n',
  );
  assert.throws(() => extractHtml('no html here'));
});

test('message: names the real problem, carries the link, sender and opt-out', () => {
  const cfg = testConfig();
  const l = lead({
    deploy: { provider: 'vercel', url: 'https://smile-preview.vercel.app', deployedAt: '' },
    audit: {
      checkedAt: '',
      finalUrl: '',
      reachable: true,
      https: false,
      score: 80,
      issues: [
        { code: 'not_mobile', points: 25, detail: '' },
        { code: 'no_https', points: 20, detail: '' },
      ],
    },
  });
  const ar = composeMessage(l, cfg, 'ar');
  assert.match(ar, /لا يظهر بشكل مناسب على الجوال/);
  assert.match(ar, /https:\/\/smile-preview\.vercel\.app/);
  assert.match(ar, /Yazeed Ahmad من Studio Nabd/);
  assert.match(ar, /بكلمة "لا"/);
  const en = composeMessage(
    l,
    { ...cfg, sender: { ...cfg.sender, company: '', email: '' } },
    'en',
  );
  assert.match(en, /I'm Yazeed Ahmad\. I visited/);
  assert.match(en, /\+966 50 000 0000$/m);
  assert.equal(
    observation(lead(), 'en'),
    'that its design could do more for your customers today',
  );
});

test('send plan: required fields it cannot fill block the send', () => {
  const cfg = testConfig();
  const fields = [
    {
      id: 'f0',
      role: 'name',
      tag: 'input',
      type: 'text',
      required: true,
      maxLength: 0,
      label: 'Name',
      options: [],
    },
    {
      id: 'f1',
      role: 'message',
      tag: 'textarea',
      type: 'textarea',
      required: true,
      maxLength: 20,
      label: 'Msg',
      options: [],
    },
    {
      id: 'f2',
      role: 'unknown',
      tag: 'input',
      type: 'text',
      required: true,
      maxLength: 0,
      label: 'Order number',
      options: [],
    },
  ];
  const plan = planValues(fields, lead(), 'a long message that will be trimmed', cfg, 'en');
  assert.deepEqual(plan.blocking, ['Order number']);
  assert.equal(plan.steps.find((s) => s.id === 'f1')?.value.length, 20);
});

test('slugify: Arabic names become readable ids', () => {
  assert.equal(slugify('مجمع عيادات الابتسامة'), 'mjma-ayadat-alabtsamh');
  assert.equal(slugify("Joe's Plumbing & Heating"), 'joe-s-plumbing-heating');
});

test('extract: text from neighbouring elements is not glued together', async () => {
  const { cleanEmails, visibleText } = await import('../src/extract.ts');
  const cheerio = await import('cheerio');
  const $ = cheerio.load(
    '<body><span>0591000387</span><a>info@refresh.sa</a><p>working hours</p><script>var x="en"</script></body>',
  );
  const text = visibleText($);
  assert.ok(!text.includes('var x'), 'scripts are not text');
  const found = [...text.matchAll(/[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}/gi)].map(
    (m) => m[0],
  );
  assert.deepEqual(found, ['info@refresh.sa']);
  assert.deepEqual(cleanEmails(['05info@refresh.sa', 'INFO@refresh.sa', 'logo@2x.png']), [
    'info@refresh.sa',
  ]);
});

test('brief: WhatsApp links get a Saudi country code', async () => {
  const { normalizeWhatsapp } = await import('../src/site/brief.ts');
  assert.equal(normalizeWhatsapp('https://wa.me/506662554'), 'https://wa.me/966506662554');
  assert.equal(normalizeWhatsapp('https://wa.me/0506662554'), 'https://wa.me/966506662554');
  assert.equal(
    normalizeWhatsapp('https://api.whatsapp.com/send?phone=966596436765'),
    'https://wa.me/966596436765',
  );
});

test('extract: Wix placeholders become full-size images', async () => {
  const { fullSizeImage } = await import('../src/extract.ts');
  assert.equal(
    fullSizeImage(
      'https://static.wixstatic.com/media/ab_12~mv2.jpg/v1/fill/w_61,h_41,blur_2/ab_12~mv2.jpg',
    ),
    'https://static.wixstatic.com/media/ab_12~mv2.jpg/v1/fit/w_1600,h_1600,q_85/ab_12~mv2.jpg',
  );
  assert.equal(fullSizeImage('https://x.sa/a.jpg'), 'https://x.sa/a.jpg');
});

test('apple: RTL, escaped, system fonts, no forms or external scripts', () => {
  const l = lead({ name: 'Smile <script>alert(1)</script>', phone: '0551234567' });
  const html = renderApple(
    makeBrief(
      l,
      { images: ['assets/img-1.jpg', 'assets/img-2.jpg', 'assets/img-3.jpg'] },
      'ar',
    ),
  );
  assert.match(html, /<html lang="ar" dir="rtl">/);
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(html.includes('Smile &lt;script&gt;'));
  assert.ok(html.includes('-apple-system'), 'SF Arabic on Apple devices');
  assert.ok(html.includes('href="tel:0551234567"'));
  assert.ok(html.includes('https://wa.me/966551234567'));
  assert.ok(html.includes('assets/img-2.jpg'), 'second photo goes in the bento grid');
  assert.ok(html.includes('تعامل راقي'), 'services are listed');
  assert.ok(!/<form/i.test(html));
  assert.ok(!/<script[^>]+src=/i.test(html), 'no external scripts');
  assert.ok(!/letter-spacing:-/.test(html), 'no negative tracking on Arabic');
});

test('message: a hand-written pitch replaces the name and the audit wording', () => {
  const cfg = testConfig();
  const l = lead({ name: 'Muroona Spine & Joint Clinic' });
  l.audit = {
    checkedAt: '',
    finalUrl: 'https://x.sa/',
    reachable: true,
    https: true,
    score: 20,
    issues: [{ code: 'slow', points: 10, detail: '' }],
  };
  l.pitch = { name: 'مركز مرونة', observation: 'أن الكلام يطلع مقصوص على الجوال' };
  const msg = composeMessage(l, cfg, 'ar');
  assert.ok(msg.includes('فريق مركز مرونة'));
  assert.ok(msg.includes('ولاحظت أن الكلام يطلع مقصوص على الجوال'));
  assert.ok(!msg.includes('بطيء'), 'the audit wording is not used');
});
