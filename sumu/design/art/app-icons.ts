/**
 * أيقونات تطبيقات الجوال. رسوم أصلية بالكامل على شبكة 64×64.
 * الصورة المرجعية 03 حددت الموضع والإيقاع اللوني فقط، ولا يُستعمل منها أي شعار لجهة حقيقية.
 *
 * النظام واحد في كل الأيقونات، ومأخوذ من شعار سُمُوّ نفسه: جسم عاجي ولمسة ذهبية واحدة على لون عميق،
 * وتحته خطوط كثبان خفيفة هي نفس خطوط بطاقة البنك. الظل ناعم بلا لمعة (القسم 4).
 */
import type { ModuleId } from '../../packages/contracts/src/modules.ts';
import { LOGO_ACCENT } from '../../packages/ui/src/logo.ts';

export type Mode = 'light' | 'night';

const SQUIRCLE =
  'M0 22C0 5.5 5.5 0 22 0H42C58.5 0 64 5.5 64 22V42C64 58.5 58.5 64 42 64H22C5.5 64 0 58.5 0 42Z';

/** ثلاث درجات من الأعلى للأسفل، ثم درجة القطع الداكنة داخل الرسم. */
type Ground = readonly [top: string, middle: string, bottom: string, deep: string];

const GROUNDS = {
  emerald: ['#0C7D62', '#05543F', '#02382C', '#04402F'],
  forest: ['#1E9A5B', '#0D7340', '#07502C', '#0A5C34'],
  navy: ['#26568C', '#133760', '#081D38', '#0E2B4D'],
  midnight: ['#1B3A5E', '#0C2039', '#040D1A', '#0A1B30'],
  azure: ['#3AA0EE', '#1674CB', '#0C509A', '#0F5CAF'],
  cyan: ['#33CBE3', '#0FA3C2', '#067A98', '#066C87'],
  teal: ['#37AFA6', '#158580', '#085B5C', '#0A6263'],
  turquoise: ['#2CCDBF', '#0FA097', '#067571', '#07706C'],
  plum: ['#7F4FCF', '#532C9D', '#30156A', '#3D1E7E'],
  violet: ['#A68BF7', '#7A58DE', '#5434B4', '#5A3ABB'],
  wine: ['#C0566A', '#8D3147', '#5B1A2D', '#6E2236'],
  amber: ['#EDB65E', '#CD862C', '#985A12', '#8A4F0D'],
  graphite: ['#5B6E6E', '#364545', '#1D2828', '#263333'],
  sand: ['#F8E9CB', '#EBD3A4', '#D3B173', '#3E2614'],
  mint: ['#D9F7EC', '#B5EBDA', '#86D4BD', '#0A5F55'],
} as const satisfies Record<string, Ground>;

interface IconArt {
  /** «paper» أرضية بيضاء في المظهر الفاتح وداكنة في الليلي. */
  readonly ground: keyof typeof GROUNDS | 'paper';
  readonly glyph: string;
}

const fill = (d: string, color: string, extra = '') => `<path d="${d}" fill="${color}"${extra}/>`;
const stroke = (d: string, color: string, width: number, extra = '') =>
  `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"${extra}/>`;
