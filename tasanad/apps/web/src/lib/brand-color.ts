import type { CSSProperties } from 'react';

const HEX = /^#[0-9a-f]{6}$/i;

/** نص أبيض أو داكن فوق لون العلامة حسب الإضاءة (تباين مقروء). */
export function onColor(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const L = 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  // نقطة التعادل بين تباين الأبيض والداكن تقريبًا عند إضاءة 0.2
  return L > 0.2 ? '#211D1B' : '#FFFFFF';
}

/** متغيرات CSS بلون التاجر الأساسي (إن كان لونًا صالحًا)، وإلا ألوان تسنّد. */
export function brandStyle(brand: { primary?: string } | null | undefined): CSSProperties | undefined {
  const p = brand?.primary;
  if (!p || !HEX.test(p)) return undefined;
  return { '--primary': p, '--primary-hover': p, '--on-primary': onColor(p) } as CSSProperties;
}
