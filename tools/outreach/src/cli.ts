import { createReadStream, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { auditSite, isDeadSite } from './audit.ts';
import { buildSite } from './site/index.ts';
import { loadConfig, missingSender, type Config } from './config.ts';
import { deployToVercel, isPublic } from './deploy.ts';
import { extractSite } from './extract.ts';
import { findBusinesses } from './find.ts';
import { composeMessage, messageLang } from './message.ts';
import { writeReviewPage } from './review.ts';
import { openBrowser, sendViaContactForm } from './send.ts';
import { Store } from './store.ts';
import type { Lang, Lead, LeadStatus } from './types.ts';
import { errorMessage, jitter, mapLimit, normalizeUrl, nowIso, sleep } from './util.ts';

const HELP = `outreach — find businesses with outdated websites, redesign them, and send the preview

Usage: npm run outreach -- <command> [options]

Pipeline
  run <query>                 find → audit → extract → build → deploy → review, in one go
  find <query>                Search Google Maps (Places API) and save businesses as leads
        --limit N (20)  --lang ar|en (ar)  --region SA  --no-reviews
  add <url>                   Add one business by hand   --name  --phone  --category  --address
  audit [ids]                 Score each site; sites that already look good are skipped
        --threshold N (35)  --pagespeed
  extract [ids]               Pull their text, photos, colours, contacts and contact form
  build [ids]                 Generate the redesign     --engine claude|template  --lang ar|en
                                                        --style apple|classic (template look, default apple)
                              --include-no-website (build from Google data for businesses with no site)
  deploy [ids]                Publish previews to Vercel (needs VERCEL_TOKEN)
  set-url <id> <url>          Hosted a preview yourself? Record its public URL
  review                      Before/after screenshots → output/review.html
  approve <ids> | --all       OK a preview for sending
  reject <ids>                Veto a preview
  send [ids]                  Fill each approved lead's contact form. Dry run unless --confirm
        --confirm  --headed  --max N
  sent <ids> --via whatsapp   Sent it yourself (WhatsApp, email, phone)? Record it so they're never contacted twice

Records
  status                      Pipeline counts and every lead
  show <id>                   Full record as JSON
  message <id>                Print the message that would be sent
  pitch <id>                  Personalise the message   --name "how to greet them"  --observation "what you noticed"
  optout <domain|email|id>    Never contact them (again)
  export [file.csv]           Export leads to CSV
  serve [--port 4321]         Serve output/ locally (previews and review.html)
`;

type Flags = Record<string, string | boolean>;

function parseArgs(argv: string[]): { command: string; args: string[]; flags: Flags } {
  const [command = 'help', ...rest] = argv;
  const args: string[] = [];
  const flags: Flags = {};
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i] ?? '';
    if (a.startsWith('--')) {
      const [key, inline] = a.slice(2).split('=', 2) as [string, string | undefined];
      const next = rest[i + 1];
      if (inline !== undefined) flags[key] = inline;
      else if (next !== undefined && !next.startsWith('--') && !BOOLEAN_FLAGS.has(key)) {
        flags[key] = next;
        i++;
      } else flags[key] = true;
    } else args.push(a);
  }
  return { command, args, flags };
}

const BOOLEAN_FLAGS = new Set([
  'confirm',
  'headed',
  'all',
  'pagespeed',
  'no-reviews',
  'include-no-website',
  'json',
]);

const str = (flags: Flags, key: string): string | undefined =>
  typeof flags[key] === 'string' ? (flags[key] as string) : undefined;
const num = (flags: Flags, key: string, fallback: number): number => {
  const n = Number(str(flags, key));
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : fallback;
};
const lang = (flags: Flags, key = 'lang'): Lang | undefined => {
  const v = str(flags, key);
  return v === 'ar' || v === 'en' ? v : undefined;
};

// The CLI's output is its interface, so printing to stdout is the point here.
// eslint-disable-next-line no-console
const log = (msg: string) => console.log(msg);

function pick(store: Store, ids: string[], statuses: LeadStatus[]): Lead[] {
  if (!ids.length) return store.byStatus(...statuses);
  return ids.map((id) => {
    const lead = store.get(id);
    if (!lead) throw new Error(`no lead with id "${id}" (see \`status\`)`);
    return lead;
  });
}

