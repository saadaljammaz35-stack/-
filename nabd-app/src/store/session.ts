import { create } from 'zustand';

import { api, type Tokens, type User } from '@/api';
import { queryClient } from '@/api/query-client';
import { registerSessionBridge } from '@/api/session-bridge';
import { MAX_PIN_ATTEMPTS } from '@/lib/pin';
import { constantTimeEqual, hashPin, newSalt } from '@/lib/pin-hash';
import { secureStorage } from '@/lib/secure-storage';

/**
 * loading   → reading the keychain at start-up
 * signedOut    → no session: phone + OTP
 * needsProfile → OTP verified for a new customer: name and consent open the account
 * needsPin     → OTP verified, PIN not created yet
 * locked    → session on device, PIN or biometrics required (cold start)
 * unlocked  → in the app. `relocked` overlays the lock screen after time in background
 */
export type SessionStatus = 'loading' | 'signedOut' | 'needsProfile' | 'needsPin' | 'locked' | 'unlocked';

export type PinCheck = { ok: true } | { ok: false; remaining: number } | { ok: false; lockedOut: true };

const KEYS = {
  refreshToken: 'nabd.refreshToken',
  user: 'nabd.user',
  pin: 'nabd.pin',
  pinFailures: 'nabd.pinFailures',
} as const;

interface StoredPin {
  salt: string;
  hash: string;
}

interface SessionState {
  status: SessionStatus;
  relocked: boolean;
  user: User | null;
  bootstrap(): Promise<void>;
  completeSignIn(tokens: Tokens, user: User): Promise<void>;
  completeProfile(user: User): Promise<void>;
  setUser(user: User): Promise<void>;
  createPin(pin: string): Promise<void>;
  checkPin(pin: string): Promise<PinCheck>;
  unlock(): void;
  relock(): void;
  signOut(): Promise<void>;
}

let accessToken: string | null = null;
let accessExpiresAt = 0;
let refreshInFlight: Promise<string | null> | null = null;

async function readPin(): Promise<StoredPin | null> {
  const raw = await secureStorage.get(KEYS.pin);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as StoredPin;
    return parsed.salt && parsed.hash ? parsed : null;
  } catch {
    return null;
  }
}

async function storeTokens(tokens: Tokens) {
  accessToken = tokens.accessToken;
  accessExpiresAt = tokens.expiresAt;
  await secureStorage.set(KEYS.refreshToken, tokens.refreshToken);
}

async function wipe() {
  accessToken = null;
  accessExpiresAt = 0;
  await Promise.all(Object.values(KEYS).map((key) => secureStorage.remove(key)));
  queryClient.clear();
}

export const useSession = create<SessionState>()((set, get) => ({
  status: 'loading',
  relocked: false,
  user: null,

  async bootstrap() {
    try {
      const [refreshToken, userJson, pin] = await Promise.all([
        secureStorage.get(KEYS.refreshToken),
        secureStorage.get(KEYS.user),
        readPin(),
      ]);
      const user = userJson ? (JSON.parse(userJson) as User) : null;
      if (!refreshToken || !user || !pin || typeof user.fullName !== 'string') {
        // A half-finished sign-in (no profile or PIN yet) is not resumable: start again cleanly.
        if (refreshToken || userJson || pin) await wipe();
        set({ status: 'signedOut', user: null });
        return;
      }
      set({ status: 'locked', user });
    } catch {
      await wipe();
      set({ status: 'signedOut', user: null });
    }
  },

  async completeSignIn(tokens, user) {
    await storeTokens(tokens);
    await secureStorage.set(KEYS.user, JSON.stringify(user));
    await secureStorage.remove(KEYS.pin);
    await secureStorage.remove(KEYS.pinFailures);
    set({ status: user.fullName ? 'needsPin' : 'needsProfile', user });
  },

  async completeProfile(user) {
    await secureStorage.set(KEYS.user, JSON.stringify(user));
    set({ status: 'needsPin', user });
  },

  async setUser(user) {
    await secureStorage.set(KEYS.user, JSON.stringify(user));
    set({ user });
  },

  async createPin(pin) {
    const salt = newSalt();
    const hash = await hashPin(pin, salt);
    await secureStorage.set(KEYS.pin, JSON.stringify({ salt, hash } satisfies StoredPin));
    await secureStorage.remove(KEYS.pinFailures);
    // Changing the PIN from inside the app keeps the user where they are.
    if (get().status === 'needsPin') set({ status: 'unlocked', relocked: false });
  },

  async checkPin(pin) {
    const stored = await readPin();
    if (!stored) {
      await get().signOut();
      return { ok: false, lockedOut: true };
    }
    const hash = await hashPin(pin, stored.salt);
    if (constantTimeEqual(hash, stored.hash)) {
      await secureStorage.remove(KEYS.pinFailures);
      return { ok: true };
    }
    const failures = Number((await secureStorage.get(KEYS.pinFailures)) ?? '0') + 1;
    if (failures >= MAX_PIN_ATTEMPTS) {
      await get().signOut();
      return { ok: false, lockedOut: true };
    }
    await secureStorage.set(KEYS.pinFailures, String(failures));
    return { ok: false, remaining: MAX_PIN_ATTEMPTS - failures };
  },

  unlock() {
    set({ status: 'unlocked', relocked: false });
  },

  relock() {
    if (get().status === 'unlocked') set({ relocked: true });
  },

  async signOut() {
    const hadSession = accessToken !== null;
    if (hadSession) api.auth.logout().catch(() => undefined);
    await wipe();
    set({ status: 'signedOut', relocked: false, user: null });
  },
}));

async function refreshAccessToken(): Promise<string | null> {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    const refreshToken = await secureStorage.get(KEYS.refreshToken);
    if (!refreshToken) return null;
    try {
      const tokens = await api.auth.refresh(refreshToken);
      await storeTokens(tokens); // rotation: the old refresh token is now spent
      return tokens.accessToken;
    } catch {
      return null;
    }
  })();
  try {
    return await refreshInFlight;
  } finally {
    refreshInFlight = null;
  }
}

registerSessionBridge({
  getAccessToken: () => (accessToken && Date.now() < accessExpiresAt - 30_000 ? accessToken : null),
  refresh: refreshAccessToken,
  onUnauthorized: () => {
    void useSession.getState().signOut();
  },
});
