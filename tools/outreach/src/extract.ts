import * as cheerio from 'cheerio';
import type { Config } from './config.ts';
import { fetchPage, Robots } from './http.ts';
import type { FormField, FormInfo, Lang, SiteInfo } from './types.ts';
import { absUrl, clean, hostOf, isArabic, truncate, unique } from './util.ts';

type Doc = cheerio.CheerioAPI;

/** Icons, Snapchat/QR codes and placeholders: never the photo a redesign should lead with. */
const NOT_A_PHOTO =
  /icon|snap|qr[-_]?code|barcode|blank|placeholder|badge|flag|payment|mada|arrow|button|loader|spinner/i;

/**
 * Wix serves lazy-load placeholders (61px wide, blurred) and crops through
 * /v1/ transforms on the original file. Ask for the original, scaled to fit.
 */
export function fullSizeImage(src: string): string {
  const wix =
    /^(https:\/\/static\.wixstatic\.com\/media\/([^/]+\.(?:jpe?g|png|webp)))(?:\/v1\/.*)?$/i.exec(
      src,
    );
  if (wix?.[1] && wix[2]) return `${wix[1]}/v1/fit/w_1600,h_1600,q_85/${wix[2]}`;
  return src;
}

/**
 * Body text with a space between every text node. cheerio's `.text()` glues
 * neighbouring elements together, which turns "<a>info@x.sa</a><p>Riyadh"
 * into "info@x.saRiyadh" and breaks email and language detection.
 */
export function visibleText($: Doc): string {
  const parts: string[] = [];
  $('body')
    .find('*')
    .addBack()
    .not('script, style, noscript, template, svg')
    .contents()
    .each((_, node) => {
      if (node.type === 'text') parts.push(node.data);
    });
  return parts.join(' ').replace(/\s+/g, ' ');
}

/** Lower-cases, drops image names and placeholders, and drops "05info@x.sa" when "info@x.sa" is also there. */
export function cleanEmails(found: string[]): string[] {
  const all = unique(found.map((e) => e.toLowerCase().replace(/^[^a-z0-9]+/, ''))).filter(
    (e) => !/\.(png|jpe?g|gif|webp|svg)$|example\.|sentry|wixpress|domain\.com/i.test(e),
  );
  return all.filter((e) => !all.some((o) => o !== e && e.endsWith(o)));
}

const PAGE_HINTS: { kind: 'about' | 'services' | 'contact'; re: RegExp }[] = [
  {
    kind: 'contact',
    re: /contact|get-in-touch|reach-us|enquir|inquir|اتصل|تواصل|اتصال|راسلنا/i,
  },
  { kind: 'about', re: /about|who-we-are|our-story|من-نحن|من نحن|عن-|عن /i },
  {
    kind: 'services',
    re: /services|what-we-do|treatments|menu|products|خدمات|خدماتنا|منتجات|المنيو|قائمة/i,
  },
];

const SOCIAL_HOSTS: Record<string, RegExp> = {
  instagram: /instagram\.com/i,
  facebook: /facebook\.com|fb\.com/i,
  x: /(?:^|\.)x\.com|twitter\.com/i,
  tiktok: /tiktok\.com/i,
  snapchat: /snapchat\.com/i,
  linkedin: /linkedin\.com/i,
  youtube: /youtube\.com|youtu\.be/i,
};

/**
 * Collects the business's real content — the words, photos, phone numbers and
 * brand colour on their current site — so the redesign is *their* site, not
 * a template with a name swapped in. Crawls the homepage plus up to three
 * about/services/contact pages, honouring robots.txt.
 */
