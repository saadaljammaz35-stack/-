import * as Crypto from 'expo-crypto';

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function newSalt(): string {
  return toHex(Crypto.getRandomBytes(16));
}

/**
 * Salted SHA-256 of the PIN, kept only in the device keychain. A 6-digit PIN has a small
 * keyspace, so this hash is not the real protection: the keychain, the attempt cap and the
 * wipe after too many failures are. Money-moving actions must also be authorised server-side.
 */
export async function hashPin(pin: string, salt: string): Promise<string> {
  return Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, `nabd:pin:v1:${salt}:${pin}`);
}

export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
