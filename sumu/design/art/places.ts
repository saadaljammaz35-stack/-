/**
 * رسوم العقار (القسم 22): مبنى لكل نوع بخلفية شفافة على 200×124، وأفق لكل مدينة يوضع خلفه.
 * الأشكال أصلية ومبسطة، بروح العمارة النجدية: مثلثات وشرفات ونخل.
 */
import type { PropertyType } from '../../packages/economy/src/property.ts';
import type { CityId } from '../../packages/economy/src/places.ts';

const fill = (d: string, color: string, extra = '') => `<path d="${d}" fill="${color}"${extra}/>`;
const stroke = (d: string, color: string, width: number, extra = '') =>
  `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"${extra}/>`;
const box = (x: number, y: number, w: number, h: number, r: number, color: string, extra = '') =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${color}"${extra}/>`;
const dot = (x: number, y: number, r: number, color: string) =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="${color}"/>`;

const GROUND = 112;
const WALL = 'url(#wall)';
const CLAY = 'url(#clay)';
const GREEN = 'url(#green)';
const GLASS = 'url(#glass)';
const GOLD = '#D8A94F';
const LIT = '#FFE3A3';
const PANE = '#2A5E6B';

const range = (from: number, count: number, step: number) =>
  Array.from({ length: count }, (_, i) => from + i * step);
const windows = (
  x: number,
  y: number,
  columns: number,
  rows: number,
  w: number,
  h: number,
  dx: number,
  dy: number,
  lit: (column: number, row: number) => boolean = (c, r) => (c * 3 + r * 5) % 7 === 0,
) =>
  range(0, rows, 1)
    .flatMap((r) =>
      range(0, columns, 1).map((c) =>
        box(x + c * dx, y + r * dy, w, h, 1, lit(c, r) ? LIT : PANE),
      ),
    )
    .join('');
/** شرفات مثلثة على حافة السطح. */
const crown = (x: number, y: number, width: number, color: string, tooth = 6) =>
  fill(
    range(0, Math.floor(width / tooth), 1)
      .map((i) => `M${x + i * tooth} ${y}L${x + i * tooth + tooth / 2} ${y - 5}L${x + (i + 1) * tooth} ${y}Z`)
      .join(''),
    color,
  );
const palm = (x: number, height: number, scale = 1) => {
  const top = GROUND - height;
  const leaf = (dx: number, dy: number) =>
    `M${x} ${top}Q${x + dx * 0.5 * scale} ${top - 9 * scale} ${x + dx * scale} ${top + dy * scale}Q${x + dx * 0.5 * scale} ${top - 3 * scale} ${x} ${top}Z`;
  return (
    stroke(`M${x} ${GROUND}Q${x + 2 * scale} ${top + height / 2} ${x} ${top}`, '#8D6A3F', 3.4 * scale) +
    fill([-17, 17].map((dx) => leaf(dx, 6)).join('') + [-12, 12].map((dx) => leaf(dx, -7)).join('') + [-15, 15].map((dx) => leaf(dx, 13)).join(''), '#2E7D4F') +
    dot(x - 2 * scale, top + 3 * scale, 1.9 * scale, '#A8642A') +
    dot(x + 2.4 * scale, top + 3.4 * scale, 1.9 * scale, '#A8642A')
  );
};
const bush = (x: number) =>
  dot(x, GROUND - 4, 5.4, '#3D9460') + dot(x + 6, GROUND - 3.4, 4.6, '#2E7D4F') + dot(x - 5.6, GROUND - 3, 4, '#2E7D4F');
const door = (x: number, w: number, h: number, color = '#6A3B18') =>
  fill(`M${x} ${GROUND}V${GROUND - h + w / 2}A${w / 2} ${w / 2} 0 0 1 ${x + w} ${GROUND - h + w / 2}V${GROUND}Z`, color) +
  dot(x + w - 3, GROUND - h / 2 + 2, 1, GOLD);

export const PROPERTY_ART: Readonly<Record<PropertyType, string>> = {
  studio:
    box(66, 58, 68, 54, 2, CLAY) +
    crown(66, 58, 68, '#D9A876', 8.5) +
    box(66, 60, 68, 4, 0, '#A9743F', ' opacity="0.5"') +
    door(78, 15, 30) +
    box(104, 76, 20, 17, 2, PANE) +
    box(104, 76, 20, 17, 2, LIT, ' opacity="0.75"') +
    stroke('M114 76V93M104 84.5H124', '#8D5C2C', 1.7) +
    box(108, 66, 13, 5, 1.4, '#E6ECEB') +
    fill('M74 82L85.5 74L97 82Z', '#0E7C62') +
    palm(152, 42, 0.95) +
    bush(54),
  apartment:
    box(58, 30, 84, 82, 3, WALL) +
    crown(58, 30, 84, '#E9D3AE', 7) +
    windows(67, 40, 4, 4, 12, 9, 18, 16) +
    [48, 64, 80].map((y) => range(64, 4, 18).map((x) => box(x + 1, y + 3.4, 16, 2.4, 1, GOLD)).join('')).join('') +
    door(92, 16, 18, '#0A5F4B') +
    palm(160, 38, 0.85) +
    bush(46),
  villa:
    box(38, 62, 124, 50, 2, WALL) +
    box(74, 38, 62, 30, 2, CLAY) +
    crown(74, 38, 62, '#D9A876', 7.7) +
    crown(38, 62, 36, '#E9D3AE', 7.2) +
    crown(136, 62, 26, '#E9D3AE', 6.5) +
    range(82, 3, 17).map((x) => fill(`M${x} 60V50A5 5 0 0 1 ${x + 10} 50V60Z`, PANE)).join('') +
    fill('M88 112V88A12 12 0 0 1 112 88V112Z', '#0A5F4B') +
    dot(108, 98, 1.3, GOLD) +
    windows(47, 76, 2, 1, 13, 14, 19, 0, () => true) +
    windows(124, 76, 2, 1, 13, 14, 18, 0, () => false) +
    palm(26, 56, 1.05) +
    palm(176, 46, 0.95) +
    bush(118),
  shop:
    box(44, 46, 112, 66, 3, WALL) +
    box(52, 34, 96, 17, 3, GREEN) +
    range(64, 5, 16).map((x) => fill(`M${x} 39L${x + 4} 42.6L${x} 46.2L${x - 4} 42.6Z`, GOLD)).join('') +
    range(46, 9, 12)
      .map((x, i) => fill(`M${x} 56H${x + 12}V64A6 6 0 0 1 ${x} 64Z`, i % 2 === 0 ? '#0E7C62' : '#FFFFFF'))
      .join('') +
    box(52, 74, 40, 32, 2, GLASS) +
    box(118, 74, 30, 32, 2, GLASS) +
    fill('M96 112V74H114V112Z', '#6A3B18') +
    box(98.6, 77, 12.8, 22, 1, LIT) +
    [58, 68, 78].map((x) => box(x, 90, 7, 12, 1.6, '#E3B55F')).join('') +
    [124, 134].map((x) => box(x, 88, 8, 14, 1.6, '#B5485F')).join('') +
    bush(34) +
    bush(168),
  office:
    box(62, 24, 76, 88, 3, GLASS) +
    range(62, 7, 12.6).map((x) => stroke(`M${x} 24V112`, '#CFE7EA', 1.2, ' opacity="0.7"')).join('') +
    range(36, 6, 12).map((y) => stroke(`M62 ${y}H138`, '#CFE7EA', 1.2, ' opacity="0.7"')).join('') +
    fill('M62 24L104 24L70 112H62Z', '#FFFFFF', ' opacity="0.16"') +
    box(54, 96, 92, 16, 2, WALL) +
    box(92, 99, 16, 13, 1, '#0A5F4B') +
    box(58, 18, 84, 7, 2, '#0A5F4B') +
    palm(38, 40, 0.85) +
    palm(164, 46, 0.9),
  warehouse:
    fill('M34 60L100 36L166 60V112H34Z', 'url(#shed)') +
    fill('M30 62L100 36L170 62L167 66L100 41.4L33 66Z', '#0A5F4B') +
    range(48, 3, 38).map((x) => box(x, 76, 28, 36, 1.6, '#EDF3F2') + range(81, 6, 6).map((y) => stroke(`M${x + 1} ${y}H${x + 27}`, '#B9C8C5', 1.2)).join('')).join('') +
    dot(100, 56, 6, GOLD) +
    box(12, 96, 14, 16, 1, '#C99263') +
    box(16, 82, 14, 14, 1, '#B07B3F') +
    box(174, 98, 15, 14, 1, '#C99263'),
  factory:
    box(26, 66, 148, 46, 2, WALL) +
    fill('M26 66V48L56 66V48L86 66V48L116 66Z', '#0E7C62') +
    fill('M30 64V54.6L45.6 64ZM60 64V54.6L75.6 64ZM90 64V54.6L105.6 64Z', '#CFE7EA') +
    fill('M130 66L133 18H145L148 66Z', 'url(#shed)') +
    fill('M152 66L154.6 30H164.4L167 66Z', 'url(#shed)') +
    box(132, 24, 14, 5, 0, '#B5485F') +
    box(153, 35, 13, 4.4, 0, '#B5485F') +
    [
      [139, 12, 7],
      [148, 6, 8],
      [161, 24, 5.4],
    ]
      .map(([x = 0, y = 0, r = 0]) => `<circle cx="${x}" cy="${y}" r="${r}" fill="#FFFFFF" opacity="0.7"/>`)
      .join('') +
    windows(36, 78, 5, 1, 13, 10, 18, 0, (c) => c % 2 === 0) +
    box(132, 82, 30, 30, 2, '#6C7F86') +
    range(88, 4, 6).map((y) => stroke(`M133 ${y}H161`, '#A9BAC0', 1.3)).join(''),
  farm:
    fill('M0 112C40 98 160 98 200 112V124H0Z', '#8FBF74') +
    range(0, 6, 1)
      .map((i) => stroke(`M${20 + i * 32} 124Q${60 + i * 16} 108 ${92 + i * 4} 101`, '#5E9A4B', 2.6))
      .join('') +
    box(116, 70, 48, 36, 2, CLAY) +
    crown(116, 70, 48, '#D9A876', 6) +
    fill('M134 106V88A6 6 0 0 1 146 88V106Z', '#6A3B18') +
    box(121, 82, 9, 9, 1, LIT) +
    box(150, 82, 9, 9, 1, PANE) +
    `<g transform="translate(0 -8)">${palm(30, 52, 1.1)}${palm(58, 40, 0.9)}${palm(88, 48, 1)}</g>` +
    `<g transform="translate(0 -7)">${palm(180, 44, 0.95)}</g>`,
  land:
    fill('M10 112L48 88H164L190 112Z', '#E2C08E') +
    fill('M10 112H190L186 118H14Z', '#C49A63') +
    stroke('M48 88L10 112M164 88L190 112M48 88H164', '#FFFFFF', 1.8, ' stroke-dasharray="5 4"') +
    [
      [48, 88, 14],
      [106, 88, 14],
      [164, 88, 14],
      [12, 112, 20],
      [188, 112, 20],
    ]
      .map(([x = 0, y = 0, h = 0]) => stroke(`M${x} ${y}V${y - h}`, '#8D5C2C', 3) + fill(`M${x} ${y - h}H${x + 9}L${x + 6.6} ${y - h + 3}L${x + 9} ${y - h + 6}H${x}Z`, '#D8452F'))
      .join('') +
    stroke('M84 106V78M116 106V78', '#8D5C2C', 3.4) +
    box(74, 56, 52, 28, 3, GREEN) +
    fill('M100 61L111 70H107V78H93V70H89Z', LIT),
  quarter:
    fill('M0 112C50 104 150 104 200 112V124H0Z', '#9CC583') +
    fill('M88 124L96 100H106L116 124Z', '#C49A63') +
    stroke('M101 104V122', '#FFFFFF', 1.4, ' stroke-dasharray="4 3.4"') +
    box(74, 30, 52, 34, 2, 'url(#sand)') +
    crown(74, 30, 52, '#D9A876', 6.5) +
    windows(80, 38, 4, 2, 6.4, 6, 11, 10) +
    [16, 60, 118, 162]
      .map((x, i) => {
        const y = i === 1 || i === 2 ? 66 : 72;
        const tone = i % 2 === 0 ? WALL : CLAY;
        return (
          box(x - 8, y, 38, GROUND - y - 4, 2, tone) +
          crown(x - 8, y, 38, i % 2 === 0 ? '#E9D3AE' : '#D9A876', 6.3) +
          windows(x - 2, y + 8, 2, 1, 8, 8, 16, 0, () => i % 2 === 0) +
          fill(`M${x + 7} ${GROUND - 4}V${GROUND - 14}A4 4 0 0 1 ${x + 15} ${GROUND - 14}V${GROUND - 4}Z`, '#0A5F4B')
        );
      })
      .join('') +
    box(95, 14, 10, 18, 2, CLAY) +
    fill('M94 14A6 6 0 0 1 106 14Z', '#0E7C62') +
    stroke('M100 8V3', GOLD, 1.8) +
    `<g transform="translate(0 -3)">${palm(50, 34, 0.75)}${palm(152, 34, 0.75)}</g>` +
    bush(92) +
    bush(112),
  building:
    box(52, 18, 58, 94, 3, WALL) +
    box(110, 42, 42, 70, 3, CLAY) +
    crown(52, 18, 58, '#E9D3AE', 7.25) +
    crown(110, 42, 42, '#D9A876', 7) +
    windows(60, 27, 3, 5, 11, 9, 16, 14) +
    windows(117, 52, 2, 3, 11, 9, 17, 14, (c, r) => (c + r) % 2 === 0) +
    range(41, 4, 14).map((y) => stroke(`M57 ${y}H105`, GOLD, 1.3, ' opacity="0.7"')).join('') +
    door(74, 15, 15, '#0A5F4B') +
    box(121, 98, 20, 14, 1, '#0A5F4B') +
    palm(36, 40, 0.9) +
    palm(170, 38, 0.85),
  hotel:
    box(58, 22, 84, 90, 4, 'url(#sand)') +
    box(40, 82, 120, 30, 3, WALL) +
    windows(67, 32, 5, 4, 9, 8, 14, 12, (c, r) => (c + r * 2) % 3 === 0) +
    box(74, 8, 52, 15, 3, GREEN) +
    range(84, 4, 11).map((x) => fill(`M${x} 11L${x + 1.5} 14.2L${x + 5} 14.6L${x + 2.4} 17L${x + 3} 20.4L${x} 18.6L${x - 3} 20.4L${x - 2.4} 17L${x - 5} 14.6L${x - 1.5} 14.2Z`, LIT)).join('') +
    fill('M84 112V96H116V112Z', '#0A5F4B') +
    fill('M76 96L100 86L124 96Z', GOLD) +
    windows(47, 90, 2, 1, 11, 12, 15, 0, () => true) +
    windows(128, 90, 2, 1, 11, 12, 15, 0, () => true) +
    palm(26, 52, 1) +
    palm(174, 52, 1),
  tower:
    fill('M78 112V22L100 4L122 22V112Z', GLASS) +
    fill('M100 4L122 22V112H100Z', '#0A3E4C', ' opacity="0.32"') +
    range(30, 8, 10).map((y) => stroke(`M78 ${y}H122`, '#CFE7EA', 1.1, ' opacity="0.65"')).join('') +
    range(85.4, 4, 9.6).map((x) => stroke(`M${x} 20V112`, '#CFE7EA', 1, ' opacity="0.45"')).join('') +
    stroke('M100 4V-3', GOLD, 2) +
    box(52, 62, 26, 50, 2, WALL) +
    box(122, 50, 28, 62, 2, 'url(#sand)') +
    windows(57, 69, 2, 4, 6.4, 6, 10, 10) +
    windows(127, 57, 2, 5, 7, 6, 11, 10) +
    box(90, 98, 20, 14, 1, '#0A5F4B') +
    palm(36, 38, 0.85) +
    palm(166, 36, 0.8),
  palace:
    box(24, 66, 152, 46, 2, WALL) +
    crown(48, 66, 18, '#E9D3AE', 6) +
    crown(134, 66, 18, '#E9D3AE', 6) +
    box(66, 40, 68, 46, 2, CLAY) +
    crown(66, 40, 68, '#D9A876', 8.5) +
    [30, 150]
      .map(
        (x) =>
          fill(`M${x} 112L${x + 2.4} 36H${x + 17.6}L${x + 20} 112Z`, CLAY) +
          crown(x + 2.4, 36, 15.2, '#D9A876', 5.06) +
          [44, 56].map((y) => fill(`M${x + 7} ${y + 7}V${y + 3}A3 3 0 0 1 ${x + 13} ${y + 3}V${y + 7}Z`, LIT)).join('') +
          fill(`M${x + 6} 74L${x + 10} 68L${x + 14} 74Z`, '#8D5C2C'),
      )
      .join('') +
    stroke('M100 34V20', '#8D5C2C', 2) +
    fill('M100 20H116L112 24.6L116 29H100Z', '#0E7C62') +
    range(75, 4, 13.4).map((x) => fill(`M${x} 60V52A4.4 4.4 0 0 1 ${x + 8.8} 52V60Z`, LIT)).join('') +
    stroke('M70 66H130', GOLD, 1.8) +
    fill('M86 112V88A14 14 0 0 1 114 88V112Z', '#0A5F4B') +
    stroke('M100 75V112', GOLD, 1.6) +
    range(56, 2, 13).map((x) => fill(`M${x} 100V88A4.4 4.4 0 0 1 ${x + 8.8} 88V100Z`, PANE)).join('') +
    range(122, 2, 13).map((x) => fill(`M${x} 100V88A4.4 4.4 0 0 1 ${x + 8.8} 88V100Z`, PANE)).join('') +
    palm(12, 50, 0.95) +
    palm(188, 50, 0.95) +
    fill('M76 124L86 112H114L124 124Z', '#F3E3C8'),
};

const linear = (id: string, from: string, to: string) =>
  `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient>`;
const DEFS = [
  linear('wall', '#FFFBF2', '#EFE1C8'),
  linear('clay', '#E8BF90', '#C98F57'),
  linear('green', '#17917A', '#075247'),
  linear('glass', '#5BB4BE', '#1C6474'),
  linear('shed', '#DCE5E6', '#A9BAC0'),
  linear('sand', '#F6E3BF', '#DDBB82'),
].join('');

export const propertyArt = (id: PropertyType, width: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${(width * 124) / 200}" viewBox="0 0 200 124"><defs>${DEFS}</defs>${
    id === 'farm' || id === 'land' ? '' : fill('M0 112H200V124H0Z', '#D9BC8C') + stroke('M0 112H200', '#C49A63', 1.2)
  }${PROPERTY_ART[id]}</svg>`;

