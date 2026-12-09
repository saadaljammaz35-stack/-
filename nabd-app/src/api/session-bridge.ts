import type { SessionBridge } from './http';

/**
 * The HTTP client needs the session (for tokens) and the session needs the client
 * (to sign in). The session registers itself here at start-up to break the cycle.
 */
let bridge: SessionBridge | null = null;

export function registerSessionBridge(next: SessionBridge): void {
  bridge = next;
}

export const sessionBridge: SessionBridge = {
  getAccessToken: () => bridge?.getAccessToken() ?? null,
  refresh: () => bridge?.refresh() ?? Promise.resolve(null),
  onUnauthorized: () => bridge?.onUnauthorized(),
};
