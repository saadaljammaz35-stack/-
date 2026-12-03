import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Browser } from 'playwright';
import type { Config } from './config.ts';
import { composeMessage } from './message.ts';
import type { Lead } from './types.ts';
import { escapeHtml as e, mapLimit } from './util.ts';

export interface Shots {
  before?: string;
  desktop?: string;
  mobile?: string;
}

/** Before/after screenshots of one lead: their current site, and the redesign on desktop and phone. */
export async function screenshotLead(
  browser: Browser,
  lead: Lead,
  cfg: Config,
): Promise<Shots> {
  const dir = path.join(cfg.outDir, 'review');
  mkdirSync(dir, { recursive: true });
  const shots: Shots = {};
  // The local build is what gets reviewed: it always exists and never sits behind a login.
  const local = lead.build ? path.join(lead.build.dir, 'index.html') : undefined;
  const target =
    local && existsSync(local) ? pathToFileURL(local).toString() : lead.deploy?.url;

  const grab = async (url: string, file: string, mobile: boolean) => {
    const ctx = await browser.newContext(
      mobile
        ? {
            viewport: { width: 390, height: 844 },
            deviceScaleFactor: 2,
            isMobile: true,
            hasTouch: true,
          }
        : { viewport: { width: 1280, height: 800 } },
    );
    try {
      const page = await ctx.newPage();
      await page.goto(url, { waitUntil: 'load', timeout: 30_000 });
      await page.waitForTimeout(600);
      await page.screenshot({ path: path.join(dir, file) });
      return file;
    } catch {
      return undefined;
    } finally {
      await ctx.close();
    }
  };

  if (lead.website)
    shots.before = await grab(
      lead.audit?.finalUrl ?? lead.website,
      `${lead.id}-before.png`,
      false,
    );
  if (target) {
    shots.desktop = await grab(target, `${lead.id}-after.png`, false);
    shots.mobile = await grab(target, `${lead.id}-after-mobile.png`, true);
  }
  return shots;
}

/** Writes output/review.html: one card per lead with before/after, audit findings and the exact message. */
export async function writeReviewPage(
  browser: Browser,
  leads: Lead[],
  cfg: Config,
): Promise<string> {
  const shots = await mapLimit(leads, 3, (lead) => screenshotLead(browser, lead, cfg));
  const cards = leads.map((lead, i) => card(lead, shots[i] ?? {}, cfg)).join('\n');
  const file = path.join(cfg.outDir, 'review.html');
  writeFileSync(
    file,
    `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Outreach review — ${leads.length} leads</title>
<style>
body{margin:0;font:15px/1.55 system-ui,-apple-system,'Segoe UI',Tahoma,sans-serif;background:#f4f5f7;color:#111827}
header{padding:28px 32px;background:#0b1220;color:#fff}header h1{margin:0;font-size:22px}header p{margin:6px 0 0;color:#9ca3af}
main{padding:24px 32px;display:grid;gap:24px}
.card{background:#fff;border-radius:16px;box-shadow:0 1px 3px rgba(0,0,0,.08);overflow:hidden}
.top{display:flex;gap:16px;align-items:baseline;flex-wrap:wrap;padding:18px 22px;border-bottom:1px solid #eef0f3}
.top h2{margin:0;font-size:18px}.pill{font-size:12px;padding:2px 10px;border-radius:99px;background:#eef2ff;color:#3730a3}
.score{margin-inline-start:auto;font-weight:700}.score.high{color:#b91c1c}.score.mid{color:#b45309}
.shots{display:grid;grid-template-columns:1fr 1fr 220px;gap:14px;padding:18px 22px}
.shots figure{margin:0}.shots img{width:100%;border:1px solid #e5e7eb;border-radius:10px}.shots figcaption{font-size:12px;color:#6b7280;margin-top:4px}
.empty{display:grid;place-items:center;aspect-ratio:16/10;border:1px dashed #d1d5db;border-radius:10px;color:#9ca3af}
.meta{display:grid;grid-template-columns:1fr 1fr;gap:22px;padding:0 22px 20px}
.meta h3{font-size:13px;text-transform:uppercase;letter-spacing:.06em;color:#6b7280;margin:0 0 8px}
.meta ul{margin:0;padding-inline-start:18px}.meta li,pre{unicode-bidi:plaintext}
pre{white-space:pre-wrap;background:#f9fafb;border:1px solid #eef0f3;border-radius:10px;padding:14px;font:14px/1.75 system-ui,-apple-system,'Segoe UI',Tahoma,sans-serif;margin:0}
code{background:#f3f4f6;padding:1px 6px;border-radius:6px}
@media(max-width:900px){.shots,.meta{grid-template-columns:1fr}}
</style>
</head>
<body>
<header><h1>Outreach review</h1><p>${leads.length} lead(s). Approve with <code>npm run outreach -- approve &lt;id&gt;</code>, veto with <code>reject &lt;id&gt;</code>.</p></header>
<main>
${cards || '<p>No built leads yet. Run <code>build</code> first.</p>'}
</main>
</body>
</html>
`,
  );
  return file;
}

function card(lead: Lead, shots: Shots, cfg: Config): string {
  const img = (file: string | undefined, caption: string) =>
    `<figure>${file && existsSync(path.join(cfg.outDir, 'review', file)) ? `<img src="review/${e(file)}" alt="${e(caption)}" loading="lazy" />` : '<div class="empty">no screenshot</div>'}<figcaption>${e(caption)}</figcaption></figure>`;
  const score = lead.audit?.score ?? 0;
  let message = '';
  try {
    message = composeMessage(lead, cfg);
  } catch (err) {
    message = String(err);
  }
  const link =
    lead.deploy?.url ??
    (lead.build ? pathToFileURL(path.join(lead.build.dir, 'index.html')).toString() : '');
  return `<section class="card" id="${e(lead.id)}">
  <div class="top">
    <h2>${e(lead.name)}</h2><span class="pill">${e(lead.status)}</span><code>${e(lead.id)}</code>
    ${lead.website ? `<a href="${e(lead.website)}" target="_blank" rel="noopener">current site</a>` : ''}
    ${link ? `<a href="${e(link)}" target="_blank" rel="noopener">new site</a>` : ''}
    <span class="score ${score >= 60 ? 'high' : score >= 35 ? 'mid' : ''}">needs redesign: ${score}/100</span>
  </div>
  <div class="shots">${img(shots.before, 'Current site')}${img(shots.desktop, 'Redesign — desktop')}${img(shots.mobile, 'Redesign — phone')}</div>
  <div class="meta">
    <div><h3>Audit</h3><ul>${(lead.audit?.issues ?? []).map((i) => `<li>${e(i.detail)} <small>(+${i.points})</small></li>`).join('') || '<li>—</li>'}</ul>
    <h3 style="margin-top:14px">Delivery</h3><p>${lead.site?.form ? `Contact form on ${e(lead.site.form.pageUrl)}${lead.site.form.hasCaptcha ? ` — protected by ${e(lead.site.form.captchaKind ?? 'CAPTCHA')} (manual send)` : ''}` : 'No form found while crawling; the sender re-checks live.'}</p>
    ${lead.outreach?.result ? `<p><strong>Last attempt:</strong> ${e(lead.outreach.result)}</p>` : ''}</div>
    <div><h3>Message</h3><pre dir="auto">${e(message)}</pre></div>
  </div>
</section>`;
}
