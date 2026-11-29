import path from "node:path";
import type { NextConfig } from "next";

const API_ORIGIN = process.env.BAYYINAH_API_ORIGIN ?? "http://127.0.0.1:8000";
const isProd = process.env.NODE_ENV === "production";

// CSP: no third-party origins at all (fonts are self-hosted, no analytics).
// 'unsafe-inline' for scripts is required by Next's inline bootstrap without a
// per-request nonce; moving to nonces is tracked in docs/architecture/THREAT_MODEL.md.
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isProd ? "" : " 'unsafe-eval'"}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join("; ");

const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  transpilePackages: ["@bayyinah/ui", "@bayyinah/localization", "@bayyinah/contracts", "@bayyinah/security"],
  turbopack: { root: path.join(__dirname, "..", "..") },
  async redirects() {
    return [{ source: "/", destination: "/ar", permanent: false }];
  },
  async rewrites() {
    // Same-origin API: the browser never talks to another origin, so session
    // cookies stay first-party and CORS is not needed.
    return [{ source: "/api/v1/:path*", destination: `${API_ORIGIN}/api/v1/:path*` }];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: csp },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), geolocation=(), payment=(), microphone=(self)" },
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
          ...(isProd ? [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }] : []),
        ],
      },
    ];
  },
};

export default config;
