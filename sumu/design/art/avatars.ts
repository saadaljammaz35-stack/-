/** الصور الرمزية للشخصية. ثمانية رموز سعودية مرسومة على شبكة 64×64 داخل دائرة. */
import type { AvatarKeyDto } from '../../packages/contracts/src/types.ts';

const fill = (d: string, color: string) => `<path d="${d}" fill="${color}"/>`;
const stroke = (d: string, color: string, width: number) =>
  `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;
const dot = (x: number, y: number, r: number, color: string) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${color}"/>`;

function star(points: number, outer: number, inner: number, turn = 0): string {
  const steps = Array.from({ length: points * 2 }, (_value, index) => {
    const radius = index % 2 === 0 ? outer : inner;
    const angle = (index * Math.PI) / points + turn;
    return `${(32 + radius * Math.sin(angle)).toFixed(2)} ${(32 - radius * Math.cos(angle)).toFixed(2)}`;
  });
  return `M${steps.join('L')}Z`;
}

const AVATARS: Readonly<Record<AvatarKeyDto, { background: string; glyph: string }>> = {
  falcon: {
    background: '#E9E0C8',
    glyph:
      fill('M20 64C18 52 16.4 44 17.4 34C18.6 22 26.6 14.6 36 15.4C43.4 16 48.6 21.4 49.6 28.4C46.6 27.6 44 28 42.4 29.6C44.6 34 47 38 50.4 42C54 46.4 56 54 56 64Z', '#6B4A2B') +
      fill('M30 64C29 54 31 44 36 38C40 42 45 45 48.6 49C52 53 53 58 53 64Z', '#F4EBD8') +
      stroke('M37 47L40 50M43 49.6L45.4 52.4M35 54L38 57M41.6 56L44.4 59M47.6 56L49.6 58.6', '#6B4A2B', 2) +
      fill('M41.4 27.2C46.4 24.6 51.8 26.4 53.2 31.2C53.9 33.8 53.2 36.2 51.6 37.6C51.4 34.4 49.2 32.8 46 32.8C43.2 32.8 41.2 30.6 41.4 27.2Z', '#D9A441') +
      dot(37.4, 25.6, 3.5, '#F6E2A9') + dot(37.8, 25.6, 1.9, '#23170B') + stroke('M32 21.6C35 19.6 39.4 19.8 42.4 22.2', '#3E2915', 2.2) + stroke('M36.6 30.6C36 34 34.4 36.6 32 38.6', '#3E2915', 2.4),
  },
  palm: {
    background: '#D1E6D3',
    glyph:
      stroke('M32.4 28C34.6 38 34 47 31 57', '#7A5330', 4.6) +
      ['M32 27C26 17 16.4 15.6 10.6 21.4C18.6 20.6 25.4 22.8 32 27Z', 'M32 27C38 17 47.6 15.6 53.4 21.4C45.4 20.6 38.6 22.8 32 27Z', 'M32 27C22.4 24.2 13.4 29 11.6 37.4C17.6 31.6 24.4 28.4 32 27Z', 'M32 27C41.6 24.2 50.6 29 52.4 37.4C46.4 31.6 39.6 28.4 32 27Z', 'M32 27C28 18.6 29.6 11.6 35.6 7.6C35 14.6 34.4 20.4 32 27Z']
        .map((leaf, index) => fill(leaf, index % 2 === 0 ? '#0B6B4F' : '#138560')).join('') +
      dot(29.4, 30, 2.4, '#C9912F') + dot(34.8, 30.4, 2.4, '#C9912F') + dot(32, 33, 2.4, '#C9912F') + stroke('M17 57.4H47', '#C79A62', 3.4),
  },
  dallah: {
    background: '#F3DFC0',
    glyph:
      stroke('M40 27.6C49 26.2 52.2 33.4 50.6 40.4C49.7 44 47.4 47 44.8 48.4', '#5A3A1C', 3.8) + fill('M26.4 30C20.4 28.6 15.6 25.2 7.8 25.4C13.4 27.8 16.6 34.4 24.4 37.4Z', '#5A3A1C') +
      fill('M26.8 26.4H39.2C39.2 29.8 40.2 31.6 42 33.8C47.2 39.4 47 45.8 43.6 51.2H22.4C19 45.8 18.8 39.4 24 33.8C25.8 31.6 26.8 29.8 26.8 26.4Z', '#5A3A1C') +
      fill('M26.2 24.6C26.8 19.4 31.2 18.2 33 14.4C34.8 18.2 39.2 19.4 39.8 24.6Z', '#5A3A1C') + dot(33, 11.4, 2.3, '#5A3A1C') + stroke('M20.6 54H45.4', '#5A3A1C', 3.4) + stroke('M21.6 41.6C28 43.8 38 43.8 44.4 41.6', '#E2A94A', 2.8),
  },
  tower: {
    background: '#00402F',
    glyph:
      dot(46, 21, 7, '#D9AE58') +
      '<path d="M18 13H36.4L38 58H16.4ZM20.4 16.4H34C34 25.6 31.6 33.4 27.2 38.2C22.8 33.4 20.4 25.6 20.4 16.4Z" fill="#DCEFE3" fill-rule="evenodd"/>' +
      fill('M46 28L53 58H39.4Z', '#8DC2AB') + stroke('M46 22V28', '#8DC2AB', 1.8) + dot(46, 40, 2.6, '#D9AE58') + stroke('M21 45H33.4M20.8 50H33.6', '#00402F', 1.8) + stroke('M9 58.4H56', '#5FA98C', 2.6),
  },
  camel: {
    background: '#F0D9BF',
    glyph:
      fill('M12.6 37.4C14.8 31.4 20.6 29.8 24.6 28.4C27.2 20.6 34 20.4 37 28.6C40.4 30 42.4 29.6 43.6 26.6C45 23 45.2 19.6 47 17C48.6 14.8 51.6 14.2 54.6 15.4L58.4 18.2C59.2 19.4 58.4 21 57 21L51.6 20.6C51 26 50.6 33.4 46.4 38.6L45.8 56H42.4L41.4 42.4C36.4 44 29.6 44 24.4 42.6L21.6 49L22.4 56H19L17.2 47.8L17.6 42C15.4 43.6 14.8 46.6 14.6 49.6C12 46 11.4 41 12.6 37.4Z', '#A9692F') +
      fill('M24 29.4C27.4 32.4 34.4 32.6 37.8 29.4L40.2 38.4C35 40.4 27 40.4 21.8 38.4Z', '#B5452C') + stroke('M22.6 35.4C28 37.2 34.6 37.2 39.6 35.4', '#F2C15F', 1.8) + dot(53.4, 17.7, 0.9, '#3E2915') + stroke('M11 57.6H52', '#D9B48C', 2.6),
  },
  tent: {
    background: '#E6DAD0',
    glyph:
      stroke('M7.6 50.6L18 32M56.4 50.6L46 32', '#8B7565', 1.6) + fill('M8 47.6C14.6 38 18.4 32 22 24C24.8 30 28.6 30.4 32 23C35.4 30.4 39.2 30 42 24C45.6 32 49.4 38 56 47.6Z', '#33241C') +
      fill('M13.4 41C24 45 40 45 50.6 41L53 44.6C40.4 48.4 23.6 48.4 11 44.6Z', '#B5452C') + fill('M12.4 47.6H51.6V52H12.4Z', '#4A362B') + fill('M27.4 52V47.6C27.4 44.4 29.4 42 32 42C34.6 42 36.6 44.4 36.6 47.6V52Z', '#F2C15F') + stroke('M22 24V19.6M32 23V18.4M42 24V19.6', '#33241C', 2) + stroke('M8 53.6H56', '#C7B3A3', 2.8),
  },
  star: {
    background: '#C1CFDE',
    glyph: fill(star(8, 22, 16.6), '#143A5E') + fill(star(8, 15.4, 9.4), '#E2B05C') + fill(star(8, 7.4, 5, Math.PI / 8), '#143A5E'),
  },
  wave: {
    background: '#CFE4EA',
    glyph:
      dot(43, 21, 7.4, '#E2A94A') + fill('M0 40C10 31 19 30 29 37C39 44 50 42.6 64 32V64H0Z', '#3C93A3') + fill('M0 49C12 41 21 41.6 31 47C42 53 52 52 64 43V64H0Z', '#1B6B7C') + stroke('M7 41.4C14 37 21 37.4 27.4 41.6M36 45.6C43 47.6 50 46.4 57 42', '#CFEAF0', 2),
  },
};

export const AVATAR_KEYS = Object.keys(AVATARS) as AvatarKeyDto[];

export function avatar(key: AvatarKeyDto, size: number): string {
  const { background, glyph } = AVATARS[key];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 64 64"><defs><clipPath id="c"><circle cx="32" cy="32" r="32"/></clipPath></defs><g clip-path="url(#c)"><rect width="64" height="64" fill="${background}"/>${glyph}</g></svg>`;
}
