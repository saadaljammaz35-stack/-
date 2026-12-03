import { createHash } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Config } from '../config.ts';
import { fetchBinary } from '../http.ts';
import type { BuildInfo, Lang, Lead } from '../types.ts';
import { errorMessage, escapeHtml, nowIso } from '../util.ts';
import { makeBrief, type LocalAssets } from './brief.ts';
import { generateWithClaude } from './claude.ts';
import { renderApple } from './apple.ts';
import { renderTemplate } from './template.ts';

const EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
  'image/svg+xml': 'svg',
};

export type SiteStyle = 'apple' | 'classic';

export interface BuildOptions {
  engine?: 'claude' | 'template';
  /** Look of the built-in template. Default: apple. */
  style?: SiteStyle;
  lang?: Lang;
  log?: (msg: string) => void;
}

export function siteDir(cfg: Config, lead: Lead): string {
  return path.join(cfg.outDir, 'sites', lead.id);
}

/**
 * Builds `output/sites/<id>/`: the page, the business's own photos (copied so
 * the preview never hotlinks or breaks on mixed content), and files that keep
 * the preview out of search engines.
 */
export async function buildSite(
  lead: Lead,
  cfg: Config,
  opts: BuildOptions = {},
): Promise<BuildInfo> {
  const dir = siteDir(cfg, lead);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(path.join(dir, 'assets'), { recursive: true });

  const assets = await downloadAssets(lead, cfg, dir);
  const brief = makeBrief(lead, assets, opts.lang);

  const render = opts.style === 'classic' ? renderTemplate : renderApple;
  let engine: BuildInfo['engine'] =
    opts.engine ?? (cfg.claude.available ? 'claude' : 'template');
  let html: string;
  if (engine === 'claude') {
    try {
      html = await generateWithClaude(brief, cfg);
    } catch (err) {
      opts.log?.(
        `  Claude build failed (${errorMessage(err)}); using the template instead`,
      );
      engine = 'template';
      html = render(brief);
    }
  } else {
    html = render(brief);
  }

  writeFileSync(path.join(dir, 'index.html'), finalizeHtml(html, lead, cfg, brief.lang));
  writeFileSync(path.join(dir, 'robots.txt'), 'User-agent: *\nDisallow: /\n');
  writeFileSync(
    path.join(dir, 'vercel.json'),
    JSON.stringify(
      {
        headers: [
          {
            source: '/(.*)',
            headers: [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }],
          },
        ],
      },
      null,
      2,
    ) + '\n',
  );

  return {
    dir,
    engine,
    builtAt: nowIso(),
    assets: [assets.logo, ...assets.images].filter((a): a is string => Boolean(a)),
  };
}

/**
 * Applied to every page whatever generated it: a visible "concept preview"
 * notice (so nobody mistakes it for the official site), noindex, and no live
 * forms that could collect a visitor's details.
 */
export function finalizeHtml(html: string, lead: Lead, cfg: Config, lang: Lang): string {
  const by = cfg.sender.company || cfg.sender.name;
  const notice =
    lang === 'ar'
      ? `تصميم مقترح لـ ${lead.name}${by ? ` من ${by}` : ''} — معاينة فقط، وليس الموقع الرسمي.`
      : `Concept redesign for ${lead.name}${by ? ` by ${by}` : ''} — a preview, not the official website.`;
  const banner = `<div role="note" style="background:#0b1220;color:#e5e7eb;font:500 13px/1.5 system-ui,-apple-system,'Segoe UI',Tahoma,sans-serif;text-align:center;padding:8px 16px">${escapeHtml(notice)}</div>`;

  let out = html
    .replace(/<form\b/gi, '<div data-removed-form')
    .replace(/<\/form>/gi, '</div>')
    .replace(/<meta[^>]+name=["']robots["'][^>]*>/gi, '');
  out = out.replace(
    /<head([^>]*)>/i,
    `<head$1>\n<meta name="robots" content="noindex, nofollow" />`,
  );
  out = out.replace(/<body([^>]*)>/i, `<body$1>\n${banner}`);
  return out;
}

async function downloadAssets(lead: Lead, cfg: Config, dir: string): Promise<LocalAssets> {
  const site = lead.site;
  const out: LocalAssets = { images: [] };
  if (!site) return out;
  const seen = new Set<string>();

  const save = async (
    url: string,
    name: string,
    minBytes: number,
  ): Promise<string | undefined> => {
    const file = await fetchBinary(url, cfg, 4 * 1024 * 1024);
    if (!file) return undefined;
    const ext = EXT[file.contentType.toLowerCase()];
    if (!ext || file.data.length < minBytes) return undefined;
    if (ext === 'svg' && /<script|\son\w+\s*=/i.test(file.data.toString('utf8')))
      return undefined;
    const digest = createHash('sha1').update(file.data).digest('hex');
    if (seen.has(digest)) return undefined;
    seen.add(digest);
    const rel = `assets/${name}.${ext}`;
    writeFileSync(path.join(dir, rel), file.data);
    return rel;
  };

  if (site.logo) out.logo = await save(site.logo, 'logo', 200);
  for (const url of site.images) {
    if (out.images.length >= 8) break;
    const rel = await save(url, `img-${out.images.length + 1}`, 8 * 1024);
    if (rel && !rel.endsWith('.svg')) out.images.push(rel);
  }
  return out;
}
