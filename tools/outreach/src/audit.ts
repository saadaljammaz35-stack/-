import * as cheerio from 'cheerio';
import type { Config } from './config.ts';
import { fetchPage, type FetchedPage } from './http.ts';
import type { Audit, AuditIssue } from './types.ts';
import { errorMessage, nowIso } from './util.ts';

/**
 * Scores how badly a site needs a redesign, 0 (modern) to 100 (ancient or
 * broken). Each issue carries the points it contributed so the score is
 * explainable, and the issue codes feed the outreach message ("your site
 * doesn't fit on a phone") — the most persuasive line in it.
 */
export async function auditSite(
  url: string,
  cfg: Config,
  opts: { pagespeed?: boolean } = {},
): Promise<Audit> {
  let page: FetchedPage | undefined;
  let httpsFailed = false;

  const httpsUrl = url.replace(/^http:/i, 'https:');
  try {
    page = await fetchPage(httpsUrl, cfg);
  } catch {
    httpsFailed = true;
  }
  if (!page || !page.ok) {
    try {
      const plain = await fetchPage(url.replace(/^https:/i, 'http:'), cfg);
      if (plain.ok || !page) page = plain;
    } catch (err) {
      if (!page) {
        return {
          checkedAt: nowIso(),
          finalUrl: url,
          reachable: false,
          https: false,
          score: 100,
          issues: [{ code: 'unreachable', points: 100, detail: errorMessage(err) }],
        };
      }
    }
  }

  const audit = scoreHtml(page.html, {
    finalUrl: page.finalUrl,
    status: page.status,
    ms: page.ms,
    bytes: page.bytes,
    httpsFailed,
  });

  if (opts.pagespeed && cfg.googleKey) {
    const ps = await pagespeedMobile(page.finalUrl, cfg.googleKey).catch(() => undefined);
    if (ps !== undefined) {
      audit.pagespeedMobile = ps;
      if (ps < 50) addIssue(audit, 'slow_mobile', 12, `PageSpeed mobile score ${ps}/100`);
      else if (ps < 70)
        addIssue(audit, 'slow_mobile', 6, `PageSpeed mobile score ${ps}/100`);
    }
  }
  return audit;
}

export interface PageFacts {
  finalUrl: string;
  status: number;
  ms: number;
  bytes: number;
  httpsFailed?: boolean;
  now?: Date;
}