async function cmdFind(
  query: string,
  flags: Flags,
  cfg: Config,
  store: Store,
): Promise<void> {
  if (!query)
    throw new Error('usage: find "<what> in <where>", e.g. find "dentists in Riyadh"');
  const res = await findBusinesses(
    query,
    {
      limit: num(flags, 'limit', 20),
      lang: lang(flags) ?? (cfg.lang === 'en' ? 'en' : 'ar'),
      region: str(flags, 'region'),
      reviews: !flags['no-reviews'],
    },
    cfg,
    store,
  );
  log(`Found ${res.added.length} new business(es) for "${query}"`);
  log(
    `  with a website: ${res.added.length - res.noWebsite}  ·  no website: ${res.noWebsite}  ·  already known: ${res.duplicates}  ·  closed: ${res.closed}`,
  );
}

function cmdAdd(args: string[], flags: Flags, store: Store): void {
  const raw = args[0];
  if (!raw) throw new Error('usage: add <url> [--name "Business"] [--phone ...]');
  const website = normalizeUrl(raw);
  if (store.findDuplicate({ website })) throw new Error(`${website} is already a lead`);
  const lead = store.add({
    name: str(flags, 'name') ?? new URL(website).hostname.replace(/^www\./, ''),
    website,
    source: 'manual',
    phone: str(flags, 'phone'),
    category: str(flags, 'category'),
    address: str(flags, 'address'),
    status: 'found',
  });
  store.save();
  log(`Added ${lead.id} → ${website}`);
}

async function cmdAudit(
  ids: string[],
  flags: Flags,
  cfg: Config,
  store: Store,
): Promise<void> {
  const threshold = num(flags, 'threshold', cfg.auditThreshold);
  const leads = pick(store, ids, ['found']);
  if (!leads.length) return log('Nothing to audit (no leads in status "found").');
  await mapLimit(leads, 4, async (lead) => {
    if (!lead.website) return;
    try {
      const audit = await auditSite(lead.website, cfg, {
        pagespeed: Boolean(flags.pagespeed),
      });
      if (isDeadSite(audit)) {
        // Nothing to crawl, but a business whose site is down is the best lead of all:
        // the redesign is built from its Google listing and delivered by hand.
        store.update(
          lead,
          { audit, status: 'extracted' },
          `site is down (${audit.issues[0]?.code}); will build from Google data`,
        );
        log(
          `  ${lead.id}: site down (${audit.issues[0]?.detail}) → build from Google data`,
        );
      } else if (audit.score < threshold) {
        store.update(
          lead,
          { audit, status: 'skipped' },
          `score ${audit.score} < ${threshold}`,
        );
        log(`  ${lead.id}: ${audit.score}/100 — looks fine, skipped`);
      } else {
        store.update(lead, { audit, status: 'audited' }, `score ${audit.score}`);
        log(
          `  ${lead.id}: ${audit.score}/100 — ${audit.issues
            .slice(0, 3)
            .map((i) => i.code)
            .join(', ')}`,
        );
      }
    } catch (err) {
      store.fail(lead, 'audit', errorMessage(err));
      log(`  ${lead.id}: audit failed — ${errorMessage(err)}`);
    }
  });
}

async function cmdExtract(ids: string[], cfg: Config, store: Store): Promise<void> {
  const leads = pick(store, ids, ['audited']);
  if (!leads.length) return log('Nothing to extract (no leads in status "audited").');
  await mapLimit(leads, 3, async (lead) => {
    try {
      const url = lead.audit?.finalUrl ?? lead.website;
      if (!url) throw new Error('lead has no website to extract');
      const site = await extractSite(url, cfg);
      store.update(lead, { site, status: 'extracted' }, 'extracted');
      log(
        `  ${lead.id}: ${site.images.length} photos, ${site.services.length} services, form: ${site.form ? (site.form.hasCaptcha ? `yes (${site.form.captchaKind})` : 'yes') : 'not found'}`,
      );
    } catch (err) {
      store.fail(lead, 'extract', errorMessage(err));
      log(`  ${lead.id}: extract failed — ${errorMessage(err)}`);
    }
  });
}

