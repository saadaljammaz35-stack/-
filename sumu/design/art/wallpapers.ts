/**
 * خلفيات جوال اللاعب: خمس رسومات أصلية من بيئة نجد.
 * نفس الرسم بنسختين: «deep» لشاشة القفل بلون عميق، و«light» شفافة خفيفة خلف تطبيقات الرئيسية فما تزاحم القراءة.
 */
import { WALLPAPERS, type Wallpaper } from '../../packages/contracts/src/phone.ts';
import { Drawing, polygon, polyline, random, spline, type Point } from './svg.ts';

export { WALLPAPERS };
export type WallpaperMode = 'deep' | 'light';
const [WIDTH, HEIGHT] = [900, 1950];

interface Tones {
  /** من الأعلى للأسفل، أو null لخلفية شفافة. */
  readonly sky: readonly [string, string, string] | null;
  /** الأبعد أولاً. */
  readonly layers: readonly [string, string, string];
  readonly gold: string;
  /** خفوت الرسم كله. */
  readonly strength: number;
}

const LIGHT: Tones = { sky: null, layers: ['#7FB59F', '#3E8E74', '#0B5A46'], gold: '#BE914A', strength: 0.13 };
const deep = (sky: readonly [string, string, string], layers: readonly [string, string, string]): Tones => ({
  sky,
  layers,
  gold: '#E2B05C',
  strength: 1,
});
const DEEP: Readonly<Record<Wallpaper, Tones>> = {
  riyadh: deep(['#0A3F4C', '#0D6A5B', '#D7A765'], ['#2F7F6B', '#0F574A', '#04332A']),
  dunes: deep(['#123B4F', '#8C5E3C', '#E3AE62'], ['#C98B48', '#8E5A2B', '#4A2C17']),
  palms: deep(['#0B4A44', '#2E8A6B', '#CFE0B0'], ['#4FA181', '#17664F', '#063A2D']),
  sadu: deep(['#5B1A2D', '#4A1526', '#2A0B15'], ['#A33E4F', '#D9C6A4', '#7A2437']),
  stars: deep(['#060F24', '#0D2747', '#1C4B68'], ['#1B4460', '#0E2C45', '#061627']),
};

/** حافة كثيب أو تل ناعمة إلى أسفل الشاشة. */
function hill(art: Drawing, points: readonly Point[], fill: string) {
  const height = spline(points);
  const edge: Point[] = [];
  for (let x = 0; x <= WIDTH; x += 12) edge.push([x, height(x)]);
  art.path(polygon([...edge, [WIDTH, HEIGHT], [0, HEIGHT]]), { fill });
}
const contour = (points: readonly Point[], drop: number): string => {
  const height = spline(points);
  const edge: Point[] = [];
  for (let x = 0; x <= WIDTH; x += 12) edge.push([x, height(x) + drop]);
  return polyline(edge);
};

function palm(art: Drawing, x: number, base: number, height: number, trunk: string, leaf: string) {
  const top = base - height;
  const lean = height * 0.05;
  art.path(`M${x} ${base}Q${x + lean * 2} ${base - height / 2} ${x + lean} ${top}`, {
    stroke: trunk, 'stroke-width': height * 0.045, 'stroke-linecap': 'round',
  });
  const size = height * 0.42;
  const crown: Point = [x + lean, top];
  for (const [dx, dy, bend] of [[-1, 0.42, -0.5], [1, 0.42, -0.5], [-0.98, -0.08, -0.62], [0.98, -0.08, -0.62], [-0.6, -0.55, -0.6], [0.6, -0.55, -0.6], [-0.62, 0.72, -0.2], [0.62, 0.72, -0.2]] as const) {
    const end: Point = [crown[0] + dx * size, crown[1] + dy * size];
    const middle: Point = [crown[0] + dx * size * 0.45, crown[1] + bend * size];
    art.path(
      `M${crown[0]} ${crown[1]}Q${middle[0]} ${middle[1]} ${end[0]} ${end[1]}Q${middle[0]} ${middle[1] + size * 0.26} ${crown[0]} ${crown[1]}Z`,
      { fill: leaf },
    );
  }
}

