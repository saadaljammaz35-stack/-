import path from 'node:path';
import type { NextConfig } from 'next';

const isDev = process.env.NODE_ENV === 'development';
/** iOS app build: static export, engines run on the device (see lib/device, docs/IOS.md). */
const deviceBuild = process.env.ZILL_TARGET === 'device';

/** Hosts the browser itself talks to. Weather (Open-Meteo) is fetched server-side only. */
function basemapOrigins(): string[] {
  const urls = [
    process.env.NEXT_PUBLIC_BASEMAP_STYLE_LIGHT || 'https://tiles.openfreemap.org/styles/positron',
    process.env.NEXT_PUBLIC_BASEMAP_STYLE_DARK || 'https://tiles.openfreemap.org/styles/dark',
  ];
  const origins = new Set<string>();
  for (const u of urls) {
    try {
      origins.add(new URL(u).origin);
    } catch {
      /* ignore malformed — the map falls back to the offline style */
    }
  }
  return [...origins];
}

const tiles = basemapOrigins().join(' ');

const csp = [
  "default-src 'self'",
  // 'unsafe-inline' is needed for the pre-paint theme script and Next's inline bootstrap
  // (no nonce middleware). 'unsafe-eval' only in dev for React Refresh.
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' blob: data: ${tiles}`,
  "font-src 'self' data:",
  `connect-src 'self' ${tiles}${isDev ? ' ws: wss:' : ''}`,
  "worker-src 'self' blob:",
  "child-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "manifest-src 'self'",
].join('; ');

const securityHeaders = [
  { key: 'Content-Security-Policy', value: csp },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  // Geolocation is allowed for this origin only (the app asks only after a user action).
  { key: 'Permissions-Policy', value: 'geolocation=(self), camera=(), microphone=(), payment=(), usb=(), interest-cohort=()' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
];

const common: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // The repository root is an unrelated monorepo: pin the project root here.
  turbopack: { root: path.resolve(__dirname) },
  outputFileTracingRoot: path.resolve(__dirname),
};

/** Web / server build: pages + Route Handlers, security headers. */
const serverConfig: NextConfig = {
  ...common,
  // Keep the on-device API (iOS build only) out of the web bundle.
  turbopack: { ...common.turbopack, resolveAlias: { '@/lib/device/transport': './lib/device/transport.web.ts' } },
  // Datasets are read from disk at runtime by the API route handlers.
  outputFileTracingIncludes: {
    '/api/**/*': ['./data/demo/**/*.json', './data/real/**/*.json', './data/metadata/**/*.json'],
  },
  async headers() {
    return [{ source: '/(.*)', headers: securityHeaders }];
  },
};

/**
 * iOS app build: a static export (`out/`) wrapped by Capacitor. There is no server: `.ts`
 * files under `app/` (the Route Handlers and the web manifest) are left out, and `/api/…`
 * requests are answered by the on-device API (`lib/device`). A CSP is set with a <meta> tag
 * in the root layout instead of headers.
 */
const deviceConfig: NextConfig = {
  ...common,
  output: 'export',
  pageExtensions: ['tsx'],
  images: { unoptimized: true },
  env: { NEXT_PUBLIC_ZILL_TARGET: 'device', NEXT_PUBLIC_ZILL_DEVICE_CSP: deviceCsp() },
};

/** CSP for the iOS build (meta tag): same policy, plus Open-Meteo fetched from the phone. */
function deviceCsp(): string {
  const self = "'self' capacitor://localhost";
  return [
    `default-src ${self}`,
    `script-src ${self} 'unsafe-inline'`,
    `style-src ${self} 'unsafe-inline'`,
    `img-src ${self} blob: data: ${tiles}`,
    `font-src ${self} data:`,
    `connect-src ${self} ${tiles} https://api.open-meteo.com`,
    `worker-src ${self} blob:`,
    `child-src ${self} blob:`,
    "object-src 'none'",
    `base-uri ${self}`,
    `form-action ${self}`,
  ].join('; ');
}

const nextConfig: NextConfig = deviceBuild ? deviceConfig : serverConfig;

export default nextConfig;