export async function extractSite(url: string, cfg: Config): Promise<SiteInfo> {
  const robots = new Robots(cfg);
  const home = await fetchPage(url, cfg);
  if (!home.ok) throw new Error(`homepage returned HTTP ${home.status}`);
  const base = home.finalUrl;
  const $home = cheerio.load(home.html);

  const pages: { url: string; title: string; kind?: string; $: Doc }[] = [
    { url: base, title: clean($home('title').first().text()), $: $home },
  ];

  const links = internalLinks($home, base);
  const wanted = new Map<string, string>();
  for (const hint of PAGE_HINTS) {
    const hit = links.find(
      (l) => !wanted.has(l.url) && (hint.re.test(l.url) || hint.re.test(l.text)),
    );
    if (hit) wanted.set(hit.url, hint.kind);
  }
  for (const [link, kind] of wanted) {
    if (!(await robots.allowed(link))) continue;
    try {
      const page = await fetchPage(link, cfg, 15_000);
      if (page.ok && /html/i.test(page.contentType || 'html')) {
        const $ = cheerio.load(page.html);
        pages.push({
          url: page.finalUrl,
          title: clean($('title').first().text()),
          kind,
          $,
        });
      }
    } catch {
      // A broken inner page is not worth failing the lead over.
    }
  }

  // Read the CSS before analyze() strips <style> tags out of the parsed pages.
  const cssColor = await brandColorFromCss($home, base, cfg);
  const info = analyze(pages, base);
  info.url = url;
  info.brandColor = info.brandColor ?? cssColor;
  return info;
}