const DRAW: Readonly<Record<Wallpaper, (art: Drawing, tones: Tones) => void>> = {
  riyadh(art, { layers: [far, mid, near], gold }) {
    art.circle(610, 1180, 190, { fill: gold, opacity: 0.55 });
    const block = (x: number, width: number, top: number, fill: string) => art.rect(x, top, width, HEIGHT - top, { fill });
    for (const [x, width, top] of [[0, 90, 1420], [100, 70, 1350], [185, 95, 1450], [430, 80, 1390], [520, 60, 1460], [760, 70, 1370], [840, 60, 1440]] as const) block(x, width, top, far);
    // المملكة: برج بفتحة مقوسة في أعلاه.
    art.path('M286 1010H404L398 1700H292ZM303 1022C306 1130 326 1196 345 1196C364 1196 384 1130 387 1022Z', { fill: mid, 'fill-rule': 'evenodd' });
    // الفيصلية: هرم نحيل وكرته.
    art.path(polygon([[666, 1080], [736, 1700], [596, 1700]]), { fill: mid });
    art.circle(666, 1244, 21, { fill: gold });
    art.line([666, 1010], [666, 1084], { stroke: mid, 'stroke-width': 6, 'stroke-linecap': 'round' });
    for (const [x, width, top] of [[0, 120, 1560], [135, 88, 1500], [236, 70, 1590], [418, 104, 1540], [534, 60, 1600], [744, 92, 1520], [848, 52, 1580]] as const) block(x, width, top, near);
    const next = random(7);
    for (const [x, width, top] of [[0, 120, 1560], [135, 88, 1500], [418, 104, 1540], [744, 92, 1520]] as const) {
      for (let y = top + 24; y < 1800; y += 34) {
        for (let at = x + 14; at < x + width - 14; at += 24) if (next() > 0.55) art.rect(at, y, 9, 14, { fill: gold, opacity: 0.75 });
      }
    }
    hill(art, [[0, 1800], [240, 1770], [520, 1815], [900, 1780]], near);
  },
  dunes(art, { layers: [far, mid, near], gold }) {
    art.circle(250, 1020, 118, { fill: gold, opacity: 0.8 });
    const [one, two, three]: (readonly Point[])[] = [
      [[0, 1330], [220, 1240], [470, 1330], [700, 1260], [900, 1300]],
      [[0, 1520], [260, 1450], [560, 1540], [780, 1430], [900, 1470]],
      [[0, 1650], [300, 1740], [610, 1630], [900, 1720]],
    ];
    hill(art, one!, far);
    hill(art, two!, mid);
    hill(art, three!, near);
    for (const [line, count] of [[two!, 3], [three!, 5]] as const) {
      for (let i = 1; i <= count; i += 1) art.path(contour(line, i * 38), { stroke: gold, 'stroke-width': 3, opacity: 0.34 - i * 0.04 });
    }
  },
  palms(art, { layers: [far, mid, near], gold }) {
    art.circle(640, 1130, 140, { fill: gold, opacity: 0.6 });
    hill(art, [[0, 1500], [300, 1440], [620, 1510], [900, 1450]], far);
    for (const [x, base, height] of [[70, 1530, 250], [470, 1530, 230], [800, 1500, 270]] as const) palm(art, x, base, height, mid, mid);
    hill(art, [[0, 1640], [260, 1690], [600, 1620], [900, 1680]], mid);
    for (const [x, base, height] of [[190, 1780, 520], [320, 1760, 360], [700, 1770, 460]] as const) palm(art, x, base, height, near, near);
    hill(art, [[0, 1770], [340, 1800], [660, 1760], [900, 1800]], near);
  },
  sadu(art, { layers: [warm, pale, dark], gold }) {
    // شرائط السدو: مثلثات ومعينات بخيوط متوازية، بلا نسخ لقطعة معروفة.
    const band = (y: number, height: number, unit: number, draw: (x: number) => void) => {
      art.rect(0, y, WIDTH, height, { fill: warm, opacity: 0.35 });
      for (let x = 0; x < WIDTH; x += unit) draw(x);
      for (const edge of [y, y + height]) art.line([0, edge], [WIDTH, edge], { stroke: gold, 'stroke-width': 5, opacity: 0.85 });
    };
    const triangles = (y: number, height: number, unit: number) =>
      band(y, height, unit, (x) => {
        art.path(polygon([[x, y + height - 6], [x + unit / 2, y + 8], [x + unit, y + height - 6]]), { fill: pale, opacity: 0.85 });
        art.path(polygon([[x + unit * 0.26, y + height - 6], [x + unit / 2, y + height * 0.46], [x + unit * 0.74, y + height - 6]]), { fill: dark });
      });
    const diamonds = (y: number, height: number, unit: number) =>
      band(y, height, unit, (x) => {
        const [cx, cy] = [x + unit / 2, y + height / 2];
        const diamond = (size: number, fill: string, opacity = 1) =>
          art.path(polygon([[cx, cy - (height / 2 - 8) * size], [cx + (unit / 2) * size, cy], [cx, cy + (height / 2 - 8) * size], [cx - (unit / 2) * size, cy]]), { fill, opacity });
        diamond(1, pale, 0.85);
        diamond(0.66, dark);
        diamond(0.32, gold);
      });
    triangles(1080, 96, 75);
    diamonds(1230, 190, 150);
    triangles(1474, 96, 75);
    diamonds(1624, 130, 100);
    triangles(1808, 96, 75);
    for (const y of [1200, 1444, 1594, 1778, 1930]) art.line([0, y], [WIDTH, y], { stroke: pale, 'stroke-width': 7, opacity: 0.55, 'stroke-dasharray': '18 12' });
  },
  stars(art, { layers: [far, mid, near], gold }) {
    const next = random(42);
    for (let i = 0; i < 130; i += 1) {
      const y = 120 + next() * 1180;
      art.circle(next() * WIDTH, y, 1.6 + next() * 3.4, { fill: gold, opacity: 0.35 + next() * 0.6 });
    }
    // هلال
    art.path('M690 440A120 120 0 1 0 690 680A150 150 0 0 1 690 440Z', { fill: gold });
    // جال طويق: جروف مستوية القمة.
    art.path(polygon([[0, 1420], [150, 1400], [190, 1330], [420, 1320], [470, 1410], [640, 1400], [690, 1300], [900, 1290], [900, HEIGHT], [0, HEIGHT]]), { fill: far });
    art.path(polygon([[0, 1560], [80, 1550], [120, 1470], [330, 1465], [380, 1580], [560, 1590], [610, 1500], [820, 1490], [860, 1570], [900, 1575], [900, HEIGHT], [0, HEIGHT]]), { fill: mid });
    for (const y of [1500, 1530, 1560]) art.path(`M118 ${y}H336M606 ${y + 24}H826`, { stroke: far, 'stroke-width': 4, opacity: 0.8 });
    hill(art, [[0, 1700], [300, 1650], [640, 1730], [900, 1670]], near);
  },
};

export function wallpaper(id: Wallpaper, mode: WallpaperMode): string {
  const art = new Drawing();
  const tones = mode === 'deep' ? DEEP[id] : LIGHT;
  if (tones.sky !== null) {
    const [top, middle, bottom] = tones.sky;
    art.rect(0, 0, WIDTH, HEIGHT, { fill: art.gradient([0, 0], [0, HEIGHT * 0.86], [[0, top], [0.62, middle], [1, bottom]]) });
  }
  art.group({ opacity: tones.strength }, () => DRAW[id](art, tones));
  return art.toString(WIDTH, HEIGHT);
}
