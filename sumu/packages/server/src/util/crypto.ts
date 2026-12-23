import { scryptAsync } from '@noble/hashes/scrypt.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { utf8ToBytes } from '@noble/hashes/utils.js';
import type { PasswordHasher, RandomSource } from '../deps.ts';

export function sha256Bytes(text: string): Uint8Array {
  return sha256(utf8ToBytes(text));
}

export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

export function fromBase64Url(text: string): Uint8Array {
  const binary = atob(text.replaceAll('-', '+').replaceAll('_', '/'));
  return Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
}

export function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

export interface ScryptParams {
  readonly N: number;
  readonly r: number;
  readonly p: number;
}

export type ScryptDerive = (
  password: Uint8Array,
  salt: Uint8Array,
  params: ScryptParams,
) => Promise<Uint8Array>;

/** توصية OWASP لـ scrypt بذاكرة 32MiB. */
export const SCRYPT_DEFAULT: ScryptParams = { N: 2 ** 15, r: 8, p: 3 };

/** scrypt بصيغة ذاتية الوصف، لترفع المعاملات لاحقاً دون كسر القديم. */
export function scryptHasher(
  random: RandomSource,
  params: ScryptParams = SCRYPT_DEFAULT,
  derive: ScryptDerive = (password, salt, { N, r, p }) =>
    scryptAsync(password, salt, { N, r, p, dkLen: 32 }),
): PasswordHasher {
  const prepare = (password: string) => utf8ToBytes(password.normalize('NFKC'));
  return {
    async hash(password) {
      const salt = random.bytes(16);
      const key = await derive(prepare(password), salt, params);
      return ['scrypt', params.N, params.r, params.p, toBase64Url(salt), toBase64Url(key)].join(
        '$',
      );
    },
    async verify(password, stored) {
      const [scheme, N, r, p, salt, key] = stored.split('$');
      if (scheme !== 'scrypt' || salt === undefined || key === undefined) return false;
      const actual = await derive(prepare(password), fromBase64Url(salt), {
        N: Number(N),
        r: Number(r),
        p: Number(p),
      });
      return sameBytes(actual, fromBase64Url(key));
    },
  };
}
