import { halalasToDecimalString, type Halalas } from './money.js';

/**
 * رمز QR للفاتورة الضريبية المبسطة بصيغة TLV (المرحلة الأولى من الفوترة الإلكترونية):
 * 1 اسم البائع، 2 الرقم الضريبي، 3 التاريخ والوقت، 4 إجمالي الفاتورة شامل الضريبة، 5 إجمالي الضريبة.
 *
 * ملاحظة: الربط مع منصة فاتورة (المرحلة الثانية) يتطلب شهادات CSID وتوقيعًا رقميًا
 * ولا يُعتبر مُنفّذًا حتى يُربط ويُختبر مع بيئة الهيئة الرسمية.
 */
export interface ZatcaQrInput {
  sellerName: string;
  vatNumber: string;
  timestamp: Date;
  total: Halalas;
  vat: Halalas;
}

function utf8(s: string): Uint8Array {
  return new TextEncoder().encode(s);
}

function tlv(tag: number, value: string): Uint8Array {
  const bytes = utf8(value);
  if (bytes.length > 255) throw new Error(`TLV value too long for tag ${tag}`);
  const out = new Uint8Array(bytes.length + 2);
  out[0] = tag;
  out[1] = bytes.length;
  out.set(bytes, 2);
  return out;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function base64Encode(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!;
    const b = bytes[i + 1];
    const c = bytes[i + 2];
    const n = (a << 16) | ((b ?? 0) << 8) | (c ?? 0);
    out += B64[(n >> 18) & 63]! + B64[(n >> 12) & 63]!;
    out += b === undefined ? '=' : B64[(n >> 6) & 63]!;
    out += c === undefined ? '=' : B64[n & 63]!;
  }
  return out;
}

export function base64Decode(s: string): Uint8Array {
  const clean = s.replace(/=+$/, '');
  const out: number[] = [];
  let buf = 0;
  let bits = 0;
  for (const ch of clean) {
    const v = B64.indexOf(ch);
    if (v < 0) throw new Error('invalid base64');
    buf = (buf << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((buf >> bits) & 0xff);
    }
  }
  return new Uint8Array(out);
}

/** صيغة الوقت المعتمدة: ISO 8601 بدون أجزاء الثانية وبتوقيت UTC. */
export function zatcaTimestamp(d: Date): string {
  return d.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export function zatcaQrBase64(input: ZatcaQrInput): string {
  const parts = [
    tlv(1, input.sellerName),
    tlv(2, input.vatNumber),
    tlv(3, zatcaTimestamp(input.timestamp)),
    tlv(4, halalasToDecimalString(input.total)),
    tlv(5, halalasToDecimalString(input.vat)),
  ];
  const len = parts.reduce((s, p) => s + p.length, 0);
  const all = new Uint8Array(len);
  let off = 0;
  for (const p of parts) {
    all.set(p, off);
    off += p.length;
  }
  return base64Encode(all);
}

export function decodeZatcaQr(b64: string): Record<number, string> {
  const bytes = base64Decode(b64);
  const out: Record<number, string> = {};
  let i = 0;
  const dec = new TextDecoder();
  while (i < bytes.length) {
    const tag = bytes[i]!;
    const len = bytes[i + 1]!;
    out[tag] = dec.decode(bytes.slice(i + 2, i + 2 + len));
    i += 2 + len;
  }
  return out;
}

/** التحقق من صيغة الرقم الضريبي السعودي: ١٥ رقمًا يبدأ وينتهي بالرقم ٣. */
export function isValidSaudiVatNumber(v: string): boolean {
  return /^3\d{13}3$/.test(v);
}
