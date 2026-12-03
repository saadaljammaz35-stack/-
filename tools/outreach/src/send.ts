import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import type { Config } from './config.ts';
import type { Lang, Lead } from './types.ts';
import { errorMessage, unique } from './util.ts';

export type SendOutcome = 'dry_run' | 'sent' | 'unconfirmed' | 'needs_manual' | 'failed';

export interface SendResult {
  outcome: SendOutcome;
  reason: string;
  pageUrl?: string;
  screenshots: string[];
}

export interface SendOptions {
  confirm: boolean;
  lang: Lang;
  screenshotsDir: string;
}

interface MarkedField {
  id: string;
  role: string;
  tag: string;
  type: string;
  required: boolean;
  maxLength: number;
  label: string;
  options: string[];
}

interface MarkResult {
  found: boolean;
  captcha?: string;
  fields: MarkedField[];
  hasSubmit: boolean;
}

export async function openBrowser(cfg: Config, headed = false): Promise<Browser> {
  return chromium.launch({ headless: !headed, executablePath: cfg.chromePath });
}

/**
 * Delivers the message through the business's own contact form, the way a
 * person would: opens the page in a real browser, fills only the visible
 * fields (honeypots stay empty), and — only with `confirm` — presses submit.
 *
 * It never solves or bypasses a CAPTCHA. A protected form, a required field it
 * can't map, or a page with no form at all comes back as `needs_manual`, with
 * the message ready to paste by hand.
 */
export async function sendViaContactForm(
  browser: Browser,
  lead: Lead,
  message: string,
  cfg: Config,
  opts: SendOptions,
): Promise<SendResult> {
  const site = lead.site;
  const base = site?.finalUrl ?? lead.website;
  if (!base) return { outcome: 'needs_manual', reason: 'no website', screenshots: [] };

  mkdirSync(opts.screenshotsDir, { recursive: true });
  const shot = (suffix: string) =>
    path.join(opts.screenshotsDir, `${lead.id}-${suffix}.png`);
  const origin = new URL(base).origin;
  const candidates = unique(
    [
      site?.form?.pageUrl,
      site?.contactPage,
      base,
      `${origin}/contact`,
      `${origin}/contact-us`,
    ].filter((u): u is string => Boolean(u)),
  );

  const context = await browser.newContext({
    locale: opts.lang === 'ar' ? 'ar-SA' : 'en-US',
    viewport: { width: 1280, height: 900 },
  });
  const page = await context.newPage();
  const dialogs: string[] = [];
  page.on('dialog', (d) => {
    dialogs.push(d.message());
    void d.accept().catch(() => undefined);
  });

  try {
    let marked: MarkResult | undefined;
    let pageUrl: string | undefined;
    for (const url of candidates) {
      try {
        const res = await page.goto(url, {
          waitUntil: 'domcontentloaded',
          timeout: 30_000,
        });
        if (!res || res.status() >= 400) continue;
        await page
          .waitForLoadState('networkidle', { timeout: 6_000 })
          .catch(() => undefined);
        const result = await page.evaluate(markContactForm);
        if (result.found) {
          marked = result;
          pageUrl = page.url();
          break;
        }
      } catch {
        // try the next candidate page
      }
    }

    if (!marked || !pageUrl) {
      return { outcome: 'needs_manual', reason: 'no contact form found', screenshots: [] };
    }
    if (marked.captcha) {
      await shootForm(page, shot('form'));
      return {
        outcome: 'needs_manual',
        reason: `form is protected by ${marked.captcha}`,
        pageUrl,
        screenshots: [shot('form')],
      };
    }

    const plan = planValues(marked.fields, lead, message, cfg, opts.lang);
    if (plan.blocking.length) {
      return {
        outcome: 'needs_manual',
        reason: `required field(s) I can't fill: ${plan.blocking.join(', ')}`,
        pageUrl,
        screenshots: [],
      };
    }
    if (!marked.hasSubmit)
      return {
        outcome: 'needs_manual',
        reason: 'no submit button found',
        pageUrl,
        screenshots: [],
      };

    for (const step of plan.steps) {
      const loc = page.locator(`[data-outreach-id="${step.id}"]`);
      if (step.kind === 'fill') await loc.fill(step.value, { timeout: 5_000 });
      else if (step.kind === 'check') await loc.check({ timeout: 5_000, force: true });
      else await loc.selectOption({ label: step.value }, { timeout: 5_000 });
    }

    const filled = shot('filled');
    await shootForm(page, filled);

    if (!opts.confirm) {
      return {
        outcome: 'dry_run',
        reason: `filled ${plan.steps.length} field(s); not submitted`,
        pageUrl,
        screenshots: [filled],
      };
    }

    return await submitAndVerify(page, pageUrl, shot('sent'), filled, dialogs);
  } catch (err) {
    return { outcome: 'failed', reason: errorMessage(err), screenshots: [] };
  } finally {
    await context.close();
  }
}

