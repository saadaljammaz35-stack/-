/**
 * أفق الرياض المحفور لبطاقة البنك وشريط التحويل.
 * إحداثيات الرسم = بكسلات البطاقة المرجعية مكبرة ثلاث مرات، ليسهل قياسها على المرجع.
 */
import { LOGO_ACCENT, LOGO_BODY } from '../../packages/ui/src/logo.ts';
import { cubic, Drawing, polygon, polyline, random, spline, type Point } from './svg.ts';

const EDGE = '#CDE9D7';
const MID = '#6BB397';
const SOFT = '#3E8E74';
const DEEP = '#0A4637';

/** فروق ترتيب المدينة بين البطاقة الكاملة والشريط القصير. */
interface Arrangement {
  readonly left: number;
  readonly leftUp: number;
  readonly rightUp: number;
  /** نسبة الارتفاع للعرض في الشريط، لتبقى كرة الفيصلية دائرة. */
  readonly squash: number;
}
const FULL: Arrangement = { left: 0, leftUp: 0, rightUp: 0, squash: 1 };

function kingdomTower(art: Drawing) {
  const outer = [
    ...cubic([489, 47], [505, 150], [545, 330], [600, 373]),
    ...cubic([600, 373], [645, 373], [672, 200], [686, 60]).slice(1),
  ];
  const inner = [
    ...cubic([505, 88], [520, 180], [553, 318], [591, 332]),
    ...cubic([591, 332], [630, 332], [652, 200], [664, 98]).slice(1),
  ];
  const openingTop = cubic([664, 98], [612, 84], [556, 80], [505, 88]).slice(1);
  const opening = [...inner, ...openingTop];
  const front: Point[] = [[487, 45], [686, 58], [687, 760], [487, 772]];

  art.path(polygon([[465, 50], [487, 45], [487, 772], [470, 766]]), { fill: '#1B5F4C' });
  for (const x of [470, 475.5, 481]) art.line([x, 54], [x + 2, 766], { stroke: EDGE, 'stroke-width': 1.6, opacity: 0.5 });

  art.path(polygon(front) + polygon(opening), {
    'fill-rule': 'evenodd',
    fill: art.gradient([487, 0], [687, 0], [[0, '#2C7A62'], [0.2, '#1E6852'], [0.45, '#0E4F3E'], [0.68, '#08402F'], [0.84, '#0B4A39'], [1, '#17604B']]),
  });

  const body = `${polygon(front)}${polygon([...outer, [686, 58], [487, 45]])}`;
  const tone = art.gradient([487, 0], [687, 0], [[0, EDGE, 0.62], [0.35, MID, 0.5], [0.62, SOFT, 0.5], [0.8, SOFT, 0.55], [1, EDGE, 0.42]]);
  art.group({ 'clip-path': art.clip(body, 'evenodd') }, () => {
    for (let y = 66; y < 772; y += 8.3) art.line([487, y], [687, y + 1.2], { stroke: tone, 'stroke-width': 2 });
    for (let x = 495; x < 640; x += 7.4) {
      art.line([x, 60], [x, 772], { stroke: x < 560 ? MID : SOFT, 'stroke-width': 1.7, opacity: x < 560 ? 0.62 : 0.42 });
    }
    for (let x = 640; x < 684; x += 7.4) {
      art.line([x, 60], [x, 772], { stroke: MID, 'stroke-width': 2.4, 'stroke-dasharray': '5 3.3', opacity: 0.5 });
    }
  });

  // حافة الفتحة: خطوط موازية بين المنحنيين كما في الحفر الأصلي.
  art.path(polygon(outer.concat([[686, 58], [487, 45]])) + polygon(opening), {
    'fill-rule': 'evenodd',
    fill: art.gradient([487, 0], [687, 0], [[0, '#2F7D65'], [0.55, '#3D8C73'], [1, '#6FB79C']]),
  });
  for (let ring = 1; ring < 7; ring += 1) {
    const share = ring / 7;
    art.path(
      polyline(outer.map(([x, y], index) => {
        const [ix, iy] = inner[index]!;
        return [x + (ix - x) * share, y + (iy - y) * share];
      })),
      { stroke: ring > 3 ? EDGE : DEEP, 'stroke-width': 1.7, opacity: ring > 3 ? 0.6 : 0.55 },
    );
  }
  for (const [y, bend] of [[66, 6], [73, 7], [80, 8]] as const) {
    art.path(`M508 ${y}Q590 ${y - bend} 662 ${y + 11}`, { stroke: EDGE, 'stroke-width': 1.8, opacity: 0.55 });
  }
  art.path(polyline(outer), { stroke: EDGE, 'stroke-width': 3.6 });
  art.path(polygon(opening), { stroke: EDGE, 'stroke-width': 3.2, 'stroke-linejoin': 'round' });
  art.path(polyline([[469, 766], [465, 50], [487, 45], [686, 58], [687, 760]]), { stroke: EDGE, 'stroke-width': 3.4, 'stroke-linejoin': 'round' });
  art.line([487, 45], [487, 772], { stroke: EDGE, 'stroke-width': 3 });
}

