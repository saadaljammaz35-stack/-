/**
 * يرسم كل أصول الجوال من مصادرها المتجهة: `pnpm art`.
 * المخرجات محفوظة في المستودع حتى لا يحتاج بناء التطبيق لهذه الخطوة.
 */
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { LOGO_ACCENT, LOGO_BODY } from '../../packages/ui/src/logo.ts';
import { APP_ICONS, appIcon } from './app-icons.ts';
import { AVATAR_KEYS, avatar } from './avatars.ts';
import { GOOD_ART, goodArt } from './goods.ts';
import { homeCard } from './home-card.ts';
import { CARD_LOOKS, recolour } from './looks.ts';
import { CITY_ART, cityArt, PROPERTY_ART, propertyArt } from './places.ts';
import { bankCard, transferStrip } from './skyline.ts';
import { VEHICLE_ART, vehicleArt } from './vehicles.ts';
import { wallpaper, WALLPAPERS } from './wallpapers.ts';

const root = join(import.meta.dirname, '../..');
const assets = join(root, 'apps/mobile/assets');
const icons = join(assets, 'icons');
const avatars = join(assets, 'avatars');
const images = join(assets, 'images');
const goods = join(assets, 'goods');
const property = join(assets, 'property');
const cities = join(assets, 'cities');
const vehicles = join(assets, 'vehicles');
const wallpapers = join(assets, 'wallpapers');
for (const folder of [icons, avatars, images, goods, property, cities, vehicles, wallpapers]) {
  await rm(folder, { recursive: true, force: true });
  await mkdir(folder, { recursive: true });
}

/** ثلاث كثافات. الأساس بعرض النقاط على شاشة 414. */
async function card(name: string, art: { svg: string; width: number; height: number }, points: number) {
  for (const scale of [1, 2, 3]) {
    const width = Math.round(points * scale);
    const suffix = scale === 1 ? '' : `@${scale}x`;
    await sharp(Buffer.from(art.svg), { density: Math.min(2400, (72 * width * 1.5) / art.width) })
      .resize({ width })
      .webp({ quality: 88, effort: 6, smartSubsample: true })
      .toFile(join(images, `${name}${suffix}.webp`));
  }
  // حزمة الويب ما تختار الكثافة بنفسها، فلها نسخة وحدة بأعلى دقة.
  await copyFile(join(images, `${name}@3x.webp`), join(images, `${name}.web.webp`));
}
const picture = (svg: string, folder: string, name: string) =>
  sharp(Buffer.from(svg)).webp({ quality: 92, alphaQuality: 100, effort: 6, smartSubsample: true }).toFile(join(folder, `${name}.webp`));
const APP_IDS = Object.keys(APP_ICONS) as (keyof typeof APP_ICONS)[];
const PROPERTY_IDS = Object.keys(PROPERTY_ART) as (keyof typeof PROPERTY_ART)[];
const VEHICLE_IDS = Object.keys(VEHICLE_ART) as (keyof typeof VEHICLE_ART)[];
await Promise.all([
  card('bank-card', bankCard(), 395),
  card('transfer-strip', transferStrip(), 393),
  card('home-card', homeCard(), 374),
  ...CARD_LOOKS.flatMap(({ id, base }) => [
    card(`bank-${id}`, recolour(bankCard(), base), 395),
    card(`home-${id}`, recolour(homeCard(), base), 374),
  ]),
  ...APP_IDS.map((id) =>
    sharp(Buffer.from(appIcon(id, 256))).webp({ quality: 94, alphaQuality: 100, effort: 6, smartSubsample: true }).toFile(join(icons, `${id}.webp`)),
  ),
  ...AVATAR_KEYS.map((key) =>
    sharp(Buffer.from(avatar(key, 288))).webp({ lossless: true, effort: 6 }).toFile(join(avatars, `${key}.webp`)),
  ),
  ...Object.keys(GOOD_ART).map((id) => picture(goodArt(id, 264), goods, id)),
  ...PROPERTY_IDS.map((id) => picture(propertyArt(id, 900), property, id)),
  ...CITY_ART.map((id) => picture(cityArt(id, 900), cities, id)),
  ...VEHICLE_IDS.map((id) => picture(vehicleArt(id, 720), vehicles, id)),
  ...WALLPAPERS.flatMap((id) => [
    picture(wallpaper(id, 'deep'), wallpapers, `${id}_deep`),
    picture(wallpaper(id, 'light'), wallpapers, `${id}_light`),
  ]),
]);