export function scoreHtml(html: string, facts: PageFacts): Audit {
  const $ = cheerio.load(html);
  const text = $('body').text().replace(/\s+/g, ' ');
  const https = facts.finalUrl.startsWith('https:');
  const audit: Audit = {
    checkedAt: nowIso(),
    finalUrl: facts.finalUrl,
    reachable: facts.status < 400,
    https,
    status: facts.status,
    responseMs: facts.ms,
    bytes: facts.bytes,
    score: 0,
    issues: [],
  };

  if (facts.status >= 400) {
    addIssue(audit, 'http_error', 60, `The homepage answers HTTP ${facts.status}`);
  }

  if (
    /domain (?:name )?(?:is )?for sale|buy this domain|this domain may be for sale|parked (?:free|domain)|hugedomains|sedoparking|domain has expired/i.test(
      text,
    )
  ) {
    addIssue(audit, 'parked', 80, 'The domain shows a parking or for-sale page');
  } else if (/account (?:has been )?suspended|bandwidth limit exceeded/i.test(text)) {
    addIssue(audit, 'suspended', 80, 'The hosting account is suspended');
  } else if (
    text.length < 400 &&
    /under construction|coming soon|قريباً|قريبا|تحت الإنشاء|تحت الانشاء/i.test(text)
  ) {
    addIssue(
      audit,
      'under_construction',
      50,
      'The site is an "under construction" placeholder',
    );
  }

  if (!https) {
    addIssue(
      audit,
      'no_https',
      20,
      facts.httpsFailed
        ? 'HTTPS does not work; browsers mark the site "Not secure"'
        : 'Served without HTTPS',
    );
  }

  const viewport = $('meta[name="viewport" i]').attr('content') ?? '';
  if (!/width\s*=\s*device-width/i.test(viewport)) {
    addIssue(
      audit,
      'not_mobile',
      25,
      'No responsive viewport — the page renders as a shrunken desktop site on phones',
    );
  }

  const years = [
    ...text.matchAll(
      /(?:©|&copy;|copyright|\(c\)|جميع الحقوق)[^0-9]{0,40}((?:19|20)\d{2})(?:\s*[-–]\s*((?:19|20)\d{2}))?/gi,
    ),
  ]
    .map((m) => Number(m[2] ?? m[1]))
    .filter((y) => y > 1990);
  if (years.length) {
    const latest = Math.max(...years);
    const age = (facts.now ?? new Date()).getFullYear() - latest;
    if (age >= 6)
      addIssue(audit, 'stale_copyright', 15, `Copyright notice last updated ${latest}`);
    else if (age >= 3)
      addIssue(audit, 'stale_copyright', 8, `Copyright notice last updated ${latest}`);
  }

  const generator = $('meta[name="generator" i]').attr('content') ?? '';
  const oldGen =
    /(frontpage|dreamweaver|iweb|microsoft word|joomla! 1\.|joomla! 2\.|wordpress [1-4]\.)/i.exec(
      generator,
    );
  if (oldGen) addIssue(audit, 'old_platform', 12, `Built with ${generator}`);

  const jq = /jquery[.-]?(1\.\d+|2\.\d+)(?:\.\d+)?(?:\.min)?\.js/i.exec(html);
  if (jq) addIssue(audit, 'old_jquery', 6, `Loads jQuery ${jq[1]}`);

  const legacyTags = $('font, center, marquee, blink, frameset, frame, applet').length;
  const flash = $(
    'embed[src$=".swf" i], object[data$=".swf" i], param[value$=".swf" i]',
  ).length;
  if (flash) addIssue(audit, 'flash', 15, 'Uses Flash, which no browser runs any more');
  if (legacyTags > 0)
    addIssue(
      audit,
      'legacy_html',
      Math.min(12, 4 + legacyTags),
      `${legacyTags} obsolete HTML tags (<font>, <center>, <marquee>…)`,
    );

  const layoutTables = $('table').filter(
    (_, el) => $(el).find('table, img').length > 0,
  ).length;
  const semantic = $('header, nav, main, section, article, footer').length;
  if (layoutTables >= 2 && semantic === 0) {
    addIssue(audit, 'table_layout', 10, 'Page layout is built from nested tables');
  }
  if ($('[bgcolor], [align], [valign]').length > 10) {
    addIssue(
      audit,
      'presentational_html',
      5,
      'Styling done with HTML attributes instead of CSS',
    );
  }

  const title = $('title').first().text().trim();
  if (!title || /^(home|index|untitled|welcome|new page|الرئيسية)$/i.test(title)) {
    addIssue(
      audit,
      'weak_title',
      5,
      title ? `Generic page title "${title}"` : 'No page title',
    );
  }
  if (!$('meta[name="description" i]').attr('content')?.trim()) {
    addIssue(audit, 'no_description', 5, 'No meta description for search results');
  }
  if ($('h1').length === 0) addIssue(audit, 'no_h1', 3, 'No main heading (h1)');
  if (!$('link[rel~="icon" i], link[rel="apple-touch-icon" i]').length) {
    addIssue(audit, 'no_favicon', 2, 'No favicon');
  }

  if (facts.ms > 4000)
    addIssue(audit, 'slow', 10, `Homepage took ${(facts.ms / 1000).toFixed(1)}s to load`);
  else if (facts.ms > 2500)
    addIssue(audit, 'slow', 5, `Homepage took ${(facts.ms / 1000).toFixed(1)}s to load`);
  if (facts.bytes > 1_500_000)
    addIssue(audit, 'heavy', 4, `Homepage HTML is ${(facts.bytes / 1e6).toFixed(1)} MB`);

  if (
    /\.(?:wixsite\.com|blogspot\.com|business\.site|weebly\.com|wordpress\.com|godaddysites\.com)$/i.test(
      new URL(facts.finalUrl).hostname,
    )
  ) {
    addIssue(audit, 'free_subdomain', 10, 'Runs on a free website-builder subdomain');
  }

  return audit;
}

function addIssue(audit: Audit, code: string, points: number, detail: string): void {
  const issue: AuditIssue = { code, points, detail };
  audit.issues.push(issue);
  audit.issues.sort((a, b) => b.points - a.points);
  audit.score = Math.min(
    100,
    audit.issues.reduce((sum, i) => sum + i.points, 0),
  );
}

async function pagespeedMobile(url: string, key: string): Promise<number | undefined> {
  const api = new URL('https://www.googleapis.com/pagespeedonline/v5/runPagespeed');
  api.searchParams.set('url', url);
  api.searchParams.set('strategy', 'mobile');
  api.searchParams.set('category', 'performance');
  api.searchParams.set('key', key);
  const res = await fetch(api, { signal: AbortSignal.timeout(90_000) });
  if (!res.ok) return undefined;
  const json = (await res.json()) as {
    lighthouseResult?: { categories?: { performance?: { score?: number } } };
  };
  const score = json.lighthouseResult?.categories?.performance?.score;
  return typeof score === 'number' ? Math.round(score * 100) : undefined;
}

/** Statuses that mean the business has no live site at all (nothing to send a form to). */
export function isDeadSite(audit: Audit): boolean {
  return audit.issues.some((i) =>
    ['unreachable', 'parked', 'suspended', 'http_error'].includes(i.code),
  );
}
