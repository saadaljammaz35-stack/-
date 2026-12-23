/**
 * رسوم السلع (القسم 20): أشكال أصلية بسيطة على شبكة 64×64 بلا خلفية، والشاشة تختار لون البلاطة.
 * لا اسم تجاري ولا شعار حقيقي على أي منتج.
 */
import type { GOODS } from '../../packages/economy/src/goods.ts';

const fill = (d: string, color: string, extra = '') => `<path d="${d}" fill="${color}"${extra}/>`;
const stroke = (d: string, color: string, width: number, extra = '') =>
  `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"${extra}/>`;
const box = (x: number, y: number, w: number, h: number, r: number, color: string, extra = '') =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${color}"${extra}/>`;
const dot = (x: number, y: number, r: number, color: string) =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="${color}"/>`;
const oval = (x: number, y: number, rx: number, ry: number, color: string, extra = '') =>
  `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="${color}"${extra}/>`;
const turn = (angle: number, x: number, y: number, content: string) =>
  `<g transform="rotate(${angle} ${x} ${y})">${content}</g>`;

const IVORY = 'url(#ivory)';
const GOLD = 'url(#gold)';
const GREEN = 'url(#green)';
const WOOD = 'url(#wood)';
const BROWN = 'url(#brown)';
const STEEL = 'url(#steel)';
const DARK = 'url(#dark)';
const BLUE = 'url(#blue)';

const sack = (color: string, neck: string, label: string) =>
  fill('M17 21C14 30 12 44 15 51C16 54 48 54 49 51C52 44 50 30 47 21Z', color) +
  fill('M20 12C24 16 40 16 44 12L42 20H22Z', color) +
  stroke('M21 20.4C28 22.4 36 22.4 43 20.4', neck, 2.6) +
  label;
const pouch = (color: string, label: string) =>
  fill('M18 13H46L49.4 51A2.4 2.4 0 0 1 47 53.6H17A2.4 2.4 0 0 1 14.6 51Z', color) +
  box(17.4, 10.4, 29.2, 5.6, 1.6, 'rgba(0,0,0,0.22)') +
  label;
const bottle = (x: number) =>
  box(x + 2.8, 14, 5, 4, 1.2, '#2E7FC4') +
  fill(`M${x + 2.6} 18H${x + 8}L${x + 10.6} 24V50A2.4 2.4 0 0 1 ${x + 8.2} 52.4H${x + 2.4}A2.4 2.4 0 0 1 ${x} 50V24Z`, '#BFE2F7') +
  box(x + 1.8, 27, 1.8, 20, 0.9, '#FFFFFF', ' opacity="0.75"');

type GoodId = (typeof GOODS)[number]['id'];

export const GOOD_ART: Readonly<Record<GoodId, string>> = {
  coffee: pouch(
    BROWN,
    box(21, 24, 22, 20, 3, IVORY) +
      turn(28, 32, 34, oval(32, 34, 5.4, 7.6, '#7A4A22') + stroke('M32 27.4C29.6 31 34.4 36.6 32 40.6', '#F2E2CB', 1.7)),
  ),
  dates:
    [
      [19, 27, -20],
      [28, 24, 12],
      [37, 25, -8],
      [46, 28, 24],
      [24, 32, 30],
      [33, 31, -16],
      [42, 33, 8],
    ]
      .map(([x = 0, y = 0, a = 0]) =>
        turn(a, x, y, oval(x, y, 6.6, 4.4, '#7B3F17') + oval(x - 1.4, y - 1.3, 3, 1.1, '#B6713A')),
      )
      .join('') +
    fill('M8 33H56L51.6 51.2A3 3 0 0 1 48.7 53.6H15.3A3 3 0 0 1 12.4 51.2Z', GREEN) +
    stroke('M9.6 36.8H54.4', '#EBC072', 1.9) +
    fill('M32 40L35 44.6L32 49.2L29 44.6Z', '#EBC072'),
  rice: sack(
    IVORY,
    '#B98A3E',
    box(21, 27, 22, 18, 2.6, GREEN) +
      [27, 32, 37]
        .map((x) => turn(24, x, 36, oval(x, 36, 1.7, 5, '#FFF8EA')))
        .join(''),
  ),
  chicken:
    box(7, 41, 50, 10.6, 5, '#E6ECEB') +
    box(9.6, 43, 44.8, 3.4, 1.7, '#CFD9D7') +
    fill('M14 36C14 25 23 18 33 19.4C43 20.6 50 28 49 37C48.4 42.6 41 44 31 44C20 44 14 42 14 36Z', '#F1C99E') +
    fill('M40 32C45 27 52 27.4 54.4 31C56.6 34.6 52 39.4 46 40.4C40 41.4 36 37 40 32Z', '#E5B07C') +
    oval(26, 28, 7, 3.6, '#FBE4C9', ' transform="rotate(-18 26 28)"') +
    stroke('M55 30.6L58.4 27.8', '#FDF6EC', 3.4),
  water:
    bottle(12) +
    bottle(26.7) +
    bottle(41.4) +
    box(9.6, 31, 44.8, 14, 2.4, '#2F86CE', ' opacity="0.9"') +
    fill('M32 33C34.6 36.6 35.8 38.4 35.8 40A3.8 3.8 0 0 1 28.2 40C28.2 38.4 29.4 36.6 32 33Z', '#FFFFFF'),
  chocolate:
    box(8, 16, 48, 36, 4, '#3B1F12') +
    [13, 27, 41]
      .flatMap((x) =>
        [21, 36].map((y, row) =>
          box(x, y, 10.6, 11, 3, (x + row) % 2 === 0 ? '#8A5330' : '#6B3B1F') +
          stroke(`M${x + 2.6} ${y + 3.6}L${x + 8} ${y + 3.6}`, '#C99263', 1.5),
        ),
      )
      .join('') +
    stroke('M32 16V52', '#E3B55F', 2.6) +
    fill('M32 17C28 9 20 11 24 16ZM32 17C36 9 44 11 40 16Z', GOLD),
  honey:
    fill('M17 22H47C50.6 25 51.6 30 51.6 36C51.6 44 49.6 50 46.4 53H17.6C14.4 50 12.4 44 12.4 36C12.4 30 13.4 25 17 22Z', 'url(#honey)') +
    box(17.6, 11, 28.8, 9.4, 3, WOOD) +
    box(19.6, 20.4, 24.8, 2.6, 1.2, '#FFE3A3') +
    fill('M32 28.4L40 33V42.2L32 46.8L24 42.2V33Z', '#FFF6E2') +
    fill('M32 33L36 35.3V39.9L32 42.2L28 39.9V35.3Z', '#D88D1C'),
  vegetables:
    oval(20, 28, 9, 9, '#D8452F') +
    fill('M20 19.4L22 22.8L26 22L23 25L20 23.4L17 25L14 22L18 22.8Z', '#3C8B3F') +
    fill('M30 32C28 22 34 13 42 14C51 15 52 24 48 32Z', '#5FB04F') +
    fill('M35 32C34 25 37 19 42 19C46 20 47 26 44 32Z', '#9AD47C') +
    turn(24, 53, 26, fill('M50 34L53.6 14C57 15 58 20 57 26Z', '#EE8A2E')) +
    box(8, 31, 48, 8.6, 2, WOOD) +
    box(8, 41.4, 48, 10.6, 2, WOOD) +
    box(12, 31, 4.6, 21, 1, '#8D5C2C') +
    box(47.4, 31, 4.6, 21, 1, '#8D5C2C'),

  perfume:
    box(26, 8, 12, 11, 2.4, GOLD) +
    box(23, 18.4, 18, 4.4, 1.4, '#9C6A20') +
    box(14, 22, 36, 31, 6, 'url(#amber)') +
    box(18.6, 27, 26.8, 21, 3, '#FFFFFF', ' opacity="0.34"') +
    fill('M32 30L38 37.6L32 45L26 37.6Z', '#FFFBF1') +
    box(17.4, 26, 2.4, 22, 1.2, '#FFFFFF', ' opacity="0.7"'),
  oud:
    stroke('M27 18C22 13 30 11 26 5.6M37 18C42 13 34 11 38 5.6', '#B8C4C2', 2.4, ' opacity="0.9"') +
    fill('M17 22H47L43.6 34H20.4Z', GOLD) +
    fill('M22 22L26 16L30 21L33 15L37 21L41 17L42 22Z', '#6A3B18') +
    box(27.6, 34, 8.8, 7, 1.4, '#A87322') +
    fill('M20 41H44L49 53H15Z', GOLD) +
    [22, 32, 42]
      .map((x) => fill(`M${x} 44L${x + 2.8} 50H${x - 2.8}Z`, '#8A5A14'))
      .join('') +
    fill('M25 25H39L37.4 31H26.6Z', '#8A5A14'),
  thobe:
    fill('M25 6.6L32 10L39 6.6L49.6 13L51 41L45.4 41.4L42.4 24L43.4 56H20.6L21.6 24L18.6 41.4L13 41L14.4 13Z', '#FFFFFF') +
    fill('M14.4 13L13 41L18.6 41.4L21.6 24L22 18ZM49.6 13L51 41L45.4 41.4L42.4 24L42 18Z', '#E6DECF') +
    fill('M25 6.6L32 10L39 6.6L36.6 5H27.4Z', '#CFC4AE') +
    stroke('M32 10V25', '#BDB097', 1.6) +
    dot(32, 14, 1, '#A9997E') +
    dot(32, 18, 1, '#A9997E') +
    dot(32, 22, 1, '#A9997E') +
    stroke('M27 32L26.4 55M37 32L37.6 55', '#E3D9C7', 1.5) +
    stroke('M21.2 53.6H42.8', '#D9CFBD', 1.6),
  abaya:
    fill('M26 6.6H38L50 15L52.4 33L45 34.6L49.6 56H14.4L19 34.6L11.6 33L14 15Z', DARK) +
    stroke('M32 9V55', '#D8A94F', 2) +
    stroke('M12.6 30.6L19 32M51.4 30.6L45 32', '#D8A94F', 2) +
    fill('M27 6.6H37L32 14.6Z', '#D8A94F') +
    stroke('M24 26C23 36 21 46 20 54M40 26C41 36 43 46 44 54', '#46606B', 1.5) +
    [20, 28, 36, 44].map((y) => dot(29, y, 1, '#D8A94F') + dot(35, y, 1, '#D8A94F')).join(''),
  shoes:
    fill('M8 40C8 32 10 24 14 22C17 27 22 28 26 26C31 34 41 37 50 38C55 38.6 57 42 57 46H9C8 44 8 42 8 40Z', '#F7F4EE') +
    fill('M8 40C8 32 10 24 14 22C17 27 22 28 26 26L30 31.6C24 37 15 40 8 40Z', '#0E7C62') +
    box(7, 45, 50.6, 7.6, 3.6, '#E3B55F') +
    stroke('M28 31L32 27.6M32.6 33.6L36.4 30M37.4 35.4L41 32', '#0E7C62', 2.3) +
    stroke('M9 48.8H56', '#B98A3E', 1.3),

  headphones:
    stroke('M13 36V31C13 19 21 11.6 32 11.6C43 11.6 51 19 51 31V36', '#22343B', 5) +
    stroke('M15.4 30C16 20 23 14.6 32 14.6', '#5B7079', 1.7) +
    box(8.6, 32, 13, 20, 6, DARK) +
    box(42.4, 32, 13, 20, 6, DARK) +
    box(17, 34.6, 6, 15, 3, '#D8A94F') +
    box(41, 34.6, 6, 15, 3, '#D8A94F'),
  phone:
    box(18, 6, 28, 50, 6, '#16252B') +
    box(20, 8.4, 24, 45.2, 4, 'url(#screen)') +
    box(27.6, 10.4, 8.8, 2.8, 1.4, '#0B161A') +
    fill('M20 38C28 32 36 42 44 36V49.6A4 4 0 0 1 40 53.6H24A4 4 0 0 1 20 49.6Z', '#FFFFFF', ' opacity="0.22"') +
    dot(26, 22, 3, '#F6D793') +
    box(31, 20.4, 9, 2.4, 1.2, '#FFFFFF', ' opacity="0.85"'),
  laptop:
    box(12, 12, 40, 29, 3.6, '#22343B') +
    box(14.6, 14.6, 34.8, 23.4, 1.6, 'url(#screen)') +
    fill('M14.6 32C22 25 30 34 38 28C43 24.6 47 27 49.4 28V36.4A1.6 1.6 0 0 1 47.8 38H16.2A1.6 1.6 0 0 1 14.6 36.4Z', '#FFFFFF', ' opacity="0.2"') +
    fill('M6 42H58L55.4 49A2.6 2.6 0 0 1 53 50.6H11A2.6 2.6 0 0 1 8.6 49Z', STEEL) +
    box(26, 42, 12, 2.6, 1.3, '#8D9CA0'),
  tv:
    box(5, 11, 54, 34, 3.4, '#16252B') +
    box(7.4, 13.4, 49.2, 29.2, 1.6, 'url(#screen)') +
    fill('M7.4 34C18 26 26 36 38 29C46 24.6 52 28 56.6 30V41A1.6 1.6 0 0 1 55 42.6H9A1.6 1.6 0 0 1 7.4 41Z', '#0B3E4A', ' opacity="0.55"') +
    dot(46, 21, 4, '#F6D793') +
    fill('M27 45H37L39 50.6H46V53.6H18V50.6H25Z', '#3A4B51'),

  coffee_set:
    fill('M20 24C16 28 13.6 36 13.6 42C13.6 49 17 52.6 24 52.6C31 52.6 34.4 49 34.4 42C34.4 36 32 28 28 24Z', GOLD) +
    fill('M20 24L17 19C17 14 31 14 31 19L28 24Z', '#A87322') +
    fill('M24 6L27 14H21Z', GOLD) +
    fill('M14.6 36L4.6 27.4C3.6 26.6 4.4 25 5.6 25.4L18 29Z', '#A87322') +
    stroke('M31 26C40 24 41 38 33.6 43', '#8A5A14', 3) +
    [40.6, 52.4]
      .map(
        (x) =>
          fill(`M${x - 5.6} 40.6H${x + 5.6}L${x + 3.6} 53H${x - 3.6}Z`, '#FFFFFF') +
          fill(`M${x - 5.2} 43.4H${x + 5.2}L${x + 4.5} 47.6H${x - 4.5}Z`, '#0E7C62') +
          oval(x, 40.8, 5.6, 1.5, '#6B3B1F') +
          stroke(`M${x - 3.6} 53H${x + 3.6}`, '#C9BDA7', 1.4),
      )
      .join(''),
  sofa:
    box(10, 17, 44, 22, 6, GREEN) +
    box(5, 28, 12, 21, 5, GREEN) +
    box(47, 28, 12, 21, 5, GREEN) +
    box(14, 33, 17.6, 13, 4, '#1F9077') +
    box(32.4, 33, 17.6, 13, 4, '#1F9077') +
    box(5, 45, 54, 6, 3, '#064A3B') +
    box(10, 50, 4.6, 5, 1.4, '#9C6A20') +
    box(49.4, 50, 4.6, 5, 1.4, '#9C6A20') +
    turn(-8, 20, 29, box(14, 23, 12, 12, 3, '#E3B55F')) +
    turn(8, 44, 29, box(38, 23, 12, 12, 3, '#E3B55F')),
  carpet:
    box(10, 9, 44, 46, 2, '#9C2F3B') +
    box(13.6, 12.6, 36.8, 38.8, 1, '#F2DFC0') +
    box(16.4, 15.4, 31.2, 33.2, 1, '#9C2F3B') +
    [19, 27, 35, 43]
      .map(
        (y, i) =>
          fill(`M20 ${y + 5}L24 ${y}L28 ${y + 5}ZM28 ${y + 5}L32 ${y}L36 ${y + 5}ZM36 ${y + 5}L40 ${y}L44 ${y + 5}Z`, i % 2 === 0 ? '#E3B55F' : '#14342F'),
      )
      .join('') +
    [12, 18, 24, 30, 36, 42, 48, 52]
      .map((x) => stroke(`M${x} 6.4V8.6M${x} 55.4V57.6`, '#E9D7B6', 1.6))
      .join(''),

  watch:
    fill('M24 6H40L42 20H22Z', '#6A3B18') +
    fill('M22 44H42L40 58H24Z', '#6A3B18') +
    `<circle cx="32" cy="32" r="16.4" fill="url(#gold)"/>` +
    dot(32, 32, 13, '#FFFDF7') +
    [0, 90, 180, 270]
      .map((a) => turn(a, 32, 32, box(31.2, 20.6, 1.6, 3.6, 0.8, '#8A5A14')))
      .join('') +
    stroke('M32 32V24M32 32L38 35.4', '#16252B', 2.2) +
    dot(32, 32, 1.7, '#B98A3E') +
    box(48, 30, 4, 4, 1.4, '#B98A3E'),
  gold_bar:
    fill('M20 22H50L57 44H27Z', '#F3CF80') +
    fill('M20 22L7 30L14 52L27 44Z', '#B07A28') +
    fill('M14 52L27 44H57L44 52Z', '#D9A54A') +
    fill('M20 22H50L57 44H27Z', 'url(#shine)') +
    stroke('M28 28.6H47M30 33.6H49', '#A8721F', 2) +
    fill('M39 37L42 39.8L39 42.4L36 39.8Z', '#A8721F'),
  painting:
    box(8, 9, 48, 42, 3, GOLD) +
    box(12.6, 13.6, 38.8, 32.8, 1, '#F7DDB1') +
    dot(41, 22, 4.4, '#E98F3C') +
    fill('M12.6 34C22 24 30 36 40 29C45 25.6 49 28 51.4 30V46.4H12.6Z', '#C98A4B') +
    fill('M12.6 40C22 34 34 44 51.4 37V46.4H12.6Z', '#8D5A2C') +
    stroke('M22 38V29M22 29C19 27 17 28.6 16.4 30M22 29C25 27 27 28.6 27.6 30M22 29C21 26 22 25 23 24', '#1F5B3F', 2) +
    stroke('M24 9L32 3.4L40 9', '#8A5A14', 1.6),
  dagger:
    fill('M21 8H33L31.4 13L33.6 24H20.4L22.6 13Z', WOOD) +
    box(17.4, 23, 19.2, 6, 2, GOLD) +
    fill('M20 29H34C34 40 38 45.6 50 47C54 47.6 54 54 49 54.4C31 55.6 20 46 20 29Z', DARK) +
    fill('M45 46.2C49 47.4 54 47 53.6 51C53 55 48 54.6 44 54.2Z', GOLD) +
    stroke('M20.6 34H34.2M22 40H35.8', '#D8A94F', 2.2) +
    dot(27, 13.4, 1.9, '#F6D793') +
    dot(27, 18.8, 1.9, '#F6D793'),
  falcon:
    fill('M28 8C36 6 42 11 41 19C47 25 49 34 46 43L40 56L36 47C28 47 22 42 22 34C22 26 25 23 24 17C23.6 12 25 9 28 8Z', 'url(#feather)') +
    fill('M41 20C47 26 49 34 46 43L40 56L36.6 47.4C42 40 43 30 41 20Z', '#5B3A20') +
    fill('M28 24C26 30 26 38 31 44C35 40 36 30 33 24Z', '#F6EBDA') +
    stroke('M29 29L30 31M32 32L33 34M29 35L30 37', '#A77B4C', 1.7) +
    fill('M27 8.6C33 5.6 41 9 41 17C36 20 30 18 26 14Z', '#9C2F3B') +
    stroke('M34 7.4C35 3.6 38 3.6 39 5', '#E3B55F', 2) +
    fill('M25 14C21.4 14 20 17 21 19.6C23 18.4 25 18.4 27 17.6Z', '#3A2A1C') +
    stroke('M31 47V52M36 47.4V52', '#D8A94F', 2.4) +
    box(18, 52, 26, 5, 2.4, GREEN),
  diamond:
    `<circle cx="32" cy="40" r="14" fill="none" stroke="url(#gold)" stroke-width="5"/>` +
    fill('M24 9H40L47 17L32 32L17 17Z', '#DDF3FA') +
    fill('M24 9H40L47 17H17Z', '#F6FDFF') +
    fill('M25.6 17H38.4L32 32Z', '#A9DCEC') +
    stroke('M24 9L25.6 17L32 32L38.4 17L40 9M17 17H47', '#6FB7CF', 1.1),
  camel:
    fill(
      'M9 20C9 16 14 14.6 17 16.4L20 18.6C21.6 21 21 24 20.6 27C20.4 30 22 32 24.4 31C27 24 31 18.6 35 18.6C39.6 18.6 43 25 46 30C50 31 53 34 53.4 39L54.4 45L52.4 45.6L50.4 40.6L49.6 56H45.6L44.6 43C40 45 33 45 29 43L28 56H24L23 41C17 39 14.6 33 15 26C15.2 24 14 23 12.4 23C10 23 9 22 9 20Z',
      'url(#camel)',
    ) +
    fill('M30 24C31.6 20.6 33.4 18.6 35 18.6C38 18.6 41 22 43 25.6C39 28.6 34 28 30 24Z', '#9C2F3B') +
    stroke('M31 26.4C35 29 40 28.6 43.6 26.6', '#E3B55F', 1.6) +
    dot(13, 18.4, 0.9, '#3A2A1C') +
    stroke('M18 16L18.6 13.4', '#A8763F', 2),

  seeds: sack(
    WOOD,
    '#6A3B18',
    box(21, 27, 22, 18, 3, IVORY) +
      stroke('M32 42V34', '#2E7D3A', 2.3) +
      fill('M32 35C26 35 25 31 25 29.6C30 29.4 32 32 32 35ZM32 35C38 35 39 31 39 29.6C34 29.4 32 32 32 35Z', '#46A24A'),
  ),
  wheat:
    [
      [32, 0],
      [20, -14],
      [44, 14],
    ]
      .map(([x = 0, a = 0]) =>
        turn(
          a,
          x,
          54,
          stroke(`M${x} 55V26`, '#B98A3E', 2.2) +
            [12, 17.4, 22.8, 28.2]
              .map(
                (y) =>
                  oval(x - 3.4, y + 1.6, 2.4, 4, '#E3B55F', ` transform="rotate(-26 ${x - 3.4} ${y + 1.6})"`) +
                  oval(x + 3.4, y + 1.6, 2.4, 4, '#D19A3C', ` transform="rotate(26 ${x + 3.4} ${y + 1.6})"`),
              )
              .join('') +
            oval(x, 9.4, 2.2, 4, '#F0CB7E'),
        ),
      )
      .join('') +
    stroke('M24 44C29 47 35 47 40 44', '#8A5A14', 3),
  cocoa:
    fill('M10 38C12 22 26 10 42 12C52 14 54 22 50 32C45 45 30 54 18 50C11 48 9 44 10 38Z', BROWN) +
    fill('M16 39C18 27 28 18 40 19C47 20 48 25 45 32C41 41 30 47 21 45C16.6 44 15.4 42 16 39Z', '#F6EAD8') +
    [
      [24, 36],
      [31, 30],
      [38, 25],
      [29, 39],
      [36, 34],
    ]
      .map(([x = 0, y = 0]) => turn(-38, x, y, oval(x, y, 4, 2.7, '#8A5330')))
      .join('') +
    stroke('M46 13L51 8', '#5B7A35', 3.4),
  cotton:
    [
      [22, 26],
      [42, 24],
      [32, 38],
    ]
      .map(
        ([x = 0, y = 0]) =>
          fill(`M${x - 9} ${y + 5}L${x} ${y + 14}L${x + 9} ${y + 5}L${x} ${y + 8}Z`, '#7A5A34') +
          dot(x - 5, y, 6.4, '#FFFFFF') +
          dot(x + 5, y, 6.4, '#F1F1EC') +
          dot(x, y - 4.6, 6.6, '#FFFFFF') +
          dot(x, y + 3, 6, '#F7F6F1'),
      )
      .join('') +
    stroke('M32 52V57M22 40C23 48 28 52 32 53M42 38C41 48 36 52 32 53', '#5B7A35', 2.6),
  leather:
    fill('M20 9C24 12 40 12 44 9C46 14 50 16 56 16C54 22 50 25 49 30C48 36 52 40 55 45C49 45 45 48 43 54C37 51 27 51 21 54C19 48 15 45 9 45C12 40 16 36 15 30C14 25 10 22 8 16C14 16 18 14 20 9Z', 'url(#hide)') +
    stroke('M20 15C27 18 37 18 44 15M20 47C27 44.6 37 44.6 44 47', '#8D5627', 1.5, ' stroke-dasharray="2.4 2.6"') +
    oval(32, 31, 9, 6, '#D79A5E', ' opacity="0.55"'),
  wood:
    [
      [9, 41],
      [9, 30],
      [9, 19],
    ]
      .map(
        ([x = 0, y = 0], i) =>
          box(x + (i % 2 === 0 ? 0 : 3), y, 45, 9.6, 2, WOOD) +
          oval(x + (i % 2 === 0 ? 4.4 : 7.4), y + 4.8, 3, 4, '#F0D3A4') +
          oval(x + (i % 2 === 0 ? 4.4 : 7.4), y + 4.8, 1.3, 1.8, '#B07B3F') +
          stroke(`M${x + 16} ${y + 3.4}H${x + 38}M${x + 14} ${y + 6.6}H${x + 32}`, '#9A6530', 1.1),
      )
      .join(''),
  plastic: sack(
    '#E9EEF0',
    '#7C8C92',
    box(21, 26, 22, 20, 3, '#FFFFFF') +
      [
        [27, 32, '#2F86CE'],
        [33, 31, '#D8452F'],
        [38, 34, '#E3B55F'],
        [29, 38, '#46A24A'],
        [35, 40, '#2F86CE'],
      ]
        .map(([x, y, c]) => dot(Number(x), Number(y), 2.5, String(c)))
        .join(''),
  ),
  glass:
    turn(-6, 32, 32, box(13, 9, 28, 44, 1.6, '#A9DCEC', ' opacity="0.75"')) +
    turn(5, 32, 32, box(22, 11, 28, 44, 1.6, '#D5F0F8', ' opacity="0.82"')) +
    stroke('M30 22L38 14M31 32L46 17M34 42L45 31', '#FFFFFF', 2.4) +
    box(12, 52, 40, 4.4, 2, WOOD),
  chips:
    [15, 23, 31, 39, 47]
      .map((p) => stroke(`M${p + 1} 7V57M7 ${p + 1}H57`, '#C39A4C', 2.4))
      .join('') +
    box(12, 12, 40, 40, 5, DARK) +
    box(20, 20, 24, 24, 3, '#0E7C62') +
    stroke('M26 38V28H38V38M26 33H38', '#F6D793', 2.3) +
    dot(17, 17, 1.7, '#F6D793'),
  steel:
    [
      [7, 41],
      [13, 28.6],
      [19, 16.2],
    ]
      .map(
        ([x = 0, y = 0]) =>
          fill(`M${x} ${y}L${x + 6} ${y - 4.4}H${x + 38}L${x + 32} ${y}Z`, '#DCE5E8') +
          box(x, y, 32, 3.4, 0.6, '#A9BAC0') +
          box(x + 1.4, y + 3.4, 29.2, 4.8, 0, '#7D9097') +
          box(x, y + 8.2, 32, 3.4, 0.6, '#A9BAC0') +
          fill(`M${x + 32} ${y}L${x + 38} ${y - 4.4}V${y + 7.2}L${x + 32} ${y + 11.6}Z`, '#5F737A'),
      )
      .join(''),
  cement: sack(
    '#B9BFBE',
    '#7C8583',
    box(20, 27, 24, 18, 2.6, '#F4F4F0') +
      fill('M24 41L29 32L33 38L36 34L40 41Z', '#7C8583') +
      dot(38, 31.4, 1.8, '#E3B55F'),
  ),

  fuel:
    fill('M14 14C14 10 50 10 50 14V50C50 54.6 14 54.6 14 50Z', '#C8452F') +
    oval(32, 14, 18, 4, '#E4694F') +
    dot(40, 13.6, 2, '#7C2114') +
    stroke('M14 26C14 30 50 30 50 26M14 38C14 42 50 42 50 38', '#8F2B1B', 2.6) +
    fill('M32 29.6C35.4 34 37 36.4 37 38.8A5 5 0 0 1 27 38.8C27 36.4 28.6 34 32 29.6Z', '#FFE6B4'),
  medical:
    box(8, 17, 48, 36, 5, '#FFFFFF') +
    box(8, 17, 48, 11, 5, '#17A398') +
    box(8, 23, 48, 5, 0, '#17A398') +
    stroke('M25 17V13A3 3 0 0 1 28 10H36A3 3 0 0 1 39 13V17', '#0C7D74', 3.4) +
    box(28.4, 31, 7.2, 18, 1.6, '#D8452F') +
    box(23, 36.4, 18, 7.2, 1.6, '#D8452F'),
  books:
    box(9, 42, 46, 10.6, 2.6, '#0E7C62') +
    box(13, 44.6, 40, 5.4, 1, '#FBF6EA') +
    box(12, 30.6, 42, 10.6, 2.6, '#B5485F') +
    box(16, 33.2, 36, 5.4, 1, '#FBF6EA') +
    box(8, 19, 44, 10.6, 2.6, '#2F6FB4') +
    box(12, 21.6, 38, 5.4, 1, '#FBF6EA') +
    fill('M38 19H45V13L41.5 15.6L38 13Z', '#E3B55F'),
  linen:
    [
      [42, '#EFE7D8'],
      [31.4, '#CDE6DF'],
      [20.8, '#FFFFFF'],
    ]
      .map(
        ([y, c]) =>
          box(9, Number(y), 46, 10.4, 4.6, String(c)) +
          stroke(`M14 ${Number(y) + 5.2}H50`, '#BCC8C4', 1.3),
      )
      .join('') +
    box(28, 15, 8, 39, 1.4, '#E3B55F', ' opacity="0.92"') +
    fill('M32 15C27 7 19 10 24 15ZM32 15C37 7 45 10 40 15Z', GOLD),
  spares:
    `<g transform="translate(26 30)">` +
    [0, 45, 90, 135, 180, 225, 270, 315]
      .map((a) => `<rect x="-3.6" y="-19" width="7.2" height="9" rx="1.6" fill="#7C8C92" transform="rotate(${a})"/>`)
      .join('') +
    `<circle r="13.4" fill="url(#steel)"/><circle r="5.6" fill="#F4F6F6"/></g>` +
    `<g transform="translate(46 45)">` +
    [0, 60, 120, 180, 240, 300]
      .map((a) => `<rect x="-2.6" y="-12" width="5.2" height="6" rx="1.2" fill="#B07A28" transform="rotate(${a})"/>`)
      .join('') +
    `<circle r="8.6" fill="url(#gold)"/><circle r="3.4" fill="#FFF8EA"/></g>`,
};

const linear = (id: string, from: string, to: string) =>
  `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient>`;

const DEFS = [
  linear('ivory', '#FFFFFF', '#EBE2D0'),
  linear('gold', '#F6D793', '#C48B33'),
  linear('green', '#17917A', '#075247'),
  linear('wood', '#D9A468', '#A46C33'),
  linear('brown', '#8A5330', '#4B2A15'),
  linear('steel', '#C9D5D8', '#84979D'),
  linear('dark', '#33474F', '#16252B'),
  linear('blue', '#4FA7EC', '#1E67B4'),
  linear('honey', '#F9C04A', '#CF7C12'),
  linear('amber', '#F4C987', '#C57F2B'),
  linear('screen', '#1D9C86', '#0B4C6B'),
  linear('feather', '#C39A6C', '#7D5531'),
  linear('camel', '#DDB27C', '#B17F47'),
  linear('hide', '#C98A4B', '#9A602C'),
  `<linearGradient id="shine" x1="0" y1="0" x2="1" y2="0.6"><stop offset="0.3" stop-color="#FFFFFF" stop-opacity="0"/><stop offset="0.45" stop-color="#FFFFFF" stop-opacity="0.55"/><stop offset="0.6" stop-color="#FFFFFF" stop-opacity="0"/></linearGradient>`,
  `<filter id="soft" x="-30%" y="-80%" width="160%" height="260%"><feGaussianBlur stdDeviation="1.5"/></filter>`,
].join('');

/** السلعة وتحتها ظل أرضي خفيف. */
export const goodArt = (id: string, size: number): string => {
  const glyph = (GOOD_ART as Readonly<Record<string, string>>)[id] ?? '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 64 64"><defs>${DEFS}</defs><ellipse cx="32" cy="55.4" rx="21" ry="3" fill="#2B2114" opacity="0.2" filter="url(#soft)"/>${glyph}</svg>`;
};
