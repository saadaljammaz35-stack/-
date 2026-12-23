/** رسم بطاقة الرئيسية المسطح: شمس كبيرة شاحبة خلف أفق الرياض. القياسات من المرجع 03 مكبرة مرتين. */
import { Drawing, polygon, polyline, random, type Point } from './svg.ts';

const DARK = '#17504A';
const HILL = '#0B3B37';

export function homeCard(): { svg: string; width: number; height: number } {
  const art = new Drawing();
  const [width, height] = [2154, 812];
  const next = random(99);
  art.rect(0, 0, width, height, {
    fill: art.gradient([0, 0], [1900, 620], [[0, '#2B7365'], [0.26, '#1F6156'], [0.55, '#154F48'], [1, '#113F3C']]),
  });

  const haze = (from: Point, to: Point) =>
    art.line(from, to, { stroke: '#D9CE93', 'stroke-width': 4, opacity: 0.6, 'stroke-linecap': 'round' });
  haze([12, 340], [175, 340]);
  haze([80, 317], [292, 317]);
  haze([176, 294], [292, 294]);
  art.group({ opacity: 0.55 }, () => {
    haze([727, 340], [946, 340]);
    haze([812, 357], [878, 357]);
    haze([800, 453], [1083, 453]);
  });

  art.circle(425, 471, 256, {
    fill: art.gradient([425, 215], [425, 640], [[0, '#EBD9A0'], [0.32, '#C6C191'], [0.62, '#8D9C7D', 0.92], [1, '#2F7366', 0.35]]),
  });
  haze([80, 317], [240, 317]);
  haze([176, 294], [282, 294]);

  const bird = (x: number, y: number, size: number) =>
    art.path(`M${x - size} ${y - size * 0.1}Q${x - size * 0.45} ${y - size * 0.32} ${x} ${y + size * 0.28}Q${x + size * 0.28} ${y - size * 0.5} ${x + size} ${y - size * 0.55}`, {
      stroke: '#D9CE93', 'stroke-width': 4, 'stroke-linecap': 'round', opacity: 0.75,
    });
  bird(612, 180, 23);
  bird(652, 240, 28);

  // مبانٍ خلفية فاتحة
  const back = { fill: '#3D8273' } as const;
  art.path(polygon([[57, 374], [68, 374], [68, 352], [91, 352], [91, 374], [102, 374], [102, 600], [57, 600]]), back);
  art.rect(143, 414, 11, 200, back);
  art.rect(686, 430, 52, 200, { fill: '#37796B' });
  art.rect(795, 488, 28, 200, { fill: '#33756A' });
  art.rect(823, 583, 16, 100, { fill: '#33756A' });
  art.rect(850, 460, 52, 200, { fill: '#33756A' });
  art.line([881, 408], [881, 462], { stroke: '#4C8B7B', 'stroke-width': 3.6 });
  art.rect(907, 590, 63, 100, { fill: '#2B6A5F' });
  art.rect(969, 657, 75, 40, { fill: '#2B6A5F' });
  art.rect(1048, 612, 45, 100, { fill: '#24615A' });
  art.rect(1090, 680, 83, 110, { fill: art.gradient([1090, 0], [1173, 0], [[0, '#225C55', 0.9], [1, '#225C55', 0.35]]) });

  // المملكة
  art.path(polygon([[298, 150], [410, 150], [430, 618], [264, 604]]), { fill: '#2C7163' });
  const face = polygon([[306, 172], [401, 172], [399, 604], [295, 604]]);
  art.path(face, { fill: art.gradient([0, 172], [0, 604], [[0, '#C3E0D1'], [0.45, '#8DBFAF'], [1, '#69A493']]) });
  art.group({ 'clip-path': art.clip(face) }, () => {
    for (let y = 254; y < 600; y += 22.7) {
      art.line([302, y], [399, y], { stroke: '#225E53', 'stroke-width': 6.4, 'stroke-dasharray': '11 6.6' });
    }
  });
  art.path('M301 156L407 156C404 214 392 262 372 296Q349 336 330 296C311 258 303 206 301 156Z', { fill: '#225C50', stroke: '#1E574C', 'stroke-width': 4 });
  art.path(polygon([[297, 150], [410, 148], [406, 158], [301, 158]]), { fill: '#CBE5D7' });
  art.path('M301 158C303 206 311 258 330 296', { stroke: '#357D6D', 'stroke-width': 5 });

  // الفيصلية
  art.path(polygon([[629, 294], [697, 645], [534, 645]]), { fill: '#3B8171' });
  const inner = polygon([[629, 318], [663, 640], [561, 640]]);
  art.path(inner, { fill: '#4F9584', stroke: '#1E5B51', 'stroke-width': 4.4 });
  art.group({ 'clip-path': art.clip(inner) }, () => {
    for (let y = 347; y < 640; y += 22.6) {
      art.line([566, y], [668, y], { stroke: '#1E5B51', 'stroke-width': 6.4, 'stroke-dasharray': '11 6.6' });
    }
  });
  art.path(polyline([[534, 645], [629, 294], [697, 645]]), { stroke: '#1E5B51', 'stroke-width': 4.4 });
  for (const [from, to, y] of [[589, 669, 464], [561, 692, 578]] as const) {
    art.line([from, y], [to, y], { stroke: '#A9CDBB', 'stroke-width': 5 });
  }
  art.line([629, 194], [629, 296], { stroke: '#A9CDBB', 'stroke-width': 5 });
  art.circle(629, 403, 26, { fill: '#D0BC78' });

  // مبانٍ مائلة ومتوسطة
  const lights = (x: number, from: number, to: number) => {
    for (let y = from; y < to; y += 14.4) if (next() > 0.08) art.rect(x, y, 4, 6.6, { fill: '#CFE3D6', opacity: 0.85 });
  };
  art.path(polygon([[28, 456], [141, 370], [141, 584], [28, 584]]), { fill: '#2C7163', stroke: '#225F55', 'stroke-width': 3 });
  art.path(polygon([[45, 465], [124, 404], [124, 584], [45, 584]]), { fill: '#46907F' });
  lights(57, 460, 580);
  lights(82, 440, 580);
  lights(107, 418, 580);
  art.path(polygon([[421, 482], [507, 417], [507, 618], [421, 618]]), { fill: '#2C7163', stroke: '#1E5B51', 'stroke-width': 4 });
  art.path(polygon([[434, 492], [489, 448], [489, 618], [434, 618]]), { fill: '#46907F' });
  lights(441, 500, 616);
  lights(465, 474, 570);

  // الواجهة الداكنة
  const dark = { fill: art.gradient([820, 0], [1165, 0], [[0, DARK], [1, DARK, 0.12]]) } as const;
  art.path(polygon([[0, 516], [62, 516], [62, 584], [143, 584], [143, 493], [188, 493], [188, 430], [221, 430], [221, 493], [249, 493], [249, 601], [346, 601], [346, 548], [397, 548], [397, 618], [454, 618], [454, 572], [505, 572], [505, 646], [629, 646], [629, 595], [674, 595], [674, 562], [738, 562], [738, 458], [795, 430], [795, 674], [838, 674], [838, 590], [907, 590], [907, 680], [1042, 680], [1042, 652], [1089, 652], [1089, 730], [1160, 760], [1160, 812], [0, 812]]), dark);
  for (const [x, from, to] of [[34, 612, 660], [57, 612, 672], [82, 612, 678], [158, 516, 646], [184, 516, 646], [209, 516, 646], [235, 516, 646], [363, 570, 662], [771, 484, 662], [873, 612, 702]] as const) {
    lights(x, from, to);
  }

  // التلال وخطا الذهب
  art.path(polygon([[0, 692], [135, 662], [315, 725], [548, 681], [668, 714], [795, 697], [905, 727], [1173, 788], [1330, 812], [0, 812]]), {
    fill: art.gradient([600, 0], [1300, 0], [[0, HILL], [1, '#114440', 0.2]]),
  });
  const gold = art.gradient([0, 0], [1290, 0], [[0, '#C9B27A'], [0.5, '#BFAE79', 0.75], [0.85, '#8FA083', 0.45], [1, '#8FA083', 0]]);
  art.path('M0 660C150 715 320 757 480 757C640 757 760 716 905 716C1060 716 1170 745 1290 800', { stroke: gold, 'stroke-width': 4 });
  art.path('M125 815C250 745 360 731 480 731C660 731 800 772 945 772C1060 772 1160 748 1242 714', { stroke: gold, 'stroke-width': 4 });
  return { svg: art.toString(width, height), width, height };
}