function faisaliahTower(art: Drawing, squash: number) {
  const left = spline([[105, 845], [200, 826.5], [272, 814], [370, 799.5], [425, 793], [553, 777], [757, 750], [800, 745]]);
  const middle = spline([[105, 845], [200, 852], [370, 861], [553, 870], [765, 878.5], [800, 880]]);
  const right = spline([[105, 845], [200, 871], [260, 884], [390, 907], [560, 933], [800, 953.5]]);
  const levels = (edge: (y: number) => number, from: number, to: number): Point[] => {
    const points: Point[] = [];
    for (let y = from; y <= to; y += 20) points.push([edge(y), y]);
    points.push([edge(to), to]);
    return points;
  };
  const front = [...levels(left, 105, 757), ...levels(middle, 105, 790).reverse()];
  const side = [...levels(middle, 105, 798), ...levels(right, 105, 798).reverse()];

  art.path(polygon(side), { fill: '#0B4A3A' });
  art.path(polygon(front), { fill: art.gradient([0, 105], [0, 760], [[0, '#2F7F66'], [0.4, '#1B614D'], [1, '#175A47']]) });

  const frontLine = (y: number, width: number, opacity: number) =>
    art.line([left(y), y], [middle(y), y], { stroke: EDGE, 'stroke-width': width, opacity });
  const sideLine = (y: number, width: number, opacity: number) =>
    art.line([middle(y), y], [right(y), y - 2], { stroke: MID, 'stroke-width': width, opacity });

  for (let y = 150; y < 200; y += 9) frontLine(y, 1.6, 0.4);
  for (const y of [204, 221, 238, 255, 272]) {
    frontLine(y, 3.4, 0.85);
    sideLine(y, 2, 0.5);
    art.circle(840, y + 8, 3, { fill: EDGE, opacity: 0.8 });
  }
  // الكرة
  art.group({ transform: `translate(847 331) scale(1 ${1 / squash}) translate(-847 -331)` }, () => {
    art.circle(847, 331, 36, { fill: DEEP });
    art.circle(847, 331, 33, { fill: art.gradient([815, 300], [880, 360], [[0, '#7DBFA5'], [0.5, '#4C9C81'], [1, '#1A5F4B']]) });
    for (const offset of [-24, -16, -8, 0, 8, 16, 24]) {
      const reach = Math.sqrt(33 ** 2 - offset ** 2);
      art.line([847 - reach, 331 + offset], [847 + reach, 331 + offset], { stroke: DEEP, 'stroke-width': 1.3, opacity: 0.55 });
    }
    for (const curve of [-20, -8, 8, 20]) {
      art.path(`M847 298Q${847 + curve * 2} 331 847 364`, { stroke: DEEP, 'stroke-width': 1.2, opacity: 0.45 });
    }
    art.circle(847, 331, 33, { fill: 'none', stroke: EDGE, 'stroke-width': 2.6 });
  });

  // الحزام تحت الكرة
  art.path(polygon([[left(371), 371], [middle(371), 371], [middle(396), 396], [left(396), 396]]), { fill: '#6DB297', opacity: 0.75 });
  art.path(polygon([[middle(371), 371], [right(371), 371], [right(396), 396], [middle(396), 396]]), { fill: '#3A8069', opacity: 0.7 });
  for (let y = 374; y < 396; y += 5) frontLine(y, 1.3, 0.75);

  for (let y = 438; y < 545; y += 14.6) {
    frontLine(y, 4, 0.9);
    sideLine(y, 2, 0.45);
  }
  for (let y = 592; y < 704; y += 15) {
    frontLine(y, 4.2, 0.9);
    sideLine(y, 2, 0.4);
  }
  for (const [top, foot] of [[403, 425], [556, 579], [711, 737]] as const) {
    const peak = (left(top) + middle(top)) / 2 + 1;
    const sidePeak = (middle(top) + right(top)) / 2;
    art.path(polyline([[left(foot) + 3, foot], [peak, top], [middle(foot) - 3, foot]]), { stroke: EDGE, 'stroke-width': 3.6 });
    art.path(polyline([[middle(foot) + 3, foot], [sidePeak, top + 2], [right(foot) - 3, foot]]), { stroke: MID, 'stroke-width': 2.4, opacity: 0.75 });
    frontLine(foot, 3, 0.9);
    sideLine(foot, 2, 0.6);
  }
  frontLine(552, 3.4, 0.95);
  frontLine(757, 3.4, 0.95);

  const edge = { stroke: EDGE, 'stroke-width': 3.6, 'stroke-linejoin': 'round' } as const;
  art.path(polyline(levels(left, 105, 757)), edge);
  art.path(polyline(levels(middle, 105, 796)), edge);
  art.path(polyline(levels(right, 105, 797)), { ...edge, 'stroke-width': 3 });
  art.path(polygon([[843.4, 110], [845, 34], [847, 110]]), { fill: EDGE });
}