/** الشعار على لوحة مربعة بعرض نسبي، للأيقونة التكيفية وشاشة البداية. */
function mark(canvas: number, share: number, body: string, accent: string, background?: string) {
  const width = canvas * share;
  const scale = width / 1146;
  const height = 586 * scale;
  const place = `translate(${(canvas - width) / 2} ${(canvas - height) / 2}) scale(${scale}) translate(-196 -224)`;
  const plate = background === undefined ? '' : `<rect width="${canvas}" height="${canvas}" fill="${background}"/>`;
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${canvas}" height="${canvas}" viewBox="0 0 ${canvas} ${canvas}">${plate}<g transform="${place}"><path fill="${body}" fill-rule="evenodd" d="${LOGO_BODY}"/><path fill="${accent}" d="${LOGO_ACCENT}"/></g></svg>`,
  );
}

// أيقونة iOS والمتاجر هي الملف المعتمد نفسه بلا تعديل غير المقاس.
const approved = await readFile(join(root, 'docs/spec/visuals/02-SUMU-Icon.png')).catch(() => null);
if (approved === null) {
  console.log('الأيقونة المعتمدة 02 غير موجودة هنا، فأبقيت icon.png الموجودة');
} else {
  await sharp(approved).resize(1024, 1024, { kernel: 'lanczos3' }).flatten({ background: '#024D42' }).png({ compressionLevel: 9 }).toFile(join(assets, 'icon.png'));
}
// أندرويد يقص الأيقونة بأشكال مختلفة، فالشعار يبقى داخل دائرة 66 من 108.
await sharp(mark(1024, 0.525, '#FDF8F2', '#E2B05C')).png().toFile(join(assets, 'adaptive-foreground.png'));
await sharp(mark(1024, 0.525, '#FFFFFF', '#FFFFFF')).png().toFile(join(assets, 'adaptive-monochrome.png'));
await sharp(mark(1024, 0.92, '#045042', '#BF9345')).png().toFile(join(assets, 'splash.png'));
await sharp(mark(192, 0.8, '#FDF8F2', '#E2B05C', '#024D42')).png().toFile(join(assets, 'favicon.png'));

const list = (names: readonly string[], folder: string) =>
  names.map((name) => `  ${name}: require('../../assets/${folder}/${name}.webp'),`).join('\n');
await writeFile(
  join(root, 'apps/mobile/src/theme/art.ts'),
  `// ملف مولّد من design/art/build.ts (pnpm art). لا يُعدّل باليد.
import type { AvatarKeyDto, ModuleId, Wallpaper } from '@sumu/contracts';
import type { ImageSourcePropType } from 'react-native';

export const appIcons: Readonly<Record<ModuleId, ImageSourcePropType>> = {
${list(Object.keys(APP_ICONS), 'icons')}
};

export const avatarArt: Readonly<Record<AvatarKeyDto, ImageSourcePropType>> = {
${list(AVATAR_KEYS, 'avatars')}
};

export const goodPictures: Readonly<Record<string, ImageSourcePropType>> = {
${list(Object.keys(GOOD_ART), 'goods')}
};

export const propertyPictures: Readonly<Record<string, ImageSourcePropType>> = {
${list(PROPERTY_IDS, 'property')}
};

export const cityPictures: Readonly<Record<string, ImageSourcePropType>> = {
${list(CITY_ART, 'cities')}
};

export const vehiclePictures: Readonly<Record<string, ImageSourcePropType>> = {
${list(VEHICLE_IDS, 'vehicles')}
};

/** deep لشاشة القفل، وlight شفافة خلف تطبيقات الرئيسية. */
export const wallpaperArt: Readonly<
  Record<Wallpaper, { readonly deep: ImageSourcePropType; readonly light: ImageSourcePropType }>
> = {
${WALLPAPERS.map(
  (id) =>
    `  ${id}: {\n    deep: require('../../assets/wallpapers/${id}_deep.webp'),\n    light: require('../../assets/wallpapers/${id}_light.webp'),\n  },`,
).join('\n')}
};

export const cardArt = {
  bank: require('../../assets/images/bank-card.webp') as ImageSourcePropType,
  transfer: require('../../assets/images/transfer-strip.webp') as ImageSourcePropType,
  home: require('../../assets/images/home-card.webp') as ImageSourcePropType,
};

/** بطاقات المتجر: نفس الرسم بلون المقتنى. */
export const cardLooks: Readonly<
  Record<string, { readonly bank: ImageSourcePropType; readonly home: ImageSourcePropType }>
> = {
${CARD_LOOKS.map(
  ({ id }) =>
    `  ${id}: {\n    bank: require('../../assets/images/bank-${id}.webp'),\n    home: require('../../assets/images/home-${id}.webp'),\n  },`,
).join('\n')}
};
`,
);
// Metro يحفظ بصمة الصورة مع تحويلها ولا ينتبه لنسخ الكثافات، فذاكرته القديمة تطلّع روابط لملفات مالها وجود.
await rm(join(tmpdir(), 'metro-cache'), { recursive: true, force: true });
console.log('الأصول جاهزة في apps/mobile/assets');