async function cmdBuild(
  ids: string[],
  flags: Flags,
  cfg: Config,
  store: Store,
): Promise<void> {
  const statuses: LeadStatus[] = flags['include-no-website']
    ? ['extracted', 'no_website']
    : ['extracted'];
  const leads = pick(store, ids, statuses);
  if (!leads.length) return log('Nothing to build (no leads in status "extracted").');
  const style = str(flags, 'style') === 'classic' ? 'classic' : 'apple';
  const engineFlag = str(flags, 'engine');
  const engine =
    engineFlag === 'claude' || engineFlag === 'template' ? engineFlag : undefined;
  if (engine === 'claude' && !cfg.claude.available) {
    log(
      '  Note: no ANTHROPIC_API_KEY found; the SDK will try other credentials (e.g. `ant auth login`).',
    );
  }
  log(
    `Building ${leads.length} site(s) with ${engine ?? (cfg.claude.available ? `Claude (${cfg.claude.model})` : 'the built-in template')}`,
  );
  await mapLimit(
    leads,
    engine === 'template' || !cfg.claude.available ? 4 : 2,
    async (lead) => {
      try {
        const build = await buildSite(lead, cfg, { engine, lang: lang(flags), style, log });
        store.update(lead, { build, status: 'built' }, `built (${build.engine})`);
        log(
          `  ${lead.id}: ${path.relative(process.cwd(), path.join(build.dir, 'index.html'))} (${build.engine})`,
        );
      } catch (err) {
        store.fail(lead, 'build', errorMessage(err));
        log(`  ${lead.id}: build failed — ${errorMessage(err)}`);
      }
    },
  );
}

async function cmdDeploy(ids: string[], cfg: Config, store: Store): Promise<void> {
  const leads = pick(store, ids, ['built']);
  if (!leads.length) return log('Nothing to deploy (no leads in status "built").');
  if (!cfg.vercel.token) {
    log('VERCEL_TOKEN is not set, so previews stay local in output/sites/<id>/.');
    log(
      'Either add a token to .env, or host the folder anywhere and run: set-url <id> <public url>',
    );
    return;
  }
  for (const lead of leads) {
    try {
      if (!lead.build) throw new Error('lead has no build (run `build` first)');
      const deploy = await deployToVercel(lead, lead.build.dir, cfg);
      store.update(lead, { deploy, status: 'deployed' }, `deployed ${deploy.url}`);
      const open = await isPublic(deploy.url);
      log(
        `  ${lead.id}: ${deploy.url}${open ? '' : '  ⚠ not public — turn off Vercel deployment protection for this project'}`,
      );
    } catch (err) {
      store.fail(lead, 'deploy', errorMessage(err));
      log(`  ${lead.id}: deploy failed — ${errorMessage(err)}`);
    }
  }
}