/** أفق كل مدينة بلون واحد، والشاشة تضعه خلف المبنى. المعالم مبسطة ومعروفة من خطها. */
const SKYLINES: Readonly<Record<CityId, string>> = {
  riyadh:
    'M0 120V84H18V70H34V84H50V58H66V78H82V20C82 10 118 10 118 20V78H134V62H150V90H166V50H172L186 8L200 50H206V90H222V72H240V60H256V86H274V66H292V78H308V52H326V84H342V74H360V120Z M92 24C92 40 108 40 108 24C108 18 92 18 92 24Z',
  jeddah:
    'M0 120V92H20V76H30V68H40V76H50V92H66V60H80V92H96V80H112V34L118 6L124 34V80H140V66H158V88H176V72H184V44C184 40 192 40 192 44V72H200V88H220V58H238V80H256V70H262V56H280V70H286V92H304V64H322V86H342V78H360V120Z',
  dammam:
    'M0 120V96H24V82H44V70H60V96H78V62H94V84H110V96H126V54H134V34H154V54H162V96H180V78H198V66H214V90H232V96H246V40L286 28V34L252 46V96H270V80H288V60H304V88H322V74H340V96H360V120Z',
  dubai:
    'M0 120V88H16V66H34V88H48V54H62V78H78V46C104 50 108 78 108 96H118V72H134V58H150V84H164V52H170V32H175V14H178V0H181V14H184V32H189V52H195V84H210V62H228V80H244V44H262V74H278V60H296V86H312V68H330V54H346V88H360V120Z',
  london:
    'M0 120V94H18V80H36V94H50V46H52L59 28L66 46H68V94H84V78H102V94H118A34 34 0 0 1 186 94H200V60C200 36 226 36 226 60V94H242V74H258L270 18L282 74H290V94H306V82H324V70H340V94H360V120Z M128 94A24 24 0 0 0 176 94Z',
};
export const CITY_ART = Object.keys(SKYLINES) as CityId[];
const TINT: Readonly<Record<CityId, string>> = {
  riyadh: '#D9BC8C',
  jeddah: '#8CC3CC',
  dammam: '#92B7D2',
  dubai: '#E0AE86',
  london: '#A8B3BC',
};
export const cityArt = (id: CityId, width: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${width / 3}" viewBox="0 0 360 120"><path d="${SKYLINES[id]}" fill="${TINT[id]}" fill-rule="evenodd" opacity="0.62"/></svg>`;