interface Building {
  readonly x: number;
  readonly corner: number;
  readonly end: number;
  readonly top: number;
  readonly base: number;
  readonly face?: 'windows' | 'stripes' | 'bands' | 'plain';
  readonly side?: 'stripes' | 'windows' | 'plain';
  readonly cap?: number;
  readonly tone?: number;
}

function building(art: Drawing, spec: Building, next: () => number) {
  const { x, corner, end, top, base, face = 'windows', side = 'stripes', cap = 0, tone = 1 } = spec;
  const rise = Math.min(6, (end - x) * 0.07);
  const front = polygon([[x, top + rise], [corner, top], [corner, base], [x, base]]);
  const flank = polygon([[corner, top], [end, top + rise * 0.7], [end, base], [corner, base]]);
  art.path(front, { fill: '#175946', opacity: 0.95 });
  art.path(flank, { fill: '#0B4435' });

  art.group({ 'clip-path': art.clip(front), opacity: tone }, () => {
    if (face === 'windows') {
      for (let row = top + rise + cap + 9; row < base - 4; row += 9) {
        for (let column = x + 6; column < corner - 4; column += 7.5) {
          if (next() > 0.2) art.rect(column, row, 3.8, 4.6, { fill: next() > 0.55 ? EDGE : MID, opacity: 0.75 });
        }
      }
    } else if (face === 'stripes') {
      for (let column = x + 5; column < corner; column += 6.4) {
        art.line([column, top + rise + cap], [column, base], { stroke: MID, 'stroke-width': 2, opacity: 0.8 });
      }
    } else if (face === 'bands') {
      for (let row = top + rise + 11; row < base; row += 11) art.line([x, row], [corner, row], { stroke: MID, 'stroke-width': 2.2, opacity: 0.75 });
    }
  });
  art.group({ 'clip-path': art.clip(flank), opacity: tone }, () => {
    if (side === 'stripes') {
      for (let column = corner + 5; column < end; column += 6.8) {
        art.line([column, top + cap], [column, base], { stroke: SOFT, 'stroke-width': 2.4, opacity: 0.8 });
      }
    } else if (side === 'windows') {
      for (let row = top + cap + 10; row < base - 4; row += 9) {
        for (let column = corner + 5; column < end - 4; column += 8) {
          if (next() > 0.35) art.rect(column, row, 4, 4, { fill: SOFT, opacity: 0.85 });
        }
      }
    }
  });
  if (cap > 0) {
    art.path(polyline([[x, top + rise + cap], [corner, top + cap], [end, top + rise * 0.7 + cap]]), { stroke: EDGE, 'stroke-width': 2.4, opacity: 0.8 * tone });
  }
  art.path(polyline([[x, base], [x, top + rise], [corner, top], [end, top + rise * 0.7], [end, base]]), { stroke: EDGE, 'stroke-width': 2.8, 'stroke-linejoin': 'round', opacity: 0.92 * tone });
  art.line([corner, top], [corner, base], { stroke: EDGE, 'stroke-width': 2.4, opacity: 0.8 * tone });
}

