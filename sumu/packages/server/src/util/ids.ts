import type { Clock, RandomSource } from '../deps.ts';
import { toBase64Url, toHex } from './crypto.ts';

/** أبجدية Crockford: بلا I وL وO وU حتى لا تختلط عند القراءة. */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export interface IdSource {
  readonly clock: Clock;
  readonly random: RandomSource;
}

/** آخر لحظة وعدّادها داخل هذه العملية. */
let lastMillis = 0;
let counter = 0;

/**
 * UUIDv7 بعدّاد من 12 بت (RFC 9562، الطريقة الأولى): مرتب زمنياً حتى بين معرّفين في الجزء نفسه من الثانية.
 * صندوق الوارد يعتمد هذا الترتيب، فتنبيهان في معاملة واحدة لا يتبادلان مكانيهما.
 */
export function newId({ clock, random }: IdSource): string {
  const bytes = random.bytes(16);
  const now = clock.now().getTime();
  if (now > lastMillis) {
    lastMillis = now;
    counter = ((bytes[6] ?? 0) & 0x07) * 256 + (bytes[7] ?? 0);
  } else if (counter < 0xfff) {
    counter += 1;
  } else {
    lastMillis += 1;
    counter = 0;
  }
  let millis = lastMillis;
  for (let i = 5; i >= 0; i -= 1) {
    bytes[i] = millis % 256;
    millis = Math.floor(millis / 256);
  }
  bytes[6] = 0x70 | (counter >> 8);
  bytes[7] = counter & 0xff;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = toHex(bytes);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function crockford(random: RandomSource, length: number): string {
  return Array.from(random.bytes(length), (byte) => ALPHABET[byte % 32]).join('');
}

/** مرجع عملية يقرأه اللاعب والدعم، مثل SM-7K3F9-2QDXA. */
export function newReference(random: RandomSource): string {
  const code = crockford(random, 10);
  return `SM-${code.slice(0, 5)}-${code.slice(5)}`;
}

/** 100 بت، بأربع مجموعات سهلة النسخ. */
export function newRecoveryCode(random: RandomSource): string {
  return crockford(random, 20).replace(/(.{5})(?=.)/g, '$1-');
}

/** رمز قصير يُكتب باليد، مثل رمز طلب الدفع. */
export const newShortCode = (random: RandomSource): string => crockford(random, 8);

export function normalizeRecoveryCode(code: string): string {
  return code
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, '')
    .replaceAll('O', '0')
    .replace(/[IL]/g, '1');
}

export function newToken(random: RandomSource): string {
  return toBase64Url(random.bytes(32));
}

/** خانات عشرية بلا انحياز: نرفض البايتات فوق 249. */
export function randomDigits(random: RandomSource, length: number): string {
  let digits = '';
  while (digits.length < length) {
    for (const byte of random.bytes(length)) {
      if (byte < 250 && digits.length < length) digits += String(byte % 10);
    }
  }
  return digits;
}

export function randomInt(random: RandomSource, max: number): number {
  const [a = 0, b = 0, c = 0, d = 0] = random.bytes(4);
  return ((a * 2 ** 24 + b * 2 ** 16 + c * 2 ** 8 + d) >>> 0) % max;
}