async function submitAndVerify(
  page: Page,
  pageUrl: string,
  afterShot: string,
  filledShot: string,
  dialogs: string[],
): Promise<SendResult> {
  const before = await page.evaluate(() => document.body.innerText);
  const posts: number[] = [];
  page.on('response', (res) => {
    const method = res.request().method();
    if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS')
      posts.push(res.status());
  });

  await page.locator('[data-outreach-submit]').first().click({ timeout: 10_000 });
  await page.waitForTimeout(2_500);
  await page.waitForLoadState('networkidle', { timeout: 12_000 }).catch(() => undefined);

  const after = await page
    .evaluate(() => {
      const form = document.querySelector('[data-outreach-form]') as HTMLElement | null;
      return {
        text: document.body.innerText,
        url: location.href,
        formVisible: Boolean(form && form.offsetParent !== null),
        invalid: form ? form.querySelectorAll(':invalid').length : 0,
      };
    })
    .catch(() => ({ text: '', url: page.url(), formVisible: false, invalid: 0 }));
  await page.screenshot({ path: afterShot }).catch(() => undefined);
  const screenshots = [filledShot, afterShot];

  const SUCCESS =
    /thank|success|received|been sent|message sent|get back to you|be in touch|شكر|تم الإرسال|تم ارسال|تم إرسال|تم استلام|وصلت|سنتواصل|سيتم التواصل/i;
  const newText = after.text.replace(before, '');
  const confirmed =
    SUCCESS.test(newText) ||
    dialogs.some((d) => SUCCESS.test(d)) ||
    (after.url !== pageUrl &&
      /thank|success|sent|شكر/i.test(decodeURIComponent(after.url)));

  if (confirmed)
    return {
      outcome: 'sent',
      reason: 'confirmation shown after submit',
      pageUrl,
      screenshots,
    };
  if (after.invalid > 0)
    return {
      outcome: 'failed',
      reason: `${after.invalid} field(s) failed validation`,
      pageUrl,
      screenshots,
    };
  if (posts.some((s) => s >= 400))
    return {
      outcome: 'failed',
      reason: `form endpoint answered HTTP ${posts.find((s) => s >= 400)}`,
      pageUrl,
      screenshots,
    };
  if (posts.length || !after.formVisible) {
    return {
      outcome: 'unconfirmed',
      reason: 'submitted, but the page showed no clear confirmation',
      pageUrl,
      screenshots,
    };
  }
  return {
    outcome: 'needs_manual',
    reason: 'pressing submit did nothing visible',
    pageUrl,
    screenshots,
  };
}

/**
 * Screenshots just the form. Headless Chromium paints a blank page when a
 * right-to-left page holds an element parked far off-screen (the classic
 * honeypot trick), so those are hidden for the capture and restored after.
 */
async function shootForm(page: Page, file: string): Promise<void> {
  await page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    for (const el of document.querySelectorAll<HTMLElement>('body *')) {
      const r = el.getBoundingClientRect();
      if (r.right < -100 || r.left > width + 100) {
        el.dataset.outreachDisplay = el.style.display || 'unset';
        el.style.display = 'none';
      }
    }
  });
  try {
    const form = page.locator('[data-outreach-form]').first();
    await form.scrollIntoViewIfNeeded({ timeout: 3_000 });
    await form.screenshot({ path: file, timeout: 10_000 });
  } catch {
    await page.screenshot({ path: file }).catch(() => undefined);
  } finally {
    await page.evaluate(() => {
      for (const el of document.querySelectorAll<HTMLElement>('[data-outreach-display]')) {
        el.style.display =
          el.dataset.outreachDisplay === 'unset' ? '' : (el.dataset.outreachDisplay ?? '');
        delete el.dataset.outreachDisplay;
      }
    });
  }
}

type Step = { id: string; kind: 'fill' | 'check' | 'select'; value: string };

