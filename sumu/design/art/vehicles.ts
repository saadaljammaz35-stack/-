/**
 * رسوم المركبات (القسم 23): صورة أصلية لكل فئة على 200×124 بخلفية شفافة. كلها متجهة لليمين البصري
 * حتى تقرأ مع اتجاه الشاشة، وبلا شعار أو شكل موديل حقيقي.
 */
import type { VehicleClass } from '../../packages/economy/src/vehicles.ts';

const fill = (d: string, color: string, extra = '') => `<path d="${d}" fill="${color}"${extra}/>`;
const stroke = (d: string, color: string, width: number, extra = '') =>
  `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"${extra}/>`;
const box = (x: number, y: number, w: number, h: number, r: number, color: string, extra = '') =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${color}"${extra}/>`;
const dot = (x: number, y: number, r: number, color: string, extra = '') =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="${color}"${extra}/>`;
const range = (from: number, count: number, step: number) =>
  Array.from({ length: count }, (_, index) => from + index * step);

const GOLD = '#D8A94F';
const LIT = '#FFE3A3';
const TYRE = '#22333A';

const wheel = (x: number, y: number, r: number) =>
  dot(x, y, r, TYRE) +
  dot(x, y, r * 0.62, '#D5DEDF') +
  dot(x, y, r * 0.46, '#8FA0A5') +
  range(0, 5, 72)
    .map((deg) => {
      const a = (deg * Math.PI) / 180;
      return stroke(
        `M${x} ${y}L${(x + Math.cos(a) * r * 0.56).toFixed(2)} ${(y + Math.sin(a) * r * 0.56).toFixed(2)}`,
        '#EDF3F2',
        r * 0.16,
      );
    })
    .join('') +
  dot(x, y, r * 0.15, GOLD);
const shade = (x: number, w: number, y = 106) =>
  `<ellipse cx="${x}" cy="${y}" rx="${w}" ry="4.4" fill="#173A3A" opacity="0.14"/>`;
const door = (x: number, y: number) => stroke(`M${x} ${y}h7`, GOLD, 1.8);

export const VEHICLE_ART: Readonly<Record<VehicleClass, string>> = {
  car:
    shade(100, 84) +
    fill('M14 88C12 76 16 70 30 67L52 63C64 48 76 42 96 42C118 42 132 48 146 62L170 66C184 69 188 76 186 90C186 94 184 95 180 95H20C16 95 14 93 14 88Z', 'url(#paint)') +
    fill('M60 63C70 51 80 47 93 47V64H60Z', 'url(#window)') +
    fill('M98 47C115 47 127 51 137 64H98Z', 'url(#window)') +
    fill('M66 60C72 53 78 50 84 49L78 63H64Z', '#FFFFFF', ' opacity="0.25"') +
    stroke('M20 79H182', '#FFFFFF', 1.2, ' opacity="0.45"') +
    stroke('M95.5 66V92M58 68C56 78 58 86 62 92', '#053D34', 1.1, ' opacity="0.35"') +
    door(82, 73) +
    door(122, 73) +
    fill('M16 74H27V80H15Z', '#E05A47') +
    fill('M175 71L186 76V81L174 79Z', LIT) +
    wheel(50, 93, 13.4) +
    wheel(150, 93, 13.4),
  suv:
    shade(100, 88) +
    fill('M12 90V56C12 46 18 40 28 39L112 36C126 36 134 40 144 56L176 61C186 63 190 70 190 80V90C190 93 188 95 184 95H18C14 95 12 93 12 90Z', 'url(#sand)') +
    fill('M22 46H60V62H20V50C20 47 21 46 22 46Z', 'url(#window)') +
    box(65, 44.5, 34, 17.5, 1.6, 'url(#window)') +
    fill('M104 44H114C122 44 128 48 135 62H104Z', 'url(#window)') +
    stroke('M22 34H108', '#6C5A3C', 3) +
    stroke('M34 38V34M66 37V34M98 36.6V34', '#6C5A3C', 2.4) +
    box(12, 84, 178, 8, 2, '#4A4438') +
    stroke('M62.5 48V84M101.5 48V84', '#8D6A3F', 1.2, ' opacity="0.5"') +
    door(86, 70) +
    door(124, 70) +
    box(8, 52, 6, 24, 2.4, '#3A3A34') +
    fill('M178 66L189 71V77H176Z', LIT) +
    box(12, 66, 6, 9, 1, '#E05A47') +
    wheel(48, 92, 15.6) +
    wheel(154, 92, 15.6),
  sport:
    shade(100, 86) +
    fill('M10 84C10 76 16 72 28 70L56 66C70 54 84 50 102 50C120 50 130 55 142 66L172 72C186 75 192 80 191 88C191 92 188 94 184 94H18C12 94 10 90 10 84Z', 'url(#red)') +
    fill('M68 66C78 57 88 54 100 54V67H66Z', 'url(#window)') +
    fill('M104 54C116 54 124 58 132 67H104Z', 'url(#window)') +
    fill('M8 62L34 60V65L14 68Z', '#7A1F2C') +
    stroke('M20 65V72M30 63V70', '#7A1F2C', 2.4) +
    fill('M58 74L78 72L72 84H60Z', '#5C1420') +
    stroke('M14 88H188', '#3B0D14', 3, ' opacity="0.5"') +
    stroke('M84 72H168', '#FFFFFF', 1.2, ' opacity="0.45"') +
    fill('M172 74L188 80L170 80Z', LIT) +
    fill('M11 77H24L22 81H11Z', '#FF8C73') +
    wheel(48, 91, 14.4) +
    wheel(154, 91, 14.4),
  luxury:
    shade(100, 90) +
    fill('M8 86C8 74 14 68 28 66L56 62C66 46 78 40 98 40C118 40 130 46 142 61L176 64C188 66 193 72 193 84V89C193 93 191 95 186 95H14C10 95 8 92 8 86Z', 'url(#night)') +
    fill('M62 62C71 50 80 45 94 45V63H61Z', 'url(#window)') +
    fill('M99 45C113 45 124 50 134 63H99Z', 'url(#window)') +
    stroke('M61 63.6C72 48 82 43 98 43C116 43 126 49 136 63.6', GOLD, 1.7) +
    stroke('M12 80H190', GOLD, 1.6) +
    stroke('M96.5 65V92', '#FFFFFF', 1, ' opacity="0.28"') +
    door(82, 71) +
    door(106, 71) +
    box(182, 68, 10, 15, 2, '#C9D3D5') +
    range(184, 4, 2.2).map((x) => stroke(`M${x} 69.6V81.4`, '#7E8F94', 0.9)).join('') +
    fill('M170 68L181 70V76H169Z', LIT) +
    box(8, 72, 7, 11, 1.6, '#D8452F') +
    fill('M185 67L189 60L190.6 67Z', GOLD) +
    wheel(46, 92, 14.4) +
    wheel(154, 92, 14.4),
  pickup:
    shade(100, 88) +
    fill('M96 90V46C96 42 98 40 102 40H124C132 40 137 43 142 50L150 62L176 66C186 68 190 74 190 82V90C190 93 188 94 185 94H100Z', 'url(#paint)') +
    fill('M10 62H98V94H16C12 94 10 92 10 88Z', 'url(#paint)') +
    box(10, 60, 88, 5, 1.4, '#053D34') +
    fill('M104 46H123C129 46 132 48 136 54L141 63H104Z', 'url(#window)') +
    range(24, 4, 19).map((x) => stroke(`M${x} 68V88`, '#053D34', 1.3, ' opacity="0.35"')).join('') +
    box(18, 44, 24, 17, 1.6, '#C99263') +
    box(45, 48, 20, 13, 1.6, '#B07B3F') +
    box(68, 42, 22, 19, 1.6, '#D9A876') +
    stroke('M18 52H42M68 51H90', '#8D5C2C', 1.2) +
    door(108, 71) +
    fill('M178 70L189 75V80L176 79Z', LIT) +
    box(10, 68, 5, 10, 1, '#E05A47') +
    wheel(46, 92, 14.6) +
    wheel(154, 92, 14.6),
  truck:
    shade(100, 92) +
    box(8, 28, 122, 58, 4, 'url(#shed)') +
    range(20, 8, 14).map((x) => stroke(`M${x} 32V82`, '#9FB2B7', 1.2, ' opacity="0.6"')).join('') +
    box(8, 50, 122, 12, 0, 'url(#paint)') +
    fill('M60 53L66 56L60 59L54 56ZM78 53L84 56L78 59L72 56Z', LIT) +
    fill('M134 90V42C134 38 136 36 140 36H162C170 36 175 40 179 48L190 66C192 70 193 73 193 78V88C193 91 191 92 188 92H134Z', 'url(#paint)') +
    fill('M150 43H163C168 43 171 45 174 50L183 65H150Z', 'url(#window)') +
    box(8, 86, 184, 7, 2, '#33464C') +
    stroke('M147 46V86', '#053D34', 1.2, ' opacity="0.4"') +
    door(152, 73) +
    fill('M184 76H193V83H182Z', LIT) +
    box(136, 24, 5, 16, 2, '#8FA0A5') +
    wheel(32, 94, 12) +
    wheel(60, 94, 12) +
    wheel(112, 94, 12) +
    wheel(166, 94, 12.6),
  yacht:
    fill('M6 98C40 91 160 91 194 98V112C160 118 40 118 6 112Z', '#7CC4CF', ' opacity="0.55"') +
    fill('M16 74H188C184 90 172 102 156 102H44C30 102 20 90 16 74Z', 'url(#hull)') +
    fill('M22 88C24 94 32 102 44 102H156C166 102 174 96 180 88Z', '#0A5F4B') +
    stroke('M18 79H186', GOLD, 1.8) +
    fill('M38 74V58C38 55 40 53 43 53H142L164 74Z', '#FFFFFF') +
    fill('M46 59H138L148 69H46Z', 'url(#window)') +
    fill('M60 53V42C60 39 62 37 65 37H118L134 53Z', '#F4F7F6') +
    fill('M66 42H115L124 50H66Z', 'url(#window)') +
    fill('M78 37V30H104L112 37Z', '#FFFFFF') +
    stroke('M90 30V14M90 18H104', '#8FA0A5', 2) +
    fill('M90 15L78 18L90 22Z', '#0E7C62') +
    range(56, 6, 18).map((x) => dot(x, 84, 2.4, LIT)).join('') +
    stroke('M150 74V64H176M176 74V64M163 74V64', '#C9D3D5', 1.6) +
    stroke('M14 106Q28 101 42 106T70 106T98 106T126 106T154 106T182 106', '#FFFFFF', 2, ' opacity="0.8"'),
  jet:
    `<ellipse cx="102" cy="112" rx="74" ry="3.6" fill="#173A3A" opacity="0.1"/>` +
    fill('M22 40L14 14H32L58 46Z', 'url(#paint)') +
    fill('M10 40H40L52 47H16Z', '#0A5F4B') +
    fill('M24 58C24 50 34 46 50 46H142C168 46 186 54 192 64C186 73 168 76 142 76H56C36 76 24 68 24 58Z', 'url(#hull)') +
    fill('M160 50C172 52 181 56 186 61H162C158 58 157 53 160 50Z', 'url(#window)') +
    range(70, 6, 14).map((x) => box(x, 55, 8, 9, 3.4, 'url(#window)')).join('') +
    stroke('M28 68C60 72 150 72 188 66', GOLD, 2) +
    fill('M96 70H124L92 98H76Z', 'url(#shed)') +
    fill('M96 70H124L112 80H90Z', '#8FA0A5', ' opacity="0.5"') +
    box(36, 42, 30, 12, 6, '#DCE5E6') +
    box(62, 43.6, 5, 9, 2, '#6C7F86') +
    fill('M15 17H30L34 23H17Z', GOLD) +
    stroke('M150 76V88M74 76V88', '#6C7F86', 2.4) +
    dot(150, 91, 4.4, TYRE) +
    dot(74, 91, 4.4, TYRE),
  plane:
    `<ellipse cx="100" cy="114" rx="80" ry="3.6" fill="#173A3A" opacity="0.1"/>` +
    fill('M18 42L8 8H26L58 44Z', 'url(#paint)') +
    fill('M12 21L10 14H28.6L34 21Z', GOLD) +
    fill('M4 44H34L48 52H12Z', '#0A5F4B') +
    fill('M14 60C14 48 26 42 44 42H156C178 42 192 52 196 62C192 73 178 80 156 80H52C28 80 14 72 14 60Z', 'url(#hull)') +
    fill('M176 48C184 51 189 55 192 59H176C173 56 173 51 176 48Z', 'url(#window)') +
    range(48, 14, 8.6).map((x) => box(x, 53, 4.6, 6.4, 2.2, 'url(#window)')).join('') +
    fill('M18 68C60 74 150 74 193 66C188 75 174 80 156 80H52C34 80 22 75 18 68Z', 'url(#paint)') +
    fill('M92 70H130L84 106H62Z', 'url(#shed)') +
    fill('M92 70H130L116 81H84Z', '#8FA0A5', ' opacity="0.5"') +
    box(98, 82, 26, 13, 6.4, '#DCE5E6') +
    box(120, 83.6, 5.6, 10, 2.4, '#5C6F76') +
    box(40, 51, 5.4, 15, 1.4, '#C9D3D5') +
    box(170, 60, 5.4, 12, 1.4, '#C9D3D5') +
    stroke('M160 80V93M70 80V95', '#6C7F86', 2.8) +
    dot(160, 96, 4.8, TYRE) +
    dot(66, 98, 4.8, TYRE) +
    dot(75, 98, 4.8, TYRE),
};

const linear = (id: string, from: string, to: string) =>
  `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient>`;
const DEFS = [
  linear('paint', '#1A9A80', '#075247'),
  linear('sand', '#F0D7A9', '#C79A58'),
  linear('red', '#DB5A5F', '#8E2636'),
  linear('night', '#2F5663', '#10272F'),
  linear('window', '#A9DBE2', '#2A6877'),
  linear('hull', '#FFFFFF', '#D8E2E3'),
  linear('shed', '#E4ECEC', '#A9BAC0'),
].join('');

export const vehicleArt = (id: VehicleClass, width: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${(width * 124) / 200}" viewBox="0 0 200 124"><defs>${DEFS}</defs>${VEHICLE_ART[id]}</svg>`;
