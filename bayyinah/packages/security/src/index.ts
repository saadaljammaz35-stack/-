/** Client-side security helpers shared by the web and admin apps. */

export const CSRF_COOKIE = "bayyinah_csrf";
export const CSRF_HEADER = "X-CSRF-Token";

export function readCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  for (const part of document.cookie.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) return decodeURIComponent(rest.join("="));
  }
  return null;
}

/** Headers for unsafe methods on cookie-authenticated requests (double-submit CSRF). */
export function csrfHeaders(): Record<string, string> {
  const token = readCookie(CSRF_COOKIE);
  return token ? { [CSRF_HEADER]: token } : {};
}

/**
 * Render a URL that the user submitted for analysis so it can never be clicked
 * by accident: scheme and dots are defanged (hxxps://example[.]com).
 */
export function defangUrl(url: string): string {
  return url.replace(/^http/i, "hxxp").replace(/\./g, "[.]");
}

/** Only allow same-origin relative paths for post-login redirects (no open redirect). */
export function safeNextPath(next: string | null | undefined, fallback: string): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return fallback;
  return next;
}

export function newIdempotencyKey(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