export function planValues(
  fields: MarkedField[],
  lead: Lead,
  message: string,
  cfg: Config,
  lang: Lang,
): { steps: Step[]; blocking: string[] } {
  const s = cfg.sender;
  const [first, ...rest] = s.name.split(/\s+/);
  const subject =
    lang === 'ar'
      ? `تصميم جديد مقترح لموقع ${lead.name}`
      : `A redesign concept for ${lead.name}'s website`;
  const values: Record<string, string> = {
    name: s.name,
    first_name: first ?? s.name,
    last_name: rest.join(' ') || first || s.name,
    email: s.email,
    phone: s.phone,
    company: s.company || s.name,
    website: s.website || lead.deploy?.url || '',
    subject,
    message,
  };

  const steps: Step[] = [];
  const blocking: string[] = [];
  const used = new Set<string>();
  for (const f of fields) {
    if (f.role === 'consent' || (f.role === 'radio' && f.required)) {
      steps.push({ id: f.id, kind: 'check', value: '' });
      continue;
    }
    if (f.role === 'select') {
      if (!f.required) continue;
      const pick =
        f.options.find((o) =>
          /general|inquir|enquir|other|website|استفسار|عام|أخرى|اخرى/i.test(o),
        ) ?? f.options[0];
      if (pick) steps.push({ id: f.id, kind: 'select', value: pick });
      else blocking.push(f.label || 'select');
      continue;
    }
    let value = values[f.role];
    if (value === undefined || value === '' || (used.has(f.role) && !f.required)) {
      if (f.required) blocking.push(f.label || f.role);
      continue;
    }
    used.add(f.role);
    if (f.maxLength > 0 && value.length > f.maxLength)
      value = value.slice(0, f.maxLength - 1) + '…';
    steps.push({ id: f.id, kind: 'fill', value });
  }
  if (!fields.some((f) => f.role === 'message')) blocking.push('no message box');
  return { steps, blocking };
}

/**
 * Runs inside the page. Finds the most contact-like form, tags it and its
 * visible fields with data attributes, and reports what it found. Kept free
 * of outside references because Playwright serialises it into the browser.
 */
