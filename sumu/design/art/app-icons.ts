/**
 * أيقونات تطبيقات الجوال. رسوم أصلية بالكامل على شبكة 64×64.
 * الصورة المرجعية 03 حددت الموضع والإيقاع اللوني فقط، ولا يُستعمل منها أي شعار لجهة حقيقية.
 */
import type { ModuleId } from '../../packages/contracts/src/modules.ts';
import { LOGO_ACCENT } from '../../packages/ui/src/logo.ts';

const SQUIRCLE = 'M0 22C0 5.5 5.5 0 22 0H42C58.5 0 64 5.5 64 22V42C64 58.5 58.5 64 42 64H22C5.5 64 0 58.5 0 42Z';

interface IconArt {
  readonly background: string | readonly [string, string];
  /** للخلفيات الفاتحة حتى لا تذوب في الورق. */
  readonly border?: true;
  readonly glyph: string;
}

const fill = (d: string, color: string, extra = '') => `<path d="${d}" fill="${color}"${extra}/>`;
const stroke = (d: string, color: string, width: number, extra = '') =>
  `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"${extra}/>`;
const box = (x: number, y: number, w: number, h: number, r: number, color: string, extra = '') =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${color}"${extra}/>`;
const dot = (x: number, y: number, r: number, color: string) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${color}"/>`;

const PLANE =
  'M0-18C2-18 3.1-15.4 3.1-12.6V-5.4L17.5 4.2V8.2L3.1 3.8V11.2L7.4 14.6V17.4L0 15.2L-7.4 17.4V14.6L-3.1 11.2V3.8L-17.5 8.2V4.2L-3.1-5.4V-12.6C-3.1-15.4-2-18 0-18Z';
const SEEN =
  'M1334.6 311L1334.6 576C1334.6 640.8 1288.2 684.7 1224 684.7L902 684.7C883 684.7 870 672 870 653L870 594.9L900 594.9C918 594.9 930.5 583.4 930.5 565L930.5 518.1L1040 455.6L1040 567C1040 572.8 1038.4 588.8 1037.7 595L1052 595C1068.9 595 1079.4 583.6 1079.4 567L1078.4 445.1L1187.6 383.4L1187.9 567C1187.9 575.4 1186.8 586.5 1186 595L1200 595C1217 595 1227 583.4 1227 567L1224.9 372.6Z';

function awning(): string {
  const width = 36 / 5;
  return Array.from({ length: 5 }, (_value, index) => {
    const top = (i: number) => 18.5 + (27 / 5) * i;
    const foot = (i: number) => 14 + width * i;
    const color = index % 2 === 0 ? '#FFFFFF' : '#B9DDF6';
    return fill(
      `M${top(index)} 15H${top(index + 1)}L${foot(index + 1)} 26A${width / 2} ${width / 2} 0 0 1 ${foot(index)} 26Z`,
      color,
    );
  }).join('');
}

function ring(cx: number, cy: number, r: number, from: number, to: number) {
  const at = (degrees: number) => {
    const radians = ((degrees - 90) * Math.PI) / 180;
    return `${(cx + r * Math.cos(radians)).toFixed(2)} ${(cy + r * Math.sin(radians)).toFixed(2)}`;
  };
  return `M${at(from)}A${r} ${r} 0 ${to - from > 180 ? 1 : 0} 1 ${at(to)}`;
}