const box = (x: number, y: number, w: number, h: number, r: number, color: string, extra = '') =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${color}"${extra}/>`;
const dot = (x: number, y: number, r: number, color: string) =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="${color}"/>`;
/** طبقة لها ظلها الخاص، فتنفصل عن التي تحتها. */
const lift = (content: string) => `<g filter="url(#shade)">${content}</g>`;

const IVORY = 'url(#ivory)';
const GOLD = 'url(#gold)';
/** لون الأيقونة الأساسي على الأرضية البيضاء، ويتفتح في الليلي. */
const MAIN = 'url(#main)';
const DEEP = 'var(--deep)';

const PLANE =
  'M0-18C2-18 3.1-15.4 3.1-12.6V-5.4L17.5 4.2V8.2L3.1 3.8V11.2L7.4 14.6V17.4L0 15.2L-7.4 17.4V14.6L-3.1 11.2V3.8L-17.5 8.2V4.2L-3.1-5.4V-12.6C-3.1-15.4-2-18 0-18Z';
const SEEN =
  'M1334.6 311L1334.6 576C1334.6 640.8 1288.2 684.7 1224 684.7L902 684.7C883 684.7 870 672 870 653L870 594.9L900 594.9C918 594.9 930.5 583.4 930.5 565L930.5 518.1L1040 455.6L1040 567C1040 572.8 1038.4 588.8 1037.7 595L1052 595C1068.9 595 1079.4 583.6 1079.4 567L1078.4 445.1L1187.6 383.4L1187.9 567C1187.9 575.4 1186.8 586.5 1186 595L1200 595C1217 595 1227 583.4 1227 567L1224.9 372.6Z';

function awning(): string {
  const width = 38 / 5;
  return Array.from({ length: 5 }, (_value, index) => {
    const top = (i: number) => 17.5 + (29 / 5) * i;
    const foot = (i: number) => 13 + width * i;
    return fill(
      `M${top(index)} 14H${top(index + 1)}L${foot(index + 1)} 25.4A${width / 2} ${width / 2} 0 0 1 ${foot(index)} 25.4Z`,
      index % 2 === 0 ? IVORY : '#9ED0F7',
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

const windows = (xs: readonly number[], ys: readonly number[], w: number, h: number, color: string) =>
  ys.flatMap((y) => xs.map((x) => box(x, y, w, h, 0.7, color))).join('');

export const APP_ICONS: Readonly<Record<ModuleId, IconArt>> = {
  city_market: {
    ground: 'azure',
    glyph:
      lift(fill('M17.5 28H46.5V48.5A2.5 2.5 0 0 1 44 51H20A2.5 2.5 0 0 1 17.5 48.5Z', IVORY)) +
      box(21.5, 34.5, 11.5, 8.6, 1.6, DEEP) +
      box(36.6, 34.5, 6.6, 16.5, 1.6, GOLD) +
      lift(awning()),
  },
  real_estate: {
    ground: 'forest',
    glyph:
      lift(box(33, 27.5, 16, 24, 2.4, '#A9DDBD')) +
      windows([37, 42.6], [32.4, 38.4, 44.4], 3.4, 3.4, DEEP) +
      lift(box(14.5, 18, 20.5, 33.5, 2.6, IVORY)) +
      windows([18.6, 26.6], [23, 29.6, 36.2], 4.2, 4, DEEP) +
      box(21.6, 43, 6.4, 8.5, 1.2, DEEP) +
      lift(
        fill('M44 9.5A7.4 7.4 0 0 1 51.4 16.9C51.4 22 44 28.6 44 28.6C44 28.6 36.6 22 36.6 16.9A7.4 7.4 0 0 1 44 9.5Z', GOLD),
      ) +
      dot(44, 16.8, 2.7, DEEP),
  },
  aviation: {
    ground: 'emerald',
    glyph:
      stroke('M10.5 49C21 41.6 43 41.6 53.5 49', GOLD, 2.8) +
      lift(`<g transform="translate(32.6 27) rotate(45) scale(1.12)">${fill(PLANE, IVORY)}</g>`),
  },
  main_bank: {
    ground: 'emerald',
    glyph: lift(
      `<g transform="translate(12.9 12.6) scale(0.0808) translate(-866 -224)">${fill(SEEN, '#FFFBF3')}${fill(LOGO_ACCENT, '#E6B863')}</g>`,
    ),
  },
  identity: {
    ground: 'paper',
    glyph:
      lift(box(10, 15.5, 44, 33, 6, MAIN)) +
      fill('M10 21.5A6 6 0 0 1 16 15.5H48A6 6 0 0 1 54 21.5V23.6H10Z', '#FFFFFF', ' opacity="0.16"') +
      dot(21.8, 31.2, 4.3, IVORY) +
      fill('M14.4 43.6C14.4 39.2 17.6 37 21.8 37C26 37 29.2 39.2 29.2 43.6Z', IVORY) +
      box(35, 28.4, 13.4, 9.4, 2.2, GOLD) +
      stroke('M35 33H48.4M39.6 28.4V37.8M43.8 28.4V37.8', '#8B5A14', 0.9, ' opacity="0.7"') +
      stroke('M35.8 42.8H47.4', '#FFFFFF', 2.2, ' opacity="0.55"'),
  },
  contracts: {
    ground: 'teal',
    glyph:
      lift(
        fill('M19 11.5H36.5L46 21V49.5A3 3 0 0 1 43 52.5H19A3 3 0 0 1 16 49.5V14.5A3 3 0 0 1 19 11.5Z', IVORY),
      ) +
      fill('M36.5 11.5L46 21H39.5A3 3 0 0 1 36.5 18Z', '#B9D9D5') +
      stroke('M22 22.5H32M22 28.6H39.5', '#8DBDB8', 2.5) +
      stroke('M21.6 41.4C23.6 35 26.6 34.2 27 37.8C27.4 40.8 29.4 41 30.8 38.4', DEEP, 2.4) +
      lift(fill('M38.4 45L36.6 54.4L42 51.6L47.4 54.4L45.6 45Z', '#B07A28') + dot(42, 41.6, 7, GOLD)) +
      stroke('M38.9 41.7L41.2 43.9L45.2 39.6', '#7A4C0C', 1.9),
  },
  documents: {
    ground: 'paper',
    glyph:
      lift(fill('M11 20A4 4 0 0 1 15 16H24.6L29 20.6H49A4 4 0 0 1 53 24.6V44H11Z', 'var(--mainDeep)')) +
      lift(box(16.5, 20.5, 31, 20, 2.4, '#F4FBF7')) +
      stroke('M21.5 25.6H38', '#9CCDB6', 2.3) +
      lift(fill('M9.6 30.6H54.4L51.8 47.6A4 4 0 0 1 47.8 51H16.2A4 4 0 0 1 12.2 47.6Z', MAIN)) +
      dot(32, 40.8, 6.8, GOLD) +
      stroke('M28.9 41L31.2 43.2L35.2 38.8', '#FFFFFF', 2.2),
  },
  stocks: {
    ground: 'midnight',
    glyph:
      [
        [16.6, 34, 46, '#48D0AE'],
        [26.8, 29, 42, IVORY],
        [37, 33, 45, '#48D0AE'],
        [47.2, 25, 39, IVORY],
      ]
        .map(
          ([x, y, end, color]) =>
            stroke(`M${x} ${Number(y) - 4.4}V${Number(end) + 4.4}`, String(color).startsWith('url') ? '#FBF5E9' : String(color), 1.7) +
            box(Number(x) - 3.3, Number(y), 6.6, Number(end) - Number(y), 1.7, String(color)),
        )
        .join('') +
      lift(stroke('M11.5 32.5L21.8 22.4L31.4 26.2L49 12.6', '#EDC374', 3.1) + fill('M42.6 10.4L52.6 9.6L50.4 19.4Z', '#EDC374')),
  },
  storefront: {
    ground: 'mint',
    glyph:
      stroke('M23 27V21.4A9 9 0 0 1 41 21.4V27', DEEP, 3.8) +
      lift(
        fill(
          'M17.4 23.6H46.6A2.8 2.8 0 0 1 49.4 26.1L51.6 48.3A3.4 3.4 0 0 1 48.2 52H15.8A3.4 3.4 0 0 1 12.4 48.3L14.6 26.1A2.8 2.8 0 0 1 17.4 23.6Z',
          'url(#bag)',
        ),
      ) +
      fill('M13.2 41.4H50.8L51.6 48.3A3.4 3.4 0 0 1 48.2 52H15.8A3.4 3.4 0 0 1 12.4 48.3Z', GOLD) +
      dot(23, 30.2, 2.2, '#D9F7EC') +
      dot(41, 30.2, 2.2, '#D9F7EC'),
  },
  company_hub: {
    ground: 'paper',
    glyph:
      lift(box(11.5, 29, 14, 23, 2.4, '#5DB1EA')) +
      lift(box(38.5, 24, 14, 28, 2.4, '#3E93D8')) +
      windows([15, 19.8], [33.6, 39.2, 44.8], 2.7, 2.7, '#E9F5FF') +
      windows([42, 46.8], [28.8, 34.4, 40, 45.6], 2.7, 2.7, '#E9F5FF') +
      lift(fill('M22.5 19.4L32 11.6L41.5 19.4V52H22.5Z', 'url(#tower)')) +
      fill('M22.5 19.4L32 11.6L41.5 19.4V21.4H22.5Z', GOLD) +
      windows([26.2, 30.6, 35], [25.4, 31, 36.6], 2.8, 2.8, '#D9EEFF') +
      box(29, 43.6, 6, 8.4, 1, '#D9EEFF'),
  },
  shipments: {
    ground: 'cyan',
    glyph:
      lift(
        fill('M32 11.4L51.6 20.8L32 30.2L12.4 20.8Z', '#FFFFFF') +
          fill('M12.4 20.8L32 30.2V53L14 44.4A2.8 2.8 0 0 1 12.4 41.9Z', '#EFE9DC') +
          fill('M51.6 20.8L32 30.2V53L50 44.4A2.8 2.8 0 0 0 51.6 41.9Z', '#CFC6B3'),
      ) +
      fill('M22.2 16.1L41.8 25.5V34.4L37 36.7V27.8L17.4 18.4Z', GOLD) +
      stroke('M17.6 38.4L23.6 41.3', '#0E8AA6', 2.4),
  },
  second_bank: {
    ground: 'navy',
    glyph:
      lift(stroke('M12.6 42.5A19.4 19.4 0 0 1 51.4 42.5', '#FFFBF3', 3.8)) +
      stroke('M20.6 42.5A11.4 11.4 0 0 1 43.4 42.5', '#8FB1D6', 3.4) +
      fill('M26 42.5A6 6 0 0 1 38 42.5Z', GOLD) +
      stroke('M10 42.7H54', '#FFFBF3', 3.4) +
      stroke('M19 49.8H45', '#8FB1D6', 3),
  },
  health: {
    ground: 'paper',
    glyph:
      lift(
        fill(
          'M32 53C13.4 40.4 9.4 30.6 11.6 22.8C14.2 13.8 25.8 12.6 32 21.8C38.2 12.6 49.8 13.8 52.4 22.8C54.6 30.6 50.6 40.4 32 53Z',
          'url(#heart)',
        ),
      ) + stroke('M11.6 33.4H23L27.4 24.6L34 41.4L38.2 33.4H52.4', '#FFFFFF', 3.3),
  },
  news: {
    ground: 'paper',
    glyph:
      lift(fill('M42 22H50A3 3 0 0 1 53 25V46.6A4.9 4.9 0 0 1 48 51.5H42Z', '#0F5CAF')) +
      lift(
        fill('M11 16A3.5 3.5 0 0 1 14.5 12.5H42.5A3.5 3.5 0 0 1 46 16V46.6A4.9 4.9 0 0 0 48 51.5H16A5 5 0 0 1 11 46.5Z', 'url(#sky)'),
      ) +
      box(16, 18, 13, 12, 2, IVORY) +
      stroke('M33.4 20H41M33.4 27.6H41M16.4 35.6H41M16.4 41.2H41', '#DCEEFD', 2.6) +
      stroke('M16.4 46.6H29', '#F3CB7A', 2.7),
  },
  hospitality: {
    ground: 'sand',
    glyph:
      stroke('M39 28.4C47.4 27 50.4 33.6 48.8 40.2C48 43.4 46 46.2 43.4 47.6', '#4A2C16', 3.5) +
      lift(
        fill('M26.4 30.4C21 29.2 16.6 26.2 9.6 26.4C14.8 28.6 17.6 34.8 24.8 37.6Z', 'url(#coffee)') +
          fill(
            'M26.8 27.2H38.2C38.2 30.2 39 32 40.8 34C45.6 39.2 45.4 45 42.4 50H22.6C19.6 45 19.4 39.2 24.2 34C26 32 26.8 30.2 26.8 27.2Z',
            'url(#coffee)',
          ) +
          fill('M26.2 25.6C26.8 20.8 30.8 19.6 32.5 16.2C34.2 19.6 38.2 20.8 38.8 25.6Z', 'url(#coffee)'),
      ) +
      dot(32.5, 13.2, 2.3, '#B9791F') +
      box(19.6, 49.6, 25.8, 3.2, 1.6, '#4A2C16') +
      stroke('M22.2 41C28 43 37 43 42.8 41', '#E8B65C', 2.6) +
      stroke('M27 26.6H38', '#E8B65C', 2),
  },
  booking: {
    ground: 'paper',
    glyph:
      lift(box(11.5, 14.5, 41, 38, 6.5, IVORY)) +
      fill('M11.5 21A6.5 6.5 0 0 1 18 14.5H46A6.5 6.5 0 0 1 52.5 21V26H11.5Z', 'url(#rose)') +
      stroke('M22 10.6V18M42 10.6V18', 'var(--ring)', 3.6) +
      [32.6, 39.6, 46.6]
        .map((y, row) =>
          [19.4, 27.8, 36.2, 44.6]
            .map((x, column) => (row >= 1 && column >= 2 ? '' : dot(x, y, 2.1, '#C9BDA7')))
            .join(''),
        )
        .join('') +
      lift(dot(41, 42.4, 7.4, GOLD)) +
      stroke('M37.6 42.6L40 44.9L44.4 40.1', '#FFFFFF', 2.4),
  },
  road_transport: {
    ground: 'forest',
    glyph:
      stroke('M20 47V51.4M44 47V51.4', '#063B20', 5) +
      lift(box(13.5, 11.5, 37, 37, 8, IVORY)) +
      box(18, 20, 28, 14.6, 3.2, DEEP) +
      stroke('M32 20V34.6', '#F5EEDF', 2.2) +
      box(24, 14.6, 16, 2.8, 1.4, '#9CCBAE') +
      dot(21, 41.6, 3, GOLD) +
      dot(43, 41.6, 3, GOLD) +
      stroke('M28.4 42H35.6', '#9CCBAE', 2.8),
  },
  rival_airline: {
    ground: 'turquoise',
    glyph:
      lift(fill('M17 47.6L30.8 15.4A5.6 5.6 0 0 1 36 12H47.4A2.2 2.2 0 0 1 49.6 14.6L44.4 47.6Z', IVORY)) +
      fill('M26.6 25.4H47.9L46.7 33H23.3Z', DEEP) +
      fill('M22.1 35.8H46.2L45.7 39.2H20.7Z', GOLD) +
      stroke('M10.5 51.6H53.5', '#FFFBF3', 3.2),
  },
  telecom: {
    ground: 'plum',
    glyph:
      stroke('M23.6 32.6A12 12 0 0 1 23.6 15.8M40.4 32.6A12 12 0 0 0 40.4 15.8', '#EDC374', 3.2) +
      stroke('M17.4 37.4A19.4 19.4 0 0 1 17.4 11M46.6 37.4A19.4 19.4 0 0 0 46.6 11', '#A585E2', 3.2) +
      lift(
        stroke('M32 29L24.4 53M32 29L39.6 53M28.2 41H35.8M26.2 47.4H37.8', '#FFFBF3', 3.2) + dot(32, 24.2, 4.7, IVORY),
      ),
  },
  delivery: {
    ground: 'forest',
    glyph:
      stroke('M9.5 23H18M8 31.6H19M13.6 40.2H23.6', '#BDE9CD', 3.6) +
      lift(
        fill('M38 10.6A14.4 14.4 0 0 1 52.4 25C52.4 35.8 38 52.6 38 52.6C38 52.6 23.6 35.8 23.6 25A14.4 14.4 0 0 1 38 10.6Z', IVORY),
      ) +
      dot(38, 24.8, 6.4, GOLD),
  },
  groceries: {
    ground: 'amber',
    glyph:
      lift(fill('M36.6 25.6C35.2 17 40.4 11.4 49 11.2C49.8 20 45 25.6 36.6 25.6Z', '#5FB56A') + dot(26.6, 20.6, 7.4, '#D9533F')) +
      lift(
        fill('M12.6 25.4H51.4A2.6 2.6 0 0 1 54 28.4L53.2 33H10.8L10 28.4A2.6 2.6 0 0 1 12.6 25.4Z', IVORY) +
          fill('M13 34.6H51L48 49.6A3.6 3.6 0 0 1 44.4 52.6H19.6A3.6 3.6 0 0 1 16 49.6Z', IVORY),
      ) +
      stroke('M24 39.4V47.4M32 39.4V47.4M40 39.4V47.4', '#CD862C', 3),
  },
  extra_account: {
    ground: 'plum',
    glyph:
      fill('M11 25.6A5.6 5.6 0 0 1 16.6 20H42.8A3.6 3.6 0 0 1 46.4 23.6V28H11Z', '#B79BEE') +
      lift(box(11, 24, 41, 28, 5.6, IVORY)) +
      box(38.6, 33.4, 13.4, 9.6, 4, '#D9CCF3') +
      dot(44, 38.2, 2.2, DEEP) +
      lift(dot(46, 17.4, 9, GOLD)) +
      stroke('M46 13.2V21.6M41.8 17.4H50.2', '#FFFFFF', 2.8),
  },
  portfolio: {
    ground: 'violet',
    glyph:
      lift(fill('M29.8 16.6V34.2H47.4A17.6 17.6 0 1 1 29.8 16.6Z', IVORY)) +
      lift(fill('M34.6 11.6A17.6 17.6 0 0 1 52.2 29.2H34.6Z', GOLD)) +
      stroke('M20.6 39.6L26.6 44.8L36.8 39.8', '#8B6BE6', 3),
  },
  installments: {
    ground: 'wine',
    glyph:
      lift([111, 201, 291].map((from) => stroke(ring(32, 32, 17, from, from + 48), '#FFF6EC', 8)).join('')) +
      lift(stroke(ring(32, 32, 17, 21, 69), '#EBC072', 8)) +
      dot(32, 32, 4.8, '#FFF6EC'),
  },
  tasks: {
    ground: 'forest',
    glyph:
      lift(box(14, 14, 36, 39, 6, IVORY)) +
      lift(box(23.6, 9.4, 16.8, 9.2, 4, GOLD)) +
      [27.4, 36, 44.6]
        .map(
          (y, row) =>
            stroke(`M19.8 ${y}L22.4 ${y + 2.4}L26.8 ${y - 2.6}`, row === 2 ? '#C9BDA7' : '#1E9A5B', 2.8) +
            stroke(`M32 ${y}H44`, row === 2 ? '#DDD3C0' : '#B9CDBF', 2.9),
        )
        .join(''),
  },
  jobs: {
    ground: 'navy',
    glyph:
      stroke('M24.4 21V18A4 4 0 0 1 28.4 14H35.6A4 4 0 0 1 39.6 18V21', '#CFC6B3', 3.6) +
      lift(box(10.5, 20.4, 43, 31, 5.6, IVORY)) +
      fill('M10.5 33C24 39.4 40 39.4 53.5 33V26A5.6 5.6 0 0 0 47.9 20.4H16.1A5.6 5.6 0 0 0 10.5 26Z', '#FFFFFF') +
      stroke('M10.5 33.4C24 39.8 40 39.8 53.5 33.4', '#C4B99F', 1.6) +
      lift(box(27.6, 32.6, 8.8, 8.4, 2.2, GOLD)),
  },
  study: {
    ground: 'violet',
    glyph:
      fill('M18.6 31V42.6C18.6 47.2 25 50.6 32 50.6C39 50.6 45.4 47.2 45.4 42.6V31L32 37.6Z', '#CFC1F4') +
      lift(fill('M32 12.6L57 25.4L32 38.2L7 25.4Z', IVORY)) +
      stroke('M51 28.6V41.4', '#EDC374', 2.9) +
      dot(51, 43.6, 3.4, GOLD),
  },
  freelance: {
    ground: 'graphite',
    glyph:
      lift(box(13, 14, 38, 27, 4.6, IVORY)) +
      box(17, 18, 30, 19, 2, DEEP) +
      lift(fill('M8.4 43.4H55.6V45.6A5 5 0 0 1 50.6 50.6H13.4A5 5 0 0 1 8.4 45.6Z', '#D9CFBB')) +
      box(27, 43.4, 10, 2.4, 1.2, '#A99E88') +
      lift(fill('M34.6 19.4L25.4 29.2H31L28.8 36.2L38.6 26.2H32.8Z', GOLD)),
  },
  projects: {
    ground: 'sand',
    glyph:
      lift(box(14, 30, 19, 21.5, 2, IVORY)) +
      windows([17.6, 25], [34, 41], 4.2, 4, '#C9A15C') +
      stroke('M43 52V14.5', DEEP, 4.2) +
      stroke('M22 17.4H54M43 11L30 17.4M43 11L52 17.4', DEEP, 2.7) +
      stroke('M26.4 18V24.6', '#8A6A34', 1.8) +
      lift(box(21.6, 24.2, 9.6, 5.4, 1.4, GOLD)) +
      lift(box(48.4, 18.6, 6, 6.4, 1.4, '#8A5A1C')) +
      stroke('M10 52.4H54', DEEP, 3),
  },
  credit: {
    ground: 'violet',
    glyph:
      stroke(ring(32, 37, 18.4, -112, 112), '#C9BBFA', 6.4) +
      stroke(ring(32, 37, 18.4, -112, 56), GOLD, 6.4) +
      lift(stroke('M32 37.4L42.4 27.2', IVORY, 3.8) + dot(32, 37.4, 4.6, IVORY)) +
      dot(32, 37.4, 1.7, DEEP) +
      box(22.6, 48.4, 18.8, 4.6, 2.3, IVORY),
  },
  trader_tools: {
    ground: 'forest',
    glyph:
      lift(box(15.4, 11, 30, 42, 5, IVORY)) +
      box(19.6, 15.4, 21.6, 9.4, 2, DEEP) +
      stroke('M32.4 20.1H37.4', '#8FE0B4', 2.4) +
      [30.6, 38, 45.4]
        .map((y, row) => [23, 30.4, 37.8].map((x, column) => box(x - 2.8, y - 2.5, 5.6, 5, 1.5, row === 2 && column === 2 ? '#1E9A5B' : '#C5D6CB')).join(''))
        .join('') +
      lift(dot(46.6, 44.6, 8.6, GOLD)) +
      stroke('M43 47.8L50.2 41.4', '#7A4C0C', 2.1) +
      dot(43.6, 42, 1.6, '#7A4C0C') +
      dot(49.6, 47.2, 1.6, '#7A4C0C'),
  },
  notes: {
    ground: 'amber',
    glyph:
      lift(fill('M16 13.5H48A2.6 2.6 0 0 1 50.6 16.1V38.4L38.6 51H16A2.6 2.6 0 0 1 13.4 48.4V16.1A2.6 2.6 0 0 1 16 13.5Z', IVORY)) +
      fill('M50.6 38.4H41.2A2.6 2.6 0 0 0 38.6 41V51Z', '#DCC79C') +
      stroke('M20 22.4H44M20 29.4H44M20 36.4H33', '#D9BE8B', 2.7) +
      lift(`<g transform="translate(44.6 44) rotate(38)">${box(-2.7, -17, 5.4, 22, 1.4, '#0B5A46')}${fill('M-2.7 5H2.7L0 11Z', '#F3E3C8')}${box(-2.7, -19.6, 5.4, 3.8, 1.4, '#BFD8CC')}</g>`),
  },
  games: {
    ground: 'cyan',
    glyph:
      lift(fill('M21 21H43C51 21 56 29 56 39.4C56 45.6 52.8 49 48.8 49C44.6 49 42.6 43.4 38.6 43.4H25.4C21.4 43.4 19.4 49 15.2 49C11.2 49 8 45.6 8 39.4C8 29 13 21 21 21Z', IVORY)) +
      stroke('M22 27.4V37.4M17 32.4H27', DEEP, 3.5) +
      dot(42, 28.6, 2.8, GOLD) +
      dot(47, 33, 2.8, '#33CBE3') +
      dot(42, 37.2, 2.8, DEEP) +
      dot(37, 33, 2.8, '#0FA3C2') +
      stroke('M32 21V16.6C32 13.6 34 12.6 37 12.6', '#D6F5FA', 2.6),
  },
  auctions: {
    ground: 'wine',
    glyph:
      lift(box(12.4, 45.4, 27, 6.6, 3.3, GOLD)) +
      box(16.4, 41, 19, 4.4, 1.6, '#F3E3C8') +
      lift(
        `<g transform="translate(33.4 25.4) rotate(-45)">${box(-3, 5, 6, 25, 3, '#E0C9A2')}${box(-13.4, -9, 26.8, 15, 2.6, IVORY)}${box(-16.6, -10.6, 5.6, 18.2, 2.4, GOLD)}${box(11, -10.6, 5.6, 18.2, 2.4, GOLD)}</g>`,
      ),
  },
  garage: {
    ground: 'graphite',
    glyph:
      box(15.4, 42, 8.4, 9.4, 2.6, '#1A2424') +
      box(40.2, 42, 8.4, 9.4, 2.6, '#1A2424') +
      lift(
        fill('M20.6 15H43.4A5 5 0 0 1 48.1 18.4L51.6 28.6H12.4L15.9 18.4A5 5 0 0 1 20.6 15Z', IVORY) +
          fill('M13.4 27H50.6A4.4 4.4 0 0 1 55 31.4V43.6A2.6 2.6 0 0 1 52.4 46.2H11.6A2.6 2.6 0 0 1 9 43.6V31.4A4.4 4.4 0 0 1 13.4 27Z', '#FFFFFF'),
      ) +
      fill('M21.4 18.8H42.6A2 2 0 0 1 44.5 20.1L46.9 27H17.1L19.5 20.1A2 2 0 0 1 21.4 18.8Z', DEEP) +
      dot(17.4, 35.2, 3.7, GOLD) +
      dot(46.6, 35.2, 3.7, GOLD) +
      stroke('M26 34H38M26 38.6H38', '#A9B8B5', 2.4),
  },
  government: {
    ground: 'sand',
    glyph:
      lift(fill('M32 10.4L54 22.6V26.4H10V22.6Z', '#0A5F4B')) +
      dot(32, 19.6, 2.9, GOLD) +
      lift([15.4, 24.6, 33.8, 43].map((x) => box(x, 29, 5.6, 16.4, 1.3, '#12806A')).join('')) +
      lift(box(11.4, 46.6, 41.2, 5.6, 1.8, '#0A5F4B')) +
      stroke('M12 28H52', '#C48B33', 1.8),
  },
  courts: {
    ground: 'navy',
    glyph:
      lift(stroke('M32 13V50M22 51H42', '#FFFBF3', 3.6) + stroke('M14.6 19.4C22 22.4 42 22.4 49.4 19.4', '#EDC374', 3.4)) +
      dot(32, 13, 3.6, GOLD) +
      stroke('M15.4 20.4L9.6 35.4M15.4 20.4L21.2 35.4M48.6 20.4L42.8 35.4M48.6 20.4L54.4 35.4', '#8FB1D6', 1.9) +
      lift(fill('M7.6 35H23.2A7.8 7.8 0 0 1 7.6 35Z', IVORY) + fill('M40.8 35H56.4A7.8 7.8 0 0 1 40.8 35Z', IVORY)),
  },
  contests: {
    ground: 'amber',
    glyph:
      stroke('M20 18.6H12.6C12.6 27.6 16.4 31.6 23 32.4M44 18.6H51.4C51.4 27.6 47.6 31.6 41 32.4', '#FFF3DC', 3.4) +
      lift(fill('M19 12.4H45V25C45 34 40 39.4 32 39.4C24 39.4 19 34 19 25Z', IVORY)) +
      box(29.4, 38.6, 5.2, 7, 1, '#F1E2C4') +
      lift(box(21.4, 45, 21.2, 7, 2.6, DEEP)) +
      fill('M32 17.6L34.3 22.4L39.5 23.1L35.7 26.7L36.6 31.9L32 29.4L27.4 31.9L28.3 26.7L24.5 23.1L29.7 22.4Z', GOLD),
  },
  leaders: {
    ground: 'violet',
    glyph:
      lift(box(9.6, 36, 14.4, 16, 2.4, '#D5C8F8')) +
      lift(box(40, 40.4, 14.4, 11.6, 2.4, '#BFAEF2')) +
      lift(box(23.4, 28, 17.2, 24, 2.6, IVORY)) +
      stroke('M30.2 36.4L32.6 34.8V44.4', DEEP, 2.7) +
      lift(fill('M22.4 13.4L27.4 17.2L32 10.4L36.6 17.2L41.6 13.4L39.8 24.4H24.2Z', GOLD)),
  },
  community: {
    ground: 'azure',
    glyph:
      dot(17.4, 24.4, 5.4, '#A9D6FB') +
      fill('M7.4 43.4C7.4 36.4 11.6 32.4 17.4 32.4C23.2 32.4 27.4 36.4 27.4 43.4Z', '#A9D6FB') +
      dot(46.6, 24.4, 5.4, '#A9D6FB') +
      fill('M36.6 43.4C36.6 36.4 40.8 32.4 46.6 32.4C52.4 32.4 56.6 36.4 56.6 43.4Z', '#A9D6FB') +
      lift(dot(32, 21.6, 7.4, IVORY) + fill('M18.6 49.4C18.6 39 24 33 32 33C40 33 45.4 39 45.4 49.4Z', IVORY)) +
      fill('M27.4 34H36.6L32 40.6Z', GOLD),
  },
  messages: {
    ground: 'teal',
    glyph:
      lift(fill('M28 24.6H48.4A5.6 5.6 0 0 1 54 30.2V41A5.6 5.6 0 0 1 48.4 46.6V53L41.6 46.6H28Z', '#9AD5CF')) +
      lift(fill('M15.6 12.6H41.4A5.6 5.6 0 0 1 47 18.2V32.4A5.6 5.6 0 0 1 41.4 38H24.4L16.4 45V38H15.6A5.6 5.6 0 0 1 10 32.4V18.2A5.6 5.6 0 0 1 15.6 12.6Z', IVORY)) +
      dot(20.4, 25.4, 2.7, DEEP) +
      dot(28.6, 25.4, 2.7, GOLD) +
      dot(36.8, 25.4, 2.7, DEEP),
  },
  clubs: {
    ground: 'forest',
    glyph:
      lift(fill('M32 9.6L51 15.8V31C51 42 43.4 49.6 32 54.4C20.6 49.6 13 42 13 31V15.8Z', IVORY)) +
      fill('M32 13.4L47.4 18.4V31C47.4 40 41.4 46.4 32 50.6Z', '#DDEFE3') +
      lift(dot(32, 30.6, 10.4, GOLD)) +
      fill('M32 24.6L37.6 28.7L35.5 35.3H28.5L26.4 28.7Z', DEEP) +
      stroke('M32 24.6V20.4M37.6 28.7L41.7 27.4M35.5 35.3L38 38.7M28.5 35.3L26 38.7M26.4 28.7L22.3 27.4', DEEP, 1.9),
  },
  membership: {
    ground: 'midnight',
    glyph:
      lift(fill('M21 15H43L54 27.6L32 53L10 27.6Z', '#EFE7D8')) +
      fill('M21 15H43L54 27.6H10Z', '#FFFFFF') +
      fill('M24.4 27.6H39.6L32 53Z', GOLD) +
      fill('M24.4 27.6L32 15L39.6 27.6Z', '#F6D793') +
      stroke('M10 27.6H54M21 15L24.4 27.6L32 53L39.6 27.6L43 15', '#B07A28', 1.2, ' opacity="0.55"'),
  },
  store: {
    ground: 'plum',
    glyph:
      stroke('M23.6 25V19.6A8.4 8.4 0 0 1 40.4 19.6V25', '#D9C8F5', 3.4) +
      lift(fill('M15.4 22.6H48.6L52 51A3.4 3.4 0 0 1 48.6 54.8H15.4A3.4 3.4 0 0 1 12 51Z', IVORY)) +
      fill('M25.6 32H38.4L43.4 38.2L32 49.4L20.6 38.2Z', GOLD) +
      fill('M25.6 32H38.4L43.4 38.2H20.6Z', '#F3D08A') +
      stroke('M20.6 38.2H43.4M27.8 38.2L32 49.4L36.2 38.2', '#A8741F', 1.3, ' opacity="0.6"'),
  },
  transactions: {
    ground: 'paper',
    glyph:
      lift(
        fill('M15.5 14A3.5 3.5 0 0 1 19 10.5H45A3.5 3.5 0 0 1 48.5 14V54L43 50.2L37.5 54L32 50.2L26.5 54L21 50.2L15.5 54Z', MAIN),
      ) +
      stroke('M22 20.6H34.6M22 28.2H30.4M22 35.8H33.4', '#FFFFFF', 2.8, ' opacity="0.62"') +
      stroke('M40.8 20.6H42M39 28.2H42M40.8 35.8H42', '#FFFFFF', 2.8) +
      stroke('M22 43.2H42', '#EDC374', 2.9),
  },
  notifications: {
    ground: 'amber',
    glyph:
      lift(
        fill('M26 48.4H38A6 6 0 0 1 26 48.4Z', '#7A4709') +
          fill(
            'M32 10.6A3.5 3.5 0 0 1 35.5 14.1V15C42.2 16.6 46.6 22.4 46.6 29.6V37.8L50.8 43.4A2.5 2.5 0 0 1 48.8 47.2H15.2A2.5 2.5 0 0 1 13.2 43.4L17.4 37.8V29.6C17.4 22.4 21.8 16.6 28.5 15V14.1A3.5 3.5 0 0 1 32 10.6Z',
            IVORY,
          ),
      ) + stroke('M23.4 30.4C23.4 25.6 26 22.4 29.6 21.2', '#D9BE8C', 2.6),
  },
  settings: {
    ground: 'graphite',
    glyph:
      stroke('M12.5 20H51.5M12.5 32H51.5M12.5 44H51.5', '#A9B8B5', 3.6) +
      lift(dot(40, 20, 6.4, IVORY) + dot(22.6, 32, 6.4, GOLD) + dot(37, 44, 6.4, IVORY)) +
      dot(40, 20, 2.3, DEEP) +
      dot(22.6, 32, 2.3, '#7A4C0C') +
      dot(37, 44, 2.3, DEEP),
  },
};

const PAPER: Readonly<Record<Mode, Ground>> = {
  light: ['#FFFFFF', '#FCFAF6', '#F1EBDF', '#04402F'],
  night: ['#2B403B', '#1C2E2A', '#111F1C', '#0B1916'],
};
const MODE = {
  light: { main: ['#128A6C', '#064B3B'], mainDeep: '#04402F', ring: '#6E2236', edge: '#E3DCCF' },
  night: { main: ['#3CC79C', '#128262'], mainDeep: '#0C5D47', ring: '#EBC9CF', edge: '#34504A' },
} as const;

const linear = (id: string, from: string, to: string) =>
  `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient>`;

export function appIcon(id: ModuleId, size: number, mode: Mode = 'light'): string {
  const { ground, glyph } = APP_ICONS[id];
  const paper = ground === 'paper';
  const [top, middle, bottom, deep] = paper ? PAPER[mode] : GROUNDS[ground];
  const look = MODE[mode];
  const pale = paper ? mode === 'light' : ground === 'sand' || ground === 'mint';
  const defs = [
    `<linearGradient id="ground" x1="0.1" y1="0" x2="0.75" y2="1"><stop offset="0" stop-color="${top}"/><stop offset="0.52" stop-color="${middle}"/><stop offset="1" stop-color="${bottom}"/></linearGradient>`,
    linear('ivory', '#FFFFFF', '#EBE2D0'),
    linear('gold', '#F6D793', '#C48B33'),
    linear('main', look.main[0], look.main[1]),
    linear('bag', '#0F7A6C', '#07493F'),
    linear('tower', '#1D7ACB', '#0B4A8C'),
    linear('heart', '#2CC7BC', '#0D8C88'),
    linear('sky', '#3FA5F0', '#1569BC'),
    linear('coffee', '#6B4122', '#2E1A0C'),
    linear('rose', '#D0637A', '#93344A'),
    `<filter id="shade" filterUnits="userSpaceOnUse" x="0" y="0" width="64" height="66"><feGaussianBlur in="SourceAlpha" stdDeviation="1.1"/><feOffset dy="1.3" result="soft"/><feFlood flood-color="#02110D" flood-opacity="${pale ? 0.2 : 0.34}"/><feComposite in2="soft" operator="in"/><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter>`,
    `<clipPath id="shape"><path d="${SQUIRCLE}"/></clipPath>`,
  ].join('');
  const line = pale ? '#8A6A34' : '#FFFFFF';
  const dunes = [
    'M-2 50C12 43 22 45 34 50C46 55 56 53 66 47',
    'M-2 55C12 48 24 51 36 55.4C47 59.4 57 57.4 66 52',
    'M-2 60C14 53.4 26 57 38 60.6C49 63.8 58 62 66 57',
  ]
    .map((d) => stroke(d, line, 0.7, ` opacity="${pale ? 0.16 : 0.13}"`))
    .join('');
  // حافة خفيفة تفصل الأيقونة عن خلفية الشاشة في المظهرين.
  const edge = paper
    ? `<path d="${SQUIRCLE}" transform="translate(0.45 0.45) scale(0.986)" fill="none" stroke="${look.edge}" stroke-width="0.9"/>`
    : `<path d="${SQUIRCLE}" transform="translate(0.4 0.4) scale(0.9875)" fill="none" stroke="#FFFFFF" stroke-opacity="${mode === 'night' ? 0.16 : 0.1}" stroke-width="0.8"/>`;
  const art = glyph
    .replaceAll('var(--deep)', deep)
    .replaceAll('var(--mainDeep)', look.mainDeep)
    .replaceAll('var(--ring)', look.ring);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 64 64"><defs>${defs}</defs><g clip-path="url(#shape)"><rect width="64" height="64" fill="url(#ground)"/>${dunes}${art}</g>${edge}</svg>`;
}
