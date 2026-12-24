/**
 * بطاقة البنك وبطاقة الرئيسية بألوان المقتنيات (القسم 28).
 * نفس الرسم المعتمد، والأخضر وحده ينتقل لدرجة اللون المختار. الذهبي والعاجي يبقون كما هم.
 */
import { COSMETICS } from '../../packages/economy/src/store.ts';

type Hsl = readonly [number, number, number];

function toHsl(hex: string): Hsl {
  const [r, g, b] = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255) as [number, number, number];
  const high = Math.max(r, g, b);
  const low = Math.min(r, g, b);
  const light = (high + low) / 2;
  const span = high - low;
  if (span === 0) return [0, 0, light];
  const saturation = span / (1 - Math.abs(2 * light - 1));
  const turn = high === r ? ((g - b) / span) % 6 : high === g ? (b - r) / span + 2 : (r - g) / span + 4;
  return [(turn * 60 + 360) % 360, saturation, light];
}

function toHex([hue, saturation, light]: Hsl): string {
  const chroma = (1 - Math.abs(2 * light - 1)) * saturation;
  const part = (shift: number) => {
    const at = (shift + hue / 30) % 12;
    return light - (chroma / 2) * Math.max(-1, Math.min(at - 3, 9 - at, 1));
  };
  return `#${[0, 8, 4]
    .map((shift) => Math.round(Math.max(0, Math.min(1, part(shift))) * 255).toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase()}`;
}

/** كل أخضر في الرسم يصير من لون المقتنى، بنفس فرق الإضاءة بين الطبقات. */
export function recolour<T extends { readonly svg: string }>(art: T, base: string): T {
  const [hue, saturation, light] = toHsl(base);
  // خلفية البطاقة الأصلية: تشبّع 0.97 وإضاءة 0.15، وعليها نقيس الباقي.
  const strength = Math.min(1, saturation / 0.62);
  const shift = Math.max(-0.02, Math.min(0.05, light - 0.16));
  return {
    ...art,
    svg: art.svg.replace(/#[0-9A-Fa-f]{6}\b/g, (hex) => {
      const [from, colour, lit] = toHsl(hex);
      if (from < 95 || from > 205 || colour < 0.06) return hex;
      return toHex([hue, Math.min(0.72, colour * 0.62 * strength + 0.04), Math.min(0.96, lit + shift)]);
    }),
  };
}

export const CARD_LOOKS = COSMETICS.filter(({ kind }) => kind === 'card').map(({ id, colours }) => ({
  id,
  base: colours[0],
}));