function sun(art: Drawing, cx: number, cy: number, r: number) {
  art.circle(cx, cy, r, { fill: art.gradient([cx, cy - r], [cx, cy + r], [[0, '#DDB158'], [0.35, '#CFA24A'], [1, '#BD8F3B']]) });
  art.group({ 'clip-path': art.clip(circlePath(cx, cy, r)) }, () => {
    let y = cy - r * 0.42;
    let gap = r * 0.115;
    let width = r * 0.018;
    while (y < cy + r) {
      art.path(`M${cx - r} ${y}Q${cx} ${y + r * 0.03} ${cx + r} ${y}`, { stroke: '#5E6B33', 'stroke-width': width, opacity: 0.8 });
      y += gap;
      gap = Math.max(r * 0.085, gap * 0.985);
      width = Math.min(r * 0.045, width * 1.09);
    }
  });
  art.circle(cx, cy, r - 1, { fill: 'none', stroke: '#E2B65C', 'stroke-width': r * 0.025 });
}

const circlePath = (cx: number, cy: number, r: number) =>
  `M${cx - r} ${cy}A${r} ${r} 0 1 0 ${cx + r} ${cy}A${r} ${r} 0 1 0 ${cx - r} ${cy}Z`;

interface Family {
  readonly crest: (x: number) => number;
  readonly from: number;
  readonly to: number;
  readonly offsets: readonly number[];
  readonly spread: (x: number) => number;
  readonly floor: number;
}

function dunes(art: Drawing, family: Family, hidden: ((x: number) => number) | null, scale: number) {
  const xs: number[] = [];
  for (let x = family.from; x <= family.to; x += 12) xs.push(x);
  const crest = xs.map((x) => [x, family.crest(x)] as const);
  art.path(polygon([...crest, [family.to, family.floor], [family.from, family.floor]]), {
    fill: art.gradient([0, family.floor - 330 * scale], [0, family.floor], [[0, '#075040'], [0.55, '#05483A'], [1, '#033E32']]),
  });
  family.offsets.forEach((offset, index) => {
    const points = xs
      .map((x) => [x, family.crest(x) + offset * family.spread(x)] as const)
      .filter(([x, y]) => hidden === null || y < hidden(x) + 2);
    if (points.length < 2) return;
    const strong = index === 0;
    art.path(polyline(points), {
      stroke: strong ? '#C4E4CF' : index < 3 ? '#7DBB9F' : '#3F9478',
      'stroke-width': (strong ? 3.6 : 2.4) * Math.max(scale, 0.75),
      opacity: strong ? 0.92 : Math.max(0.28, 0.82 - index * 0.075),
    });
  });
}

