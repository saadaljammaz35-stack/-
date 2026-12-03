import type { Config } from './config.ts';

export interface FetchedPage {
  url: string;
  finalUrl: string;
  status: number;
  ok: boolean;
  html: string;
  ms: number;
  bytes: number;
  contentType: string;
}

const MAX_HTML_BYTES = 4 * 1024 * 1024;

export async function fetchPage(
  url: string,
  cfg: Config,
  timeoutMs = 20_000,
): Promise<FetchedPage> {
  const started = performance.now();
  const res = await fetch(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(timeoutMs),
    headers: {
      'user-agent': cfg.userAgent,
      accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
      'accept-language': 'ar,en;q=0.8',
    },
  });
  const buf = Buffer.from(await res.arrayBuffer());
  const ms = Math.round(performance.now() - started);
  const contentType = res.headers.get('content-type') ?? '';
  return {
    url,
    finalUrl: res.url || url,
    status: res.status,
    ok: res.ok,
    html: decode(buf.subarray(0, MAX_HTML_BYTES), contentType),
    ms,
    bytes: buf.length,
    contentType,
  };
}

/** Old sites still ship windows-1256 / iso-8859-1; honour the declared charset. */
function decode(buf: Buffer, contentType: string): string {
  const fromHeader = /charset=([\w-]+)/i.exec(contentType)?.[1];
  const head = buf.subarray(0, 2048).toString('latin1');
  const fromMeta = /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1];
  const charset = (fromHeader || fromMeta || 'utf-8').toLowerCase();
  try {
    return new TextDecoder(charset).decode(buf);
  } catch {
    return new TextDecoder('utf-8').decode(buf);
  }
}

export async function fetchBinary(
  url: string,
  cfg: Config,
  maxBytes: number,
): Promise<{ data: Buffer; contentType: string } | undefined> {
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(15_000),
      headers: { 'user-agent': cfg.userAgent },
    });
    if (!res.ok) return undefined;
    const contentType = (res.headers.get('content-type') ?? '').split(';')[0]?.trim() ?? '';
    const declared = Number(res.headers.get('content-length') ?? 0);
    if (declared > maxBytes) return undefined;
    const data = Buffer.from(await res.arrayBuffer());
    if (data.length > maxBytes) return undefined;
    return { data, contentType };
  } catch {
    return undefined;
  }
}

/**
 * A minimal robots.txt reader: the `User-agent: *` group's Disallow/Allow
 * prefixes, longest match wins. Enough to keep the crawler out of places a
 * site owner asked bots to stay away from.
 */
export class Robots {
  private cache = new Map<string, { allow: string[]; disallow: string[] }>();
  private readonly cfg: Config;

  constructor(cfg: Config) {
    this.cfg = cfg;
  }

  async allowed(url: string): Promise<boolean> {
    const u = new URL(url);
    let rules = this.cache.get(u.origin);
    if (!rules) {
      rules = { allow: [], disallow: [] };
      try {
        const page = await fetchPage(`${u.origin}/robots.txt`, this.cfg, 8_000);
        if (page.ok && !/<html/i.test(page.html)) rules = parseRobots(page.html);
      } catch {
        // Unreachable robots.txt = no restrictions.
      }
      this.cache.set(u.origin, rules);
    }
    const p = u.pathname + u.search;
    const longest = (list: string[]) =>
      Math.max(-1, ...list.filter((r) => r && p.startsWith(r)).map((r) => r.length));
    return longest(rules.allow) >= longest(rules.disallow);
  }
}

export function parseRobots(text: string): { allow: string[]; disallow: string[] } {
  const allow: string[] = [];
  const disallow: string[] = [];
  let applies = false;
  let lastWasAgent = false;
  for (const raw of text.split('\n')) {
    const line = raw.replace(/#.*/, '').trim();
    const m = /^([\w-]+)\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    const key = (m[1] ?? '').toLowerCase();
    const value = (m[2] ?? '').trim();
    if (key === 'user-agent') {
      if (!lastWasAgent) applies = false;
      applies = applies || value === '*';
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!applies) continue;
    if (key === 'disallow' && value) disallow.push(value.replace(/\*.*$/, ''));
    if (key === 'allow' && value) allow.push(value.replace(/\*.*$/, ''));
  }
  return { allow, disallow };
}