function markContactForm(): MarkResult {
  const visible = (el: Element): boolean => {
    const h = el as HTMLElement;
    const style = getComputedStyle(h);
    const rect = h.getBoundingClientRect();
    const offscreen =
      rect.right + window.scrollX <= 0 ||
      rect.bottom + window.scrollY <= 0 ||
      rect.left + window.scrollX >= document.documentElement.scrollWidth;
    return (
      style.display !== 'none' &&
      style.visibility !== 'hidden' &&
      Number(style.opacity) > 0.05 &&
      rect.width > 4 &&
      rect.height > 4 &&
      !offscreen &&
      h.getAttribute('aria-hidden') !== 'true' &&
      !h.closest('[aria-hidden="true"]')
    );
  };
  const labelOf = (el: HTMLElement): string => {
    const id = el.id;
    const byFor = id ? document.querySelector(`label[for="${CSS.escape(id)}"]`) : null;
    const wrap = el.closest('label');
    return (
      (byFor?.textContent || wrap?.textContent || '') +
      ' ' +
      (el.getAttribute('placeholder') || '') +
      ' ' +
      (el.getAttribute('aria-label') || '')
    )
      .replace(/\s+/g, ' ')
      .trim();
  };

  const html = document.documentElement.outerHTML;
  const captcha = document.querySelector(
    'iframe[src*="recaptcha"], .g-recaptcha, script[src*="recaptcha"]',
  )
    ? 'reCAPTCHA'
    : document.querySelector('iframe[src*="hcaptcha"], .h-captcha')
      ? 'hCaptcha'
      : document.querySelector('iframe[src*="challenges.cloudflare.com"], .cf-turnstile')
        ? 'Cloudflare Turnstile'
        : document.querySelector('[data-sitekey], .frc-captcha') ||
            /captcha/i.test(
              html.slice(0, 500_000).replace(/<script[\s\S]*?<\/script>/gi, ''),
            )
          ? 'a CAPTCHA'
          : undefined;

  const containers: Element[] = [...document.querySelectorAll('form')];
  if (!containers.length) {
    for (const ta of document.querySelectorAll('textarea')) {
      const box = ta.closest('section, article, div');
      if (box && box.querySelector('button')) containers.push(box);
    }
  }

  let best: { el: Element; score: number } | undefined;
  for (const c of containers) {
    if (c.querySelector('input[type="password"]')) continue;
    const inputs = [...c.querySelectorAll('input, textarea, select')].filter(
      (i) =>
        !['hidden', 'submit', 'button', 'image', 'reset', 'file'].includes(
          (i as HTMLInputElement).type,
        ) && visible(i),
    );
    const hasTextarea = inputs.some((i) => i.tagName === 'TEXTAREA');
    const isSearch =
      inputs.length <= 2 &&
      inputs.some(
        (i) =>
          (i as HTMLInputElement).type === 'search' ||
          /^(s|q|search)$/i.test((i as HTMLInputElement).name),
      );
    if (isSearch || (!hasTextarea && inputs.length < 3) || !visible(c)) continue;
    const hasEmail = inputs.some((i) => (i as HTMLInputElement).type === 'email');
    const score = (hasTextarea ? 3 : 0) + (hasEmail ? 2 : 0) + Math.min(inputs.length, 6);
    if (!best || score > best.score) best = { el: c, score };
  }
  if (!best) return { found: false, captcha, fields: [], hasSubmit: false };

  const form = best.el;
  form.setAttribute('data-outreach-form', '1');
  const fields: MarkedField[] = [];
  let n = 0;
  for (const el of form.querySelectorAll('input, textarea, select')) {
    const input = el as HTMLInputElement;
    const type = (input.type || el.tagName).toLowerCase();
    if (['hidden', 'submit', 'button', 'image', 'reset', 'file'].includes(type)) continue;
    if (!visible(el) && type !== 'checkbox' && type !== 'radio') continue;
    // Honeypots: fields humans never see or reach. Filling one marks the message as spam.
    if (
      /honeypot|ohnohoney|(^|[_-])hp([_-]|$)|leave.*blank|do not fill|bot.?field/i.test(
        `${input.name} ${input.id} ${input.className}`,
      )
    )
      continue;
    if (input.tabIndex < 0 && type !== 'checkbox' && type !== 'radio') continue;
    const label = labelOf(input);
    const desc = `${input.name} ${input.id} ${input.autocomplete} ${label}`.toLowerCase();
    let role = 'unknown';
    if (el.tagName === 'TEXTAREA') role = 'message';
    else if (el.tagName === 'SELECT') role = 'select';
    else if (type === 'checkbox') role = input.required ? 'consent' : 'optional';
    else if (type === 'radio') role = 'radio';
    else if (type === 'email' || /e-?mail|بريد|ايميل|إيميل/.test(desc)) role = 'email';
    else if (
      type === 'tel' ||
      /phone|(^|[\s_-])tel([\s_-]|$)|mobile|cell|whats|جوال|هاتف|موبايل|رقم/.test(desc)
    )
      role = 'phone';
    else if (type === 'url' || /website|web site|url|الموقع/.test(desc)) role = 'website';
    else if (/subject|topic|regarding|موضوع|عنوان/.test(desc)) role = 'subject';
    else if (/company|business|organi[sz]ation|firm|شركة|منشأة|مؤسسة/.test(desc))
      role = 'company';
    else if (/full.?name|your.?name|الاسم الكامل/.test(desc)) role = 'name';
    else if (/(^|[^a-z])(first|fname|given)|الاسم الأول/.test(desc)) role = 'first_name';
    else if (/(^|[^a-z])(last|lname|surname|family)|العائلة|الاسم الأخير/.test(desc))
      role = 'last_name';
    else if (/name|اسم|الاسم/.test(desc)) role = 'name';
    else if (/message|comment|enquiry|inquiry|details|رسالة|استفسار|ملاحظات/.test(desc))
      role = 'message';
    if (role === 'optional') continue;
    if (role === 'radio') {
      const group = form.querySelectorAll(
        `input[type="radio"][name="${CSS.escape(input.name)}"]`,
      );
      if ([...group].some((r) => (r as HTMLInputElement).checked) || group[0] !== el)
        continue;
    }
    const id = `f${n++}`;
    el.setAttribute('data-outreach-id', id);
    fields.push({
      id,
      role,
      tag: el.tagName.toLowerCase(),
      type,
      required: input.required || el.getAttribute('aria-required') === 'true',
      maxLength: input.maxLength > 0 ? input.maxLength : 0,
      label: label.slice(0, 60),
      options:
        el.tagName === 'SELECT'
          ? [...(el as HTMLSelectElement).options]
              .filter((o) => o.value && !o.disabled)
              .map((o) => o.label.trim())
          : [],
    });
  }

  const submit =
    form.querySelector('[type="submit"]') ??
    form.querySelector('button:not([type="button"]):not([type="reset"])') ??
    form.querySelector('button, [role="button"]');
  if (submit) submit.setAttribute('data-outreach-submit', '1');
  return { found: true, captcha, fields, hasSubmit: Boolean(submit) };
}