function city(art: Drawing, place: Arrangement) {
  const next = random(1727);
  art.group({ transform: `translate(${place.left} ${-place.leftUp})` }, () => {
    building(art, { x: 49, corner: 60, end: 86, top: 700, base: 842, tone: 0.75 }, next);
    building(art, { x: 95, corner: 131, end: 190, top: 661, base: 842, cap: 9, face: 'bands' }, next);
    building(art, { x: 203, corner: 214, end: 237, top: 697, base: 842, tone: 0.7 }, next);
    building(art, { x: 242, corner: 263, end: 289, top: 579, base: 848, cap: 6, side: 'windows' }, next);
    building(art, { x: 417, corner: 438, end: 450, top: 599, base: 870, cap: 5 }, next);
    building(art, { x: 295, corner: 347, end: 408, top: 498, base: 860, cap: 15, face: 'stripes' }, next);
  });
  building(art, { x: 699, corner: 727, end: 739, top: 642, base: 850, cap: 5 }, next);
  kingdomTower(art);
  art.group({ transform: `translate(0 ${-place.rightUp})` }, () => {
    building(art, { x: 967, corner: 975, end: 990, top: 738, base: 900, tone: 0.75 }, next);
    building(art, { x: 1002, corner: 1028, end: 1077, top: 671, base: 900, cap: 7, side: 'windows' }, next);
    building(art, { x: 1087, corner: 1096, end: 1122, top: 705, base: 900, cap: 5 }, next);
    building(art, { x: 1148, corner: 1156, end: 1222, top: 760, base: 900, cap: 9, side: 'windows' }, next);
    building(art, { x: 1245, corner: 1252, end: 1275, top: 793, base: 900, tone: 0.8 }, next);
  });
  faisaliahTower(art, place.squash);
  building(art, { x: 541, corner: 553, end: 642, top: 691, base: 870, side: 'windows' }, next);
  building(art, { x: 515, corner: 592, end: 725, top: 732, base: 870, cap: 6, side: 'windows' }, next);
  building(art, { x: 945, corner: 960, end: 1061, top: 784, base: 900, side: 'windows', tone: 0.9 }, next);
  building(art, { x: 607, corner: 770, end: 866, top: 765, base: 900, cap: 8, face: 'windows', side: 'stripes' }, next);
  building(art, { x: 866, corner: 893, end: 926, top: 795, base: 900, side: 'windows' }, next);
  building(art, { x: 950, corner: 962, end: 1100, top: 808, base: 900, side: 'windows', tone: 0.9 }, next);
}

function background(art: Drawing, width: number, height: number) {
  art.rect(0, 0, width, height, {
    fill: art.gradient([0, 0], [0, height], [[0, '#014B3D'], [0.32, '#014237'], [0.68, '#013D32'], [1, '#013D31']]),
  });
}

function logo(art: Drawing, x: number, y: number, width: number) {
  const scale = width / 1146;
  art.group({ transform: `translate(${x} ${y}) scale(${scale}) translate(-196 -224)` }, () => {
    art.path(LOGO_BODY, { fill: '#FDF8F2', 'fill-rule': 'evenodd' });
    art.path(LOGO_ACCENT, { fill: '#E2B05C' });
  });
}

function chip(art: Drawing) {
  art.rect(135, 826, 195, 155, { rx: 17, fill: art.gradient([135, 826], [330, 981], [[0, '#EDC76B'], [0.55, '#DFB256'], [1, '#C99A42']]) });
  const cut = { stroke: '#0B4738', 'stroke-width': 3.6 } as const;
  art.line([233, 826], [233, 862], cut);
  art.line([233, 943], [233, 981], cut);
  for (const y of [866, 904, 943]) {
    art.line([135, y], [198, y], cut);
    art.line([270, y], [330, y], cut);
  }
  art.rect(198, 862, 72, 81, { ...cut, rx: 9, fill: '#E3B95D' });
}

function contactless(art: Drawing) {
  const wave = { stroke: '#FBFAF6', 'stroke-width': 7.6, 'stroke-linecap': 'round' } as const;
  art.path('M401 885Q413 902 401 920', wave);
  art.path('M422 873Q441 902 422 933', wave);
  art.path('M443 860Q470 902 443 945', wave);
  art.path('M464 848Q500 902 464 957', wave);
}

