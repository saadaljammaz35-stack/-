import * as Crypto from 'expo-crypto';

/** A fresh RFC 4122 v4 UUID from the platform's secure random source. */
export function uuid(): string {
  return Crypto.randomUUID();
}