export function analyze(
  pages: { url: string; title: string; kind?: string; $: Doc }[],
  base: string,
): SiteInfo {
  const home = pages[0];
  if (!home) throw new Error('analyze() needs at least one page');
  const $ = home.$;

  const allText = pages.map((p) => visibleText(p.$)).join(' ');
  const htmlLang = ($('html').attr('lang') ?? '').toLowerCase();
  const lang: Lang = htmlLang.startsWith('ar') || isArabic(allText) ? 'ar' : 'en';

  const meta = (sel: string) => clean($(sel).attr('content'));
  const siteName = meta('meta[property="og:site_name"]') || undefined;
  const title = clean($('title').first().text());
  const description =
    meta('meta[name="description" i]') || meta('meta[property="og:description"]');

  const headings: string[] = [];
  const paragraphs: string[] = [];
  const services: string[] = [];
  const images: string[] = [];
  const emails: string[] = [];
  const phones: string[] = [];
  const socials: Record<string, string> = {};
  let whatsapp: string | undefined;
  let about: string | undefined;

  const ogImage = absUrl($('meta[property="og:image"]').attr('content'), base);
  if (ogImage) images.push(ogImage);

  // Forms and CAPTCHA scripts are read before the loop below strips <script> tags.
  const contact = pages.find((p) => p.kind === 'contact');
  const form = findForm(contact ?? home) ?? (contact ? findForm(home) : undefined);

  for (const page of pages) {
    const p$ = page.$;
    p$(
      'script, style, noscript, svg, iframe, [class*="cookie" i], [id*="cookie" i]',
    ).remove();

    p$('h1, h2, h3').each((_, el) => {
      const t = clean(p$(el).text());
      if (t.length >= 3 && t.length <= 90) headings.push(t);
    });

    const pageParas: string[] = [];
    p$('p, .content div, article div').each((_, el) => {
      if (p$(el).closest('nav, footer').length) return;
      if (p$(el).children('p, div').length) return;
      const t = clean(p$(el).text());
      if (t.length >= 60 && t.length <= 900 && !/cookie|javascript|©|copyright/i.test(t))
        pageParas.push(t);
    });
    paragraphs.push(...pageParas);
    if (page.kind === 'about' && pageParas.length) about = pageParas.slice(0, 2).join(' ');

    // Services: list items or sub-headings under a heading that says "services".
    p$('h1, h2, h3, h4').each((_, el) => {
      if (
        !/services|what we (?:do|offer)|treatments|our menu|specialit|خدمات|خدماتنا|ماذا نقدم|تخصصات|منتجاتنا/i.test(
          p$(el).text(),
        )
      )
        return;
      const section = p$(el).nextUntil('h1, h2');
      section
        .find('li, h3, h4, h5, strong')
        .add(section.filter('li, h3, h4, h5'))
        .each((__, item) => {
          const t = clean(p$(item).text());
          if (t.length >= 3 && t.length <= 60) services.push(t);
        });
    });
    if (page.kind === 'services') {
      p$('main li, .services li, h3, h4').each((_, el) => {
        if (p$(el).closest('nav, footer, header').length) return;
        const t = clean(p$(el).text());
        if (t.length >= 3 && t.length <= 60) services.push(t);
      });
    }

    p$('img').each((_, el) => {
      const img = p$(el);
      const src = absUrl(
        img.attr('src') ?? img.attr('data-src') ?? img.attr('data-lazy-src'),
        page.url,
      );
      if (
        !src ||
        /\.svg(\?|$)|sprite|pixel|spacer|blank\.gif|gravatar|facebook\.com\/tr/i.test(src)
      )
        return;
      const w = Number(img.attr('width') ?? 0);
      const h = Number(img.attr('height') ?? 0);
      if ((w && w < 120) || (h && h < 90)) return;
      if (
        /logo/i.test(
          `${img.attr('class') ?? ''} ${img.attr('id') ?? ''} ${img.attr('alt') ?? ''} ${src}`,
        )
      )
        return;
      if (NOT_A_PHOTO.test(src)) return;
      images.push(fullSizeImage(src));
    });

    p$('a[href]').each((_, el) => {
      const href = (p$(el).attr('href') ?? '').trim();
      if (/^mailto:/i.test(href)) emails.push((href.slice(7).split('?')[0] ?? '').trim());
      else if (/^tel:/i.test(href)) phones.push(decodeURIComponent(href.slice(4)).trim());
      else if (/wa\.me\/|api\.whatsapp\.com|whatsapp:\/\//i.test(href)) whatsapp ??= href;
      else {
        for (const [network, re] of Object.entries(SOCIAL_HOSTS)) {
          if (re.test(href) && !/sharer|share\?|intent\/tweet/i.test(href))
            socials[network] ??= href;
        }
      }
    });

    for (const m of visibleText(p$).matchAll(/[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}/gi))
      emails.push(m[0]);
  }

  const logo = findLogo($, base);

  const h1 = clean($('h1').first().text());
  const tagline =
    h1 && h1.length <= 80 && h1.toLowerCase() !== (siteName ?? title).toLowerCase()
      ? h1
      : undefined;

  return {
    url: base,
    finalUrl: base,
    lang,
    dir: lang === 'ar' ? 'rtl' : 'ltr',
    title,
    description: truncate(description, 300),
    siteName,
    tagline,
    headings: unique(headings).slice(0, 30),
    paragraphs: unique(paragraphs)
      .slice(0, 14)
      .map((p) => truncate(p, 600)),
    services: unique(services.map((s) => s.replace(/[:\-–•·]+$/, '').trim()))
      .filter(
        (s) =>
          !/^(home|contact|about|read more|learn more|more|الرئيسية|اقرأ المزيد|المزيد)$/i.test(
            s,
          ),
      )
      .slice(0, 12),
    about: about ? truncate(about, 900) : undefined,
    logo,
    images: unique(images).slice(0, 16),
    emails: cleanEmails(emails).slice(0, 5),
    phones: unique(phones.filter((p) => p.replace(/\D/g, '').length >= 7)).slice(0, 4),
    socials,
    whatsapp,
    brandColor: themeColor($),
    pages: pages.map((p) => ({ url: p.url, title: p.title })),
    contactPage: contact?.url,
    form,
  };
}

function internalLinks($: Doc, base: string): { url: string; text: string }[] {
  const host = hostOf(base);
  const out: { url: string; text: string }[] = [];
  $('a[href]').each((_, el) => {
    const url = absUrl($(el).attr('href'), base);
    if (!url || hostOf(url) !== host || !/^https?:/.test(url)) return;
    if (/\.(pdf|jpe?g|png|gif|zip|docx?)(\?|$)/i.test(url)) return;
    const clean_ = url.split('#')[0] ?? url;
    if (clean_ === base || clean_ === base.replace(/\/$/, '')) return;
    out.push({ url: clean_, text: clean($(el).text()) });
  });
  return out;
}

function findLogo($: Doc, base: string): string | undefined {
  const candidates = [
    $(
      'img[class*="logo" i], img[id*="logo" i], img[alt*="logo" i], img[src*="logo" i], .logo img, #logo img, header img',
    )
      .first()
      .attr('src'),
    $('link[rel="apple-touch-icon" i]').attr('href'),
    $('link[rel~="icon" i][sizes]').last().attr('href'),
  ];
  for (const c of candidates) {
    const url = absUrl(c, base);
    if (url) return url;
  }
  return undefined;
}

function themeColor($: Doc): string | undefined {
  const c = clean($('meta[name="theme-color" i]').attr('content'));
  return /^#[0-9a-f]{6}$/i.test(c) && usableBrand(c) ? c.toLowerCase() : undefined;
}

async function brandColorFromCss(
  $: Doc,
  base: string,
  cfg: Config,
): Promise<string | undefined> {
  let css =
    $('style').text() +
    ' ' +
    $('[style]')
      .map((_, el) => $(el).attr('style'))
      .get()
      .join(' ');
  const sheets = $('link[rel="stylesheet" i]')
    .map((_, el) => absUrl($(el).attr('href'), base))
    .get()
    .filter((u): u is string => Boolean(u) && hostOf(u) === hostOf(base))
    .slice(0, 2);
  for (const sheet of sheets) {
    try {
      const page = await fetchPage(sheet, cfg, 10_000);
      if (page.ok) css += ' ' + page.html.slice(0, 400_000);
    } catch {
      // ignore
    }
  }
  return dominantColor(css);
}

/** The most frequent saturated, mid-lightness colour in the CSS. */
export function dominantColor(css: string): string | undefined {
  const counts = new Map<string, number>();
  for (const m of css.matchAll(/#([0-9a-f]{6}|[0-9a-f]{3})\b/gi)) {
    let hex = (m[1] ?? '').toLowerCase();
    if (hex.length === 3) hex = [...hex].map((c) => c + c).join('');
    const color = `#${hex}`;
    if (usableBrand(color)) counts.set(color, (counts.get(color) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
}

function usableBrand(hex: string): boolean {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const lightness = (max + min) / 2 / 255;
  const saturation =
    max === min ? 0 : (max - min) / 255 / (1 - Math.abs(2 * lightness - 1));
  return saturation > 0.35 && lightness > 0.18 && lightness < 0.72;
}

const CAPTCHA_PATTERNS: [string, RegExp][] = [
  ['recaptcha', /g-recaptcha|recaptcha\/api|grecaptcha/i],
  ['hcaptcha', /h-captcha|hcaptcha\.com/i],
  ['turnstile', /cf-turnstile|challenges\.cloudflare\.com\/turnstile/i],
  ['friendly-captcha', /frc-captcha|friendlycaptcha/i],
  ['captcha', /captcha/i],
];

export function detectCaptcha(html: string): string | undefined {
  return CAPTCHA_PATTERNS.find(([, re]) => re.test(html))?.[0];
}

/** Static look at the page's best contact form. The sender re-checks live in a browser. */
export function findForm(page: { url: string; $: Doc }): FormInfo | undefined {
  const $ = page.$;
  let best: { score: number; form: FormInfo } | undefined;
  $('form').each((_, el) => {
    const form = $(el);
    if (form.find('input[type="password" i]').length) return;
    const fields: FormField[] = [];
    form.find('input, textarea, select').each((__, f) => {
      const field = $(f);
      const type = (field.attr('type') ?? f.tagName).toLowerCase();
      if (['hidden', 'submit', 'button', 'image', 'reset', 'file'].includes(type)) return;
      const id = field.attr('id');
      const label = clean(
        (id ? $(`label[for="${id}"]`).text() : '') ||
          field.attr('placeholder') ||
          field.attr('aria-label') ||
          field.closest('label').text(),
      );
      fields.push({
        name: field.attr('name') ?? id ?? '',
        type: f.tagName === 'textarea' ? 'textarea' : type,
        label,
        required: field.is('[required]'),
      });
    });
    const hasMessage = fields.some((f) => f.type === 'textarea');
    const hasEmail = fields.some(
      (f) => f.type === 'email' || /mail|بريد/i.test(`${f.name} ${f.label}`),
    );
    const isSearch =
      fields.length <= 2 &&
      fields.some((f) => f.type === 'search' || /^(s|q|search)$/i.test(f.name));
    if (isSearch || (!hasMessage && fields.length < 3)) return;
    const score = (hasMessage ? 3 : 0) + (hasEmail ? 2 : 0) + Math.min(fields.length, 6);
    const formHtml = $.html(form);
    const captchaKind = detectCaptcha(formHtml) ?? detectCaptcha($.html());
    const info: FormInfo = {
      pageUrl: page.url,
      action: absUrl(form.attr('action'), page.url) ?? page.url,
      method: (form.attr('method') ?? 'get').toLowerCase(),
      fields,
      hasCaptcha: Boolean(captchaKind),
      captchaKind,
    };
    if (!best || score > best.score) best = { score, form: info };
  });
  return best?.form;
}