function cmdSetUrl(args: string[], store: Store): void {
  const [id, url] = args;
  const lead = id ? store.get(id) : undefined;
  if (!lead || !url || !/^https:\/\//.test(url))
    throw new Error('usage: set-url <id> <https://public-url>');
  store.update(
    lead,
    { deploy: { provider: 'local', url, deployedAt: nowIso() }, status: 'deployed' },
    `preview url set ${url}`,
  );
  log(`${lead.id} → ${url}`);
}

async function cmdReview(ids: string[], cfg: Config, store: Store): Promise<void> {
  const leads = pick(store, ids, ['built', 'deployed', 'approved', 'needs_manual', 'sent']);
  const browser = await openBrowser(cfg);
  try {
    const file = await writeReviewPage(browser, leads, cfg);
    log(`Review page: ${file}`);
    log(
      'Open it (or run `serve` and visit /review.html), then approve or reject each lead.',
    );
  } finally {
    await browser.close();
  }
}

function cmdApprove(
  ids: string[],
  flags: Flags,
  store: Store,
  status: 'approved' | 'rejected',
): void {
  const leads = flags.all ? store.byStatus('deployed') : pick(store, ids, []);
  if (!leads.length)
    throw new Error(
      status === 'approved' ? 'usage: approve <ids...> | --all' : 'usage: reject <ids...>',
    );
  for (const lead of leads) {
    if (status === 'approved' && !lead.deploy?.url) {
      log(`  ${lead.id}: has no public preview URL yet — deploy it first`);
      continue;
    }
    store.setStatus(lead, status);
    log(`  ${lead.id}: ${status}`);
  }
}

async function cmdSend(
  ids: string[],
  flags: Flags,
  cfg: Config,
  store: Store,
): Promise<void> {
  const missing = missingSender(cfg);
  if (missing.length)
    throw new Error(
      `set ${missing.join(', ')} in .env first — the message has to say who it's from`,
    );
  const confirm = Boolean(flags.confirm);
  const max = num(flags, 'max', Infinity);
  const leads = pick(store, ids, ['approved']).filter((l) => {
    if (l.status !== 'approved') {
      log(`  ${l.id}: status is "${l.status}", not "approved" — skipped`);
      return false;
    }
    if (store.isOptedOut(l)) {
      store.setStatus(l, 'opted_out');
      log(`  ${l.id}: on the do-not-contact list — skipped`);
      return false;
    }
    return true;
  });
  if (!leads.length) return log('Nothing to send (approve previews first).');

  const budget = confirm ? Math.max(0, cfg.dailyLimit - store.sentToday()) : leads.length;
  const batch = leads.slice(0, Math.min(budget, max));
  if (confirm && batch.length < leads.length) {
    log(
      `Daily limit: sending ${batch.length} of ${leads.length} now (DAILY_SEND_LIMIT=${cfg.dailyLimit}); the rest stay approved for tomorrow.`,
    );
  }
  if (!confirm)
    log(
      'DRY RUN — forms are filled and screenshotted but not submitted. Add --confirm to send.',
    );

  const browser = await openBrowser(cfg, Boolean(flags.headed));
  const shotsDir = path.join(cfg.outDir, 'screenshots');
  try {
    for (const [i, lead] of batch.entries()) {
      const msgLang = messageLang(lead, cfg);
      const message = composeMessage(lead, cfg, msgLang);
      const res = await sendViaContactForm(browser, lead, message, cfg, {
        confirm,
        lang: msgLang,
        screenshotsDir: shotsDir,
      });
      const outreach = {
        channel: 'contact_form' as const,
        lang: msgLang,
        message,
        pageUrl: res.pageUrl,
        attemptedAt: nowIso(),
        result: `${res.outcome}: ${res.reason}`,
        screenshots: res.screenshots,
      };
      if (res.outcome === 'sent' || res.outcome === 'unconfirmed') {
        store.update(
          lead,
          { outreach: { ...outreach, sentAt: nowIso() }, status: 'sent' },
          `sent via form (${res.outcome})`,
        );
      } else if (res.outcome === 'needs_manual') {
        const file = writeManual(lead, message, res.reason, cfg);
        store.update(
          lead,
          { outreach: { ...outreach, channel: 'manual' }, status: 'needs_manual' },
          res.reason,
        );
        log(
          `  ${lead.id}: needs a human — ${res.reason}. Message ready in ${path.relative(process.cwd(), file)}`,
        );
        continue;
      } else if (res.outcome === 'failed') {
        store.update(
          lead,
          { outreach, status: 'failed', error: `send: ${res.reason}` },
          'send failed',
        );
      } else {
        store.update(lead, { outreach }, 'dry run');
      }
      log(
        `  ${lead.id}: ${res.outcome} — ${res.reason}${res.screenshots.length ? ` (${res.screenshots.map((s) => path.relative(process.cwd(), s)).join(', ')})` : ''}`,
      );

      if (confirm && res.outcome !== 'failed' && i < batch.length - 1) {
        const wait = jitter(cfg.delaySeconds[0], cfg.delaySeconds[1]);
        log(`  …waiting ${Math.round(wait / 1000)}s before the next one`);
        await sleep(wait);
      }
    }
  } finally {
    await browser.close();
  }
}

function writeManual(lead: Lead, message: string, reason: string, cfg: Config): string {
  const dir = path.join(cfg.outDir, 'manual');
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${lead.id}.txt`);
  const contacts = [
    lead.site?.form?.pageUrl && `Contact form: ${lead.site.form.pageUrl}`,
    lead.site?.contactPage && `Contact page: ${lead.site.contactPage}`,
    ...(lead.site?.emails ?? []).map((e) => `Email: ${e}`),
    lead.phone && `Phone: ${lead.phone}`,
    lead.site?.whatsapp && `WhatsApp: ${lead.site.whatsapp}`,
    lead.mapsUrl && `Google Maps: ${lead.mapsUrl}`,
  ].filter(Boolean);
  writeFileSync(
    file,
    `${lead.name}\nWhy manual: ${reason}\n\n${contacts.join('\n')}\n\n---\n\n${message}\n`,
  );
  return file;
}

function cmdStatus(flags: Flags, store: Store): void {
  const leads = store.all();
  if (flags.json)
    return log(
      JSON.stringify(
        leads.map(({ id, name, status, website }) => ({ id, name, status, website })),
        null,
        2,
      ),
    );
  const counts = new Map<string, number>();
  for (const l of leads) counts.set(l.status, (counts.get(l.status) ?? 0) + 1);
  log(
    `${leads.length} lead(s): ${[...counts].map(([s, n]) => `${s} ${n}`).join(' · ') || 'none yet'}`,
  );
  log(`Sent today: ${store.sentToday()}`);
  for (const l of leads) {
    const score = l.audit ? String(l.audit.score).padStart(3) : '  –';
    log(
      `  ${l.status.padEnd(12)} ${score}  ${l.id.padEnd(32)} ${l.deploy?.url ?? l.website ?? ''}${l.error ? `  ⚠ ${l.error}` : ''}`,
    );
  }
}

function cmdExport(args: string[], cfg: Config, store: Store): void {
  const file = args[0] ?? path.join(cfg.outDir, 'leads.csv');
  const cols = [
    'id',
    'name',
    'status',
    'score',
    'website',
    'preview',
    'phone',
    'email',
    'address',
    'category',
    'rating',
    'reviews',
    'sent_at',
    'result',
  ];
  const q = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = store
    .all()
    .map((l) =>
      [
        l.id,
        l.name,
        l.status,
        l.audit?.score,
        l.website,
        l.deploy?.url,
        l.phone,
        l.site?.emails[0],
        l.address,
        l.category,
        l.rating,
        l.reviewCount,
        l.outreach?.sentAt,
        l.outreach?.result,
      ]
        .map(q)
        .join(','),
    );
  mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  writeFileSync(file, '﻿' + [cols.join(','), ...rows].join('\n') + '\n');
  log(`Wrote ${rows.length} row(s) to ${file}`);
}

function cmdServe(flags: Flags, cfg: Config): Promise<never> {
  const port = num(flags, 'port', 4321);
  const root = cfg.outDir;
  const types: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.svg': 'image/svg+xml',
    '.avif': 'image/avif',
    '.json': 'application/json',
    '.txt': 'text/plain; charset=utf-8',
  };
  createServer((req, res) => {
    const urlPath = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
    let file = path.join(root, path.normalize(urlPath).replace(/^(\.\.[/\\])+/, ''));
    if (!file.startsWith(root)) return void res.writeHead(403).end();
    if (existsSync(file) && statSync(file).isDirectory())
      file = path.join(file, 'index.html');
    if (!existsSync(file)) return void res.writeHead(404).end('not found');
    res.writeHead(200, {
      'content-type': types[path.extname(file)] ?? 'application/octet-stream',
    });
    createReadStream(file).pipe(res);
  }).listen(port, () => {
    log(`Serving ${root} at http://localhost:${port}/`);
    log(
      `  review page: http://localhost:${port}/review.html   previews: http://localhost:${port}/sites/<id>/`,
    );
  });
  return new Promise<never>(() => undefined);
}

