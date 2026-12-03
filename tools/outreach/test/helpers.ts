import { existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig, type Config } from '../src/config.ts';

const FIXTURES = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  'fixtures',
  'old-site',
);

export interface FixtureServer {
  url: string;
  submissions: URLSearchParams[];
  /** Serves a directory (a built site) under /preview/. */
  servePreview: (dir: string) => void;
  close: () => Promise<void>;
}

/** Serves the "old business website" fixture, and records contact-form posts. */
export async function startFixtureServer(): Promise<FixtureServer> {
  let previewDir: string | undefined;
  const state: FixtureServer = {
    url: '',
    submissions: [],
    servePreview: (dir) => {
      previewDir = dir;
    },
    close: async () => undefined,
  };
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    if (req.method === 'POST' && url.pathname === '/submit') {
      let body = '';
      req.on('data', (c: Buffer) => (body += c.toString()));
      req.on('end', () => {
        state.submissions.push(new URLSearchParams(body));
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end('<html dir="rtl"><body><h1>شكراً لك، تم استلام رسالتك</h1></body></html>');
      });
      return;
    }
    if (url.pathname.startsWith('/images/')) {
      const png = url.pathname.endsWith('.png');
      const data = Buffer.alloc(png ? 4096 : 24 * 1024, 7);
      res.writeHead(200, { 'content-type': png ? 'image/png' : 'image/jpeg' });
      res.end(data);
      return;
    }
    if (url.pathname.startsWith('/preview/') && previewDir) {
      let file = path.join(previewDir, url.pathname.slice('/preview/'.length));
      if (existsSync(file) && statSync(file).isDirectory())
        file = path.join(file, 'index.html');
      if (existsSync(file)) {
        res.writeHead(200, {
          'content-type': file.endsWith('.html')
            ? 'text/html; charset=utf-8'
            : 'application/octet-stream',
        });
        res.end(readFileSync(file));
        return;
      }
    }
    const rel = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    const file = path.join(FIXTURES, rel);
    if (!file.startsWith(FIXTURES) || !existsSync(file)) {
      res.writeHead(404, { 'content-type': 'text/html' });
      res.end('<h1>404</h1>');
      return;
    }
    res.writeHead(200, {
      'content-type': file.endsWith('.txt') ? 'text/plain' : 'text/html; charset=utf-8',
    });
    res.end(readFileSync(file));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  state.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  state.close = () => new Promise<void>((resolve) => server.close(() => resolve()));
  return state;
}

export function fixture(name: string): string {
  return readFileSync(path.join(FIXTURES, name), 'utf8');
}

/** Real config (templates, defaults) pointed at a throwaway data/output dir. */
export function testConfig(): Config {
  const cfg = loadConfig();
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'outreach-test-'));
  return {
    ...cfg,
    dataDir: path.join(tmp, 'data'),
    outDir: path.join(tmp, 'output'),
    googleKey: undefined,
    claude: { ...cfg.claude, available: false },
    vercel: { prefix: '' },
    lang: 'auto',
    sender: {
      name: 'Yazeed Ahmad',
      company: 'Studio Nabd',
      email: 'hello@studio.example',
      phone: '+966 50 000 0000',
      website: '',
    },
  };
}
