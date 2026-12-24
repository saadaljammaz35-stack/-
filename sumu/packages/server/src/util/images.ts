/**
 * ينظف صورة رفعها لاعب قبل ما تنحفظ: نوعها يتحدد من محتواها، وكل وصف مخفي (الموقع والجهاز
 * والتعليقات وما بعد نهاية الصورة) ينشال. الصورة نفسها ما تتغير.
 */
export interface CleanImage {
  readonly mime: 'image/jpeg' | 'image/png';
  readonly width: number;
  readonly height: number;
  readonly bytes: Uint8Array;
}

export const MAX_IMAGE_BYTES = 400_000;
const MAX_SIDE = 4_096;

export function cleanImage(input: Uint8Array): CleanImage | null {
  if (input.length < 24 || input.length > MAX_IMAGE_BYTES) return null;
  const image = input[0] === 0xff && input[1] === 0xd8 ? cleanJpeg(input) : cleanPng(input);
  if (image === null) return null;
  const { width, height } = image;
  return width < 1 || height < 1 || width > MAX_SIDE || height > MAX_SIDE ? null : image;
}

function join(parts: readonly Uint8Array[]): Uint8Array {
  const size = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

const startsWith = (bytes: Uint8Array, at: number, text: string) =>
  [...text].every((letter, index) => bytes[at + index] === letter.charCodeAt(0));

function cleanJpeg(input: Uint8Array): CleanImage | null {
  const parts = [input.subarray(0, 2)];
  let [at, width, height] = [2, 0, 0];
  let scanned = false;
  while (at + 1 < input.length) {
    if (input[at] !== 0xff) return null;
    const marker = input[at + 1] ?? 0;
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    if (marker === 0xd9) {
      parts.push(Uint8Array.of(0xff, 0xd9));
      return scanned && width > 0
        ? { mime: 'image/jpeg', width, height, bytes: join(parts) }
        : null;
    }
    const length = ((input[at + 2] ?? 0) << 8) | (input[at + 3] ?? 0);
    let end = at + 2 + length;
    if (length < 2 || end > input.length) return null;
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      height = ((input[at + 5] ?? 0) << 8) | (input[at + 6] ?? 0);
      width = ((input[at + 7] ?? 0) << 8) | (input[at + 8] ?? 0);
    }
    if (marker === 0xda) {
      scanned = true;
      // بيانات الصورة نفسها لين العلامة التالية.
      while (end + 1 < input.length) {
        const next = input[end + 1] ?? 0;
        if (input[end] === 0xff && next !== 0 && !(next >= 0xd0 && next <= 0xd7)) break;
        end += 1;
      }
    }
    // تبقى الألوان والتعريف الأساسي، وينشال غيرها من أوصاف وتعليقات.
    const keep =
      marker < 0xe0 ||
      marker === 0xe0 ||
      marker === 0xee ||
      (marker === 0xe2 && startsWith(input, at + 4, 'ICC_PROFILE')) ||
      (marker > 0xef && marker !== 0xfe);
    if (keep) parts.push(input.subarray(at, end));
    at = end;
  }
  return null;
}

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const PNG_CHUNKS = ['IHDR', 'PLTE', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'sBIT', 'IDAT', 'IEND'];

function cleanPng(input: Uint8Array): CleanImage | null {
  if (!PNG.every((byte, index) => input[index] === byte)) return null;
  const view = new DataView(input.buffer, input.byteOffset, input.byteLength);
  const parts = [input.subarray(0, 8)];
  let [at, width, height] = [8, 0, 0];
  let data = false;
  while (at + 12 <= input.length) {
    const end = at + 12 + view.getUint32(at);
    if (end > input.length) return null;
    const type = String.fromCharCode(...input.subarray(at + 4, at + 8));
    if (type === 'IHDR') {
      width = view.getUint32(at + 8);
      height = view.getUint32(at + 12);
    } else if (width === 0) return null;
    if (type === 'IDAT') data = true;
    if (PNG_CHUNKS.includes(type)) parts.push(input.subarray(at, end));
    if (type === 'IEND')
      return data ? { mime: 'image/png', width, height, bytes: join(parts) } : null;
    at = end;
  }
  return null;
}