export const APP_ICONS: Readonly<Record<ModuleId, IconArt>> = {
  city_market: {
    background: ['#1C82D3', '#0F63AE'],
    glyph:
      fill('M18.5 31H45.5V48A2 2 0 0 1 43.5 50H20.5A2 2 0 0 1 18.5 48Z', '#FFFFFF') +
      box(22.5, 35, 10, 7.5, 1.4, '#1670BD') + box(36, 35, 6.5, 15, 1.4, '#F2C15F') + awning(),
  },
  real_estate: {
    background: ['#12994C', '#087237'],
    glyph:
      box(16, 19, 18, 31, 2.2, '#FFFFFF') + box(35.5, 29, 13, 21, 2.2, '#C5EBD3') +
      [23.5, 30, 36.5].map((y) => box(20, y, 3.6, 4, 0.8, '#0C8541') + box(26.4, y, 3.6, 4, 0.8, '#0C8541')).join('') +
      [33.5, 39.5].map((y) => box(40.2, y, 3.6, 3.6, 0.8, '#0C8541')).join('') + box(22.4, 43.4, 5.2, 6.6, 1, '#0C8541') +
      fill('M42 11.5A6 6 0 0 1 48 17.5C48 21.6 42 27 42 27C42 27 36 21.6 36 17.5A6 6 0 0 1 42 11.5Z', '#F0BE5C') + dot(42, 17.5, 2.2, '#0C8541'),
  },
  aviation: {
    background: ['#0E6A45', '#053A27'],
    glyph:
      stroke('M11.5 47.5C22 41 42 41 52.5 47.5', '#D9AE58', 2.6) +
      `<g transform="translate(33 27.5) rotate(45) scale(1.02)">${fill(PLANE, '#FFFFFF')}</g>`,
  },
  main_bank: {
    background: ['#035A4B', '#013D31'],
    glyph:
      `<g transform="translate(14.6 14.4) scale(0.0735) translate(-866 -224)">${fill(SEEN, '#FDF8F2')}${fill(LOGO_ACCENT, '#E2B05C')}</g>`,
  },
  identity: {
    background: '#FFFFFF', border: true,
    glyph:
      box(11.5, 17, 41, 30, 5.5, '#0B6B52') + fill('M11.5 22.5A5.5 5.5 0 0 1 17 17H47A5.5 5.5 0 0 1 52.5 22.5V24H11.5Z', '#074D3B') +
      dot(22.4, 31.4, 3.9, '#FFFFFF') + fill('M15.8 42.6C15.8 38.8 18.6 36.8 22.4 36.8C26.2 36.8 29 38.8 29 42.6Z', '#FFFFFF') +
      stroke('M34.5 31H46.5M34.5 36.4H46.5', '#CDE9DB', 2.6) + stroke('M34.5 41.8H41', '#E2B05C', 2.6),
  },
  contracts: {
    background: ['#3A9E9A', '#22797A'],
    glyph:
      fill('M20 12.5H37L45.5 21V49A2.5 2.5 0 0 1 43 51.5H20A2.5 2.5 0 0 1 17.5 49V15A2.5 2.5 0 0 1 20 12.5Z', '#FFFFFF') +
      fill('M37 12.5L45.5 21H39.5A2.5 2.5 0 0 1 37 18.5Z', '#B5DEDB') + stroke('M23 26.5H40M23 32H36', '#8FC6C3', 2.4) +
      stroke('M23.5 44C25.5 38.4 28 37.6 28.6 40.6C29.1 43.2 31 43.6 32.4 41.2C33.6 39.2 35.2 40.2 36 41.6C36.8 42.9 38.4 42.8 40 42', '#C9912F', 2.5),
  },
  documents: {
    background: '#FFFFFF', border: true,
    glyph:
      fill('M12 20.5A3.5 3.5 0 0 1 15.5 17H24.5L28.5 21H48.5A3.5 3.5 0 0 1 52 24.5V46H12Z', '#0B7A4B') +
      box(17, 22.5, 30, 18, 2, '#D5F0E0') + stroke('M21.5 26.6H36', '#7FC9A0', 2.2) +
      fill('M11 31H53L50.6 47.2A3.5 3.5 0 0 1 47.1 50H16.9A3.5 3.5 0 0 1 13.4 47.2Z', '#18AE6B') +
      stroke('M27 40.6L30.6 44L37.4 37', '#FFFFFF', 3),
  },
  stocks: {
    background: ['#0D2B4B', '#04101F'],
    glyph:
      [[17, 31, 45, '#3FC5A5'], [26.5, 27, 41, '#6FA9DC'], [36, 31, 43, '#3FC5A5'], [45.5, 22, 37, '#6FA9DC']].map(([x, y, end, color]) =>
        stroke(`M${x} ${Number(y) - 4}V${Number(end) + 4}`, String(color), 1.6) + box(Number(x) - 2.9, Number(y), 5.8, Number(end) - Number(y), 1.4, String(color))).join('') +
      stroke('M12.5 36L22 26.5L31 30L50 14.5', '#FFFFFF', 2.6) + dot(50, 14.5, 3.4, '#E7B55C'),
  },
  storefront: {
    background: ['#D3F6EA', '#B4EBDA'],
    glyph:
      stroke('M24 26V21.5A8 8 0 0 1 40 21.5V26', '#0A5550', 3.4) +
      fill('M18.6 24H45.4A2.4 2.4 0 0 1 47.8 26.1L50 47.6A3 3 0 0 1 47 51H17A3 3 0 0 1 14 47.6L16.2 26.1A2.4 2.4 0 0 1 18.6 24Z', '#0A5F58') +
      fill('M14.6 42H49.4L50 47.6A3 3 0 0 1 47 51H17A3 3 0 0 1 14 47.6Z', '#E2B05C') + dot(24, 30, 1.9, '#D3F6EA') + dot(40, 30, 1.9, '#D3F6EA'),
  },
  company_hub: {
    background: '#FFFFFF', border: true,
    glyph:
      stroke('M32 27V33.5M18.5 39V36A2.5 2.5 0 0 1 21 33.5H43A2.5 2.5 0 0 1 45.5 36V39', '#9CC7DA', 2.6) +
      box(24, 12.5, 16, 15, 3.4, '#0B6E9C') + box(28, 16.6, 3.2, 3.2, 0.7, '#D7EEF8') + box(33, 16.6, 3.2, 3.2, 0.7, '#D7EEF8') + box(28, 21.4, 8.2, 2.8, 0.7, '#D7EEF8') +
      box(12, 38, 13, 13, 3.2, '#17A2B8') + box(39, 38, 13, 13, 3.2, '#D9A441') + box(27, 39.5, 10, 10, 2.8, '#0B6E9C'),
  },
  shipments: {
    background: ['#22CBE0', '#07A6BF'],
    glyph:
      fill('M32 13L50 21.6L32 30.2L14 21.6Z', '#FFFFFF') + fill('M14 21.6L32 30.2V51.5L15.4 43.6A2.4 2.4 0 0 1 14 41.4Z', '#DDF6FA') +
      fill('M50 21.6L32 30.2V51.5L48.6 43.6A2.4 2.4 0 0 0 50 41.4Z', '#A9E6F0') + fill('M23.4 17.1L41.4 25.7V33L37.4 34.9V27.6L19.4 19Z', '#0A5566'),
  },
  second_bank: {
    background: ['#14365C', '#071A30'],
    glyph:
      stroke('M14 42.5A18 18 0 0 1 50 42.5', '#FFFFFF', 3.2) + stroke('M21.5 42.5A10.5 10.5 0 0 1 42.5 42.5', '#E2B05C', 3.2) +
      fill('M28 42.5A4 4 0 0 1 36 42.5Z', '#E2B05C') + stroke('M10.5 42.5H53.5', '#FFFFFF', 3) + stroke('M22 49.5H42', '#7C9CC0', 2.8),
  },
  health: {
    background: '#FFFFFF', border: true,
    glyph:
      fill('M32 51C15 39.4 11.4 30.4 13.4 23.4C15.8 15.2 26.4 14 32 22.4C37.6 14 48.2 15.2 50.6 23.4C52.6 30.4 49 39.4 32 51Z', '#19AFA9') +
      stroke('M12.8 33H23.6L27.4 25.4L33.8 40.4L37.6 33H51.2', '#FFFFFF', 3),
  },
  news: {
    background: '#FFFFFF', border: true,
    glyph:
      fill('M42 24H49A2.5 2.5 0 0 1 51.5 26.5V46A4.5 4.5 0 0 1 47 50.5H42Z', '#1769A8') +
      fill('M12.5 17A3 3 0 0 1 15.5 14H42A3 3 0 0 1 45 17V46A4.5 4.5 0 0 0 47 50.5H17A4.5 4.5 0 0 1 12.5 46Z', '#2F9AE3') +
      box(17, 19, 11.5, 10.5, 1.8, '#FFFFFF') + stroke('M33 20.6H40.4M33 27.6H40.4M17.6 35H40.4M17.6 40.6H40.4', '#D6ECFB', 2.5) + stroke('M17.6 46H30', '#F3C465', 2.5),
  },
  hospitality: {
    background: ['#F7E2B8', '#EBC886'],
    glyph:
      stroke('M38.4 28.6C46 27.4 48.8 33.4 47.4 39.4C46.7 42.4 44.8 45 42.6 46.2', '#3A2413', 3.2) +
      fill('M27 30.6C22 29.4 18 26.6 11.4 26.8C16.2 28.8 18.8 34.4 25.4 37Z', '#3A2413') +
      fill('M27.4 27.6H37.8C37.8 30.4 38.6 32 40.2 33.8C44.6 38.6 44.4 44 41.6 48.6H23.6C20.8 44 20.6 38.6 25 33.8C26.6 32 27.4 30.4 27.4 27.6Z', '#3A2413') +
      fill('M26.8 26C27.4 21.6 31 20.6 32.6 17.4C34.2 20.6 37.8 21.6 38.4 26Z', '#3A2413') + dot(32.6, 14.6, 2, '#3A2413') + box(20.8, 48.4, 23.6, 3, 1.5, '#3A2413') +
      stroke('M23.2 40.6C28.6 42.4 36.6 42.4 42 40.6', '#E0AA4C', 2.4),
  },
  booking: {
    background: '#FFFFFF', border: true,
    glyph:
      box(13, 16, 38, 35, 5.5, '#E5F2F4') + fill('M13 21.5A5.5 5.5 0 0 1 18.5 16H45.5A5.5 5.5 0 0 1 51 21.5V26H13Z', '#E4574F') +
      stroke('M22.5 12.5V19M41.5 12.5V19', '#8E2F2A', 3.4) +
      [31.6, 38.4, 45.2].map((y, row) => [20, 28, 36, 44].map((x, column) => row === 1 && column === 2 ? '' : dot(x, y, 1.9, '#8FBAC1')).join('')).join('') +
      dot(36, 38.4, 5.6, '#1A8FA0') + stroke('M33.4 38.6L35.3 40.4L38.8 36.6', '#FFFFFF', 1.9),
  },
  road_transport: {
    background: '#F2F0E4', border: true,
    glyph:
      stroke('M20.5 46V50M43.5 46V50', '#26352B', 4.6) + box(15.5, 13, 33, 34, 7, '#3E9F48') + box(19.5, 20.5, 25, 13.5, 3, '#E4F5E3') +
      stroke('M32 20.5V34', '#3E9F48', 2) + box(24, 15.6, 16, 2.6, 1.3, '#BFE6BF') + dot(22.4, 40.6, 2.5, '#F6CF6B') + dot(41.6, 40.6, 2.5, '#F6CF6B') + stroke('M28.5 41H35.5', '#2C7A36', 2.6),
  },
  rival_airline: {
    background: ['#1CC4B7', '#0B958E'],
    glyph:
      fill('M19 47L31.6 17.4A5 5 0 0 1 36.2 14.4H46.4A2 2 0 0 1 48.4 16.7L43.6 47Z', '#FFFFFF') +
      fill('M27.7 26.6H46.8L45.7 33.6H24.7Z', '#0C7F7A') + fill('M23.6 36.2H45.3L44.9 38.9H22.5Z', '#F1C25F') + stroke('M11.5 51H52.5', '#FFFFFF', 2.8),
  },
  telecom: {
    background: ['#6A2BB8', '#3C1282'],
    glyph:
      stroke('M32 29L25 51.5M32 29L39 51.5M28.6 40H35.4M26.7 46.2H37.3', '#FFFFFF', 2.8) + dot(32, 24.6, 3.9, '#F2C15F') +
      stroke('M24.6 32.2A10.8 10.8 0 0 1 24.6 17M39.4 32.2A10.8 10.8 0 0 0 39.4 17', '#FFFFFF', 2.8) +
      stroke('M19 36.4A17.4 17.4 0 0 1 19 12.8M45 36.4A17.4 17.4 0 0 0 45 12.8', '#BFA0EC', 2.8),
  },
  delivery: {
    background: ['#14CC78', '#04A35A'],
    glyph:
      fill('M37 12.5A13 13 0 0 1 50 25.5C50 35.2 37 50.5 37 50.5C37 50.5 24 35.2 24 25.5A13 13 0 0 1 37 12.5Z', '#063A27') +
      dot(37, 25.3, 5.4, '#FFFFFF') + stroke('M11 23H18.5M8.8 31H20.5M14.5 39H25', '#063A27', 3.2),
  },
  groceries: {
    background: ['#35B577', '#1C8D56'],
    glyph:
      fill('M36.4 25.4C35.4 18.4 39.6 13.6 47 13.4C47.6 20.8 43.6 25.4 36.4 25.4Z', '#C9EE9E') + dot(27.6, 21.4, 6, '#FFD27A') +
      fill('M13.8 26.5H50.2A2 2 0 0 1 52.2 28.8L51.6 32H12.4L11.8 28.8A2 2 0 0 1 13.8 26.5Z', '#FFFFFF') +
      fill('M14.4 33.6H49.6L47 48.4A3 3 0 0 1 44 51H20A3 3 0 0 1 17 48.4Z', '#FFFFFF') + stroke('M24.8 38.4V46M32 38.4V46M39.2 38.4V46', '#239A60', 2.7),
  },
  extra_account: {
    background: ['#5B2AC0', '#37128A'],
    glyph:
      fill('M12.5 26A5 5 0 0 1 17.5 21H42.5A3 3 0 0 1 45.5 24V27H12.5Z', '#B79BF0') + box(12.5, 24.6, 38, 26, 5, '#FFFFFF') + box(38, 33.6, 12.5, 8.6, 3.6, '#DCCBFA') + dot(43, 37.9, 1.9, '#4A1DA8') +
      dot(46.2, 18.6, 8.2, '#19D3A0') + stroke('M46.2 14.9V22.3M42.5 18.6H49.9', '#0A4A39', 2.7),
  },
  portfolio: {
    background: ['#A585FA', '#7A54E0'],
    glyph:
      fill('M30.4 17.4V33.6H46.6A16.2 16.2 0 1 1 30.4 17.4Z', '#FFFFFF') + fill('M34.6 13A16.2 16.2 0 0 1 50.8 29.2H34.6Z', '#FFD98A') +
      stroke('M22 38.4L27.4 43.2L36.6 38.6', '#8E69EE', 2.6),
  },
  installments: {
    background: ['#FFEBDD', '#FFD2BC'],
    glyph:
      [111, 201, 291].map((from) => stroke(ring(32, 32, 16, from, from + 48), '#EFA98D', 7)).join('') +
      stroke(ring(32, 32, 16, 21, 69), '#B5452C', 7) + dot(32, 32, 4.4, '#B5452C'),
  },
  tasks: {
    background: ['#E6F6EC', '#C9EAD6'],
    glyph:
      box(16, 15, 32, 37, 5.5, '#0B6B52') + box(25, 11, 14, 8, 3.4, '#E2B05C') +
      [27, 35.4, 43.8].map((y) => stroke(`M21.4 ${y}L23.6 ${y + 2}L27.2 ${y - 2.2}`, '#FFFFFF', 2.3) + stroke(`M32 ${y}H42.4`, '#A9D8C0', 2.6)).join(''),
  },
  jobs: {
    background: ['#E2EEF9', '#C6DDF1'],
    glyph:
      stroke('M25 21V18.5A3 3 0 0 1 28 15.5H36A3 3 0 0 1 39 18.5V21', '#174A77', 3.2) + box(12.5, 21, 39, 28, 5, '#1D5B90') + fill('M12.5 32C24 38 40 38 51.5 32V26A5 5 0 0 0 46.5 21H17.5A5 5 0 0 0 12.5 26Z', '#174A77') + box(28.6, 32, 6.8, 6.6, 1.8, '#E2B05C'),
  },
  study: {
    background: ['#EEE8FB', '#D9CDF5'],
    glyph:
      fill('M20 31V41.5C20 45.6 25.6 48.6 32 48.6C38.4 48.6 44 45.6 44 41.5V31L32 37Z', '#6A4FB0') + fill('M32 15L55 26.5L32 38L9 26.5Z', '#47308A') + stroke('M49.4 29.5V40.6', '#E2B05C', 2.6) + dot(49.4, 42.4, 2.8, '#E2B05C'),
  },
  freelance: {
    background: ['#E1F5EE', '#BFE7D8'],
    glyph:
      box(15.5, 17, 33, 24, 4, '#0E5F54') + box(19, 20.5, 26, 17, 1.6, '#D8F3E8') + fill('M10.5 43.5H53.5V45.5A4 4 0 0 1 49.5 49.5H14.5A4 4 0 0 1 10.5 45.5Z', '#0A473F') +
      stroke('M27.6 25L23.6 29L27.6 33M36.4 25L40.4 29L36.4 33', '#0E5F54', 2.5) + stroke('M33.6 24L30.4 34', '#C9912F', 2.5),
  },
  transactions: {
    background: '#FFFFFF', border: true,
    glyph:
      fill('M17 15A3 3 0 0 1 20 12H44A3 3 0 0 1 47 15V52L42 48.6L37 52L32 48.6L27 52L22 48.6L17 52Z', '#014937') +
      stroke('M23 21.5H34M23 28.5H30M23 35.5H33', '#A9D8C0', 2.6) + stroke('M39.6 21.5H41M38 28.5H41M39.6 35.5H41', '#FFFFFF', 2.6) + stroke('M23 42H41', '#E2B05C', 2.6),
  },
  notifications: {
    background: ['#FDF3DE', '#F6E0B4'],
    glyph:
      fill('M32 13A3 3 0 0 1 35 16V16.8C41 18.2 45 23.4 45 30V37.4L48.6 42.4A2.2 2.2 0 0 1 46.8 45.8H17.2A2.2 2.2 0 0 1 15.4 42.4L19 37.4V30C19 23.4 23 18.2 29 16.8V16A3 3 0 0 1 32 13Z', '#A97420') + fill('M26.6 47.6H37.4A5.4 5.4 0 0 1 26.6 47.6Z', '#7D5312'),
  },
  settings: {
    background: ['#EDF2F0', '#D3DEDA'],
    glyph:
      stroke('M14 21H50M14 32H50M14 43H50', '#7C9891', 3.4) + dot(39, 21, 5.4, '#014937') + dot(23, 32, 5.4, '#014937') + dot(36, 43, 5.4, '#C9912F') +
      dot(39, 21, 2, '#EDF2F0') + dot(23, 32, 2, '#EDF2F0') + dot(36, 43, 2, '#EDF2F0'),
  },
};

export function appIcon(id: ModuleId, size: number): string {
  const { background, border, glyph } = APP_ICONS[id];
  const paint = typeof background === 'string' ? background : 'url(#b)';
  const defs = typeof background === 'string' ? '' : `<linearGradient id="b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${background[0]}"/><stop offset="1" stop-color="${background[1]}"/></linearGradient>`;
  const edge = border ? `<path d="${SQUIRCLE}" transform="translate(0.5 0.5) scale(0.984375)" fill="none" stroke="#DCE4E1" stroke-width="1"/>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 64 64"><defs>${defs}<clipPath id="c"><path d="${SQUIRCLE}"/></clipPath></defs><g clip-path="url(#c)"><rect width="64" height="64" fill="${paint}"/>${glyph}</g>${edge}</svg>`;
}