/** بطاقة البنك 813×473 كما في المرجع 04. */
export function bankCard(): { svg: string; width: number; height: number } {
  const art = new Drawing();
  const [width, height] = [813, 473];
  background(art, width, height);
  art.group({ transform: 'translate(-2 113) scale(0.333333)' }, () => {
    const crestOne = spline([[-10, 737], [120, 728], [250, 735], [380, 755], [500, 780], [620, 815], [740, 845], [860, 857], [1000, 849], [1150, 836], [1290, 833], [1435, 846], [1565, 868], [1660, 889], [1760, 916]]);
    const crestTwo = spline([[520, 1130], [640, 1080], [800, 1032], [900, 1000], [1000, 966], [1150, 925], [1250, 900], [1356, 883], [1465, 878], [1560, 885], [1625, 895], [1825, 935], [2035, 980], [2195, 990], [2335, 982], [2460, 965]]);
    sun(art, 283, 306, 100.5);
    city(art, FULL);
    dunes(art, {
      crest: crestOne, from: -10, to: 1740, floor: 1090,
      offsets: [0, 12, 25, 42, 66, 98, 138, 186, 242, 304],
      spread: spline([[0, 1], [260, 1.02], [520, 1.06], [760, 0.86], [900, 0.66], [1100, 0.52], [1300, 0.44], [1700, 0.3]]),
    }, (x) => (x < 640 ? 2000 : crestTwo(x)), 1);
    dunes(art, {
      crest: crestTwo, from: 520, to: 2460, floor: 1090,
      offsets: [0, 12, 27, 48, 78, 112, 158, 208],
      spread: spline([[520, 0.3], [800, 0.36], [1000, 0.5], [1185, 0.72], [1475, 1], [1825, 1.35], [2195, 1.7], [2460, 1.75]]),
    }, null, 1);
    chip(art);
    contactless(art);
  });
  logo(art, 37.5, 29.5, 151.5);
  return { svg: art.toString(width, height), width, height };
}

/** شريط الرصيد في شاشة التحويل 809×259 كما في المرجع 05. */
export function transferStrip(): { svg: string; width: number; height: number } {
  const art = new Drawing();
  const [width, height] = [809, 259];
  background(art, width, height);
  const scale = 0.635;
  art.group({ transform: 'translate(-2 -1) scale(0.333333)' }, () => {
    const crestOne = spline([[-20, 668], [100, 632], [240, 617], [400, 626], [500, 650], [600, 688], [680, 709], [760, 709], [900, 694], [1060, 682], [1179, 690], [1300, 702]]);
    const crestTwo = spline([[660, 810], [740, 782], [860, 741], [1000, 703], [1120, 688], [1179, 690], [1329, 705], [1509, 734], [1719, 750], [1899, 740], [2079, 714], [2209, 708], [2329, 717], [2450, 735]]);
    sun(art, 301, 394, 70);
    art.group({ transform: 'translate(171 227) scale(0.635 0.56)' }, () =>
      city(art, { left: -48, leftUp: 14, rightUp: 34, squash: 0.56 / 0.635 }));
    dunes(art, {
      crest: crestOne, from: -20, to: 1290, floor: 790,
      offsets: [0, 9, 20, 36, 56, 80, 108, 140],
      spread: spline([[0, 1], [300, 1.05], [600, 0.95], [800, 0.7], [1290, 0.4]]),
    }, (x) => (x < 740 ? 2000 : crestTwo(x)), scale);
    dunes(art, {
      crest: crestTwo, from: 660, to: 2450, floor: 790,
      offsets: [0, 10, 21, 36, 54, 74],
      spread: spline([[660, 0.35], [1000, 0.55], [1300, 1], [1700, 1.1], [2450, 1.1]]),
    }, null, scale);
  });
  logo(art, 38, 19, 113.5);
  return { svg: art.toString(width, height), width, height };
}