async function main(): Promise<void> {
  const { command, args, flags } = parseArgs(process.argv.slice(2));
  if (command === 'help' || flags.help) return log(HELP);
  const cfg = loadConfig();
  const store = new Store(cfg.dataDir);

  switch (command) {
    case 'find':
      return cmdFind(args.join(' '), flags, cfg, store);
    case 'add':
      return cmdAdd(args, flags, store);
    case 'audit':
      return cmdAudit(args, flags, cfg, store);
    case 'extract':
      return cmdExtract(args, cfg, store);
    case 'build':
      return cmdBuild(args, flags, cfg, store);
    case 'deploy':
      return cmdDeploy(args, cfg, store);
    case 'set-url':
      return cmdSetUrl(args, store);
    case 'review':
      return cmdReview(args, cfg, store);
    case 'approve':
      return cmdApprove(args, flags, store, 'approved');
    case 'reject':
      return cmdApprove(args, flags, store, 'rejected');
    case 'send':
      return cmdSend(args, flags, cfg, store);
    case 'run': {
      const query = args.join(' ');
      await cmdFind(query, flags, cfg, store);
      log('\n— audit');
      await cmdAudit([], flags, cfg, store);
      log('\n— extract');
      await cmdExtract([], cfg, store);
      log('\n— build');
      await cmdBuild([], flags, cfg, store);
      log('\n— deploy');
      await cmdDeploy([], cfg, store);
      log('\n— review');
      await cmdReview([], cfg, store);
      log(
        '\nNext: look through output/review.html, `approve` the good ones, then `send` (dry run) and `send --confirm`.',
      );
      return;
    }
    case 'status':
      return cmdStatus(flags, store);
    case 'show': {
      const lead = args[0] ? store.get(args[0]) : undefined;
      if (!lead) throw new Error('usage: show <id>');
      return log(JSON.stringify(lead, null, 2));
    }
    case 'message': {
      const lead = args[0] ? store.get(args[0]) : undefined;
      if (!lead) throw new Error('usage: message <id> [--lang ar|en]');
      return log(composeMessage(lead, cfg, lang(flags) ?? messageLang(lead, cfg)));
    }
    case 'pitch': {
      const lead = args[0] ? store.get(args[0]) : undefined;
      if (!lead)
        throw new Error(
          'usage: pitch <id> --name "…" --observation "…" (empty value clears)',
        );
      const pitch = { ...lead.pitch };
      for (const key of ['name', 'observation'] as const) {
        const v = str(flags, key);
        if (v !== undefined) pitch[key] = v.trim() || undefined;
      }
      store.update(lead, { pitch }, 'pitch edited');
      return log(composeMessage(lead, cfg, lang(flags) ?? messageLang(lead, cfg)));
    }
    case 'sent': {
      const via = str(flags, 'via')?.trim() || 'by hand';
      if (!args.length) throw new Error('usage: sent <ids> --via whatsapp|email|phone');
      for (const id of args) {
        const lead = store.get(id);
        if (!lead) throw new Error(`no lead with id ${id}`);
        const msgLang = messageLang(lead, cfg);
        const at = nowIso();
        store.update(
          lead,
          {
            outreach: {
              channel: 'manual',
              lang: msgLang,
              message: composeMessage(lead, cfg, msgLang),
              attemptedAt: at,
              sentAt: at,
              result: `sent by hand via ${via}`,
              screenshots: [],
            },
            status: 'sent',
          },
          `sent by hand (${via})`,
        );
        log(`  ${lead.id}: recorded as sent via ${via}`);
      }
      return;
    }
    case 'optout':
      if (!args.length) throw new Error('usage: optout <domain|email|place id|lead id>');
      for (const a of args) {
        store.addOptout(a);
        const lead = store.get(a);
        if (lead) store.setStatus(lead, 'opted_out');
        log(`  ${a}: will never be contacted`);
      }
      return;
    case 'export':
      return cmdExport(args, cfg, store);
    case 'serve':
      return cmdServe(flags, cfg);
    default:
      log(HELP);
      throw new Error(`unknown command "${command}"`);
  }
}

main().catch((err: unknown) => {
  console.error(`\nError: ${errorMessage(err)}`);
  process.exitCode = 1;
});
