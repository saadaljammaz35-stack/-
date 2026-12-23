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
import { homeCard } from './home-card.ts';
import { bankCard, transferStrip } from './skyline.ts';

const root = join(import.meta.dirname, '../..');
const assets = join(root, 'apps/mobile/assets');
const icons = join(assets, 'icons');
const avatars = join(assets, 'avatars');
const images = join(assets, 'images');
for (const folder of [icons, avatars, images]) {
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
await card('bank-card', bankCard(), 395);
await card('transfer-strip', transferStrip(), 393);
await card('home-card', homeCard(), 374);

for (const id of Object.keys(APP_ICONS) as (keyof typeof APP_ICONS)[]) {
  await sharp(Buffer.from(appIcon(id, 256))).webp({ quality: 94, alphaQuality: 100, effort: 6, smartSubsample: true }).toFile(join(icons, `${id}.webp`));
}
for (const key of AVATAR_KEYS) {
  await sharp(Buffer.from(avatar(key, 288))).webp({ lossless: true, effort: 6 }).toFile(join(avatars, `${key}.webp`));
}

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
import type { AvatarKeyDto, ModuleId } from '@sumu/contracts';
import type { ImageSourcePropType } from 'react-native';

export const appIcons: Readonly<Record<ModuleId, ImageSourcePropType>> = {
${list(Object.keys(APP_ICONS), 'icons')}
};

export const avatarArt: Readonly<Record<AvatarKeyDto, ImageSourcePropType>> = {
${list(AVATAR_KEYS, 'avatars')}
};

export const cardArt = {
  bank: require('../../assets/images/bank-card.webp') as ImageSourcePropType,
  transfer: require('../../assets/images/transfer-strip.webp') as ImageSourcePropType,
  home: require('../../assets/images/home-card.webp') as ImageSourcePropType,
};
`,
);
// Metro يحفظ بصمة الصورة مع تحويلها ولا ينتبه لنسخ الكثافات، فذاكرته القديمة تطلّع روابط لملفات مالها وجود.
await rm(join(tmpdir(), 'metro-cache'), { recursive: true, force: true });
console.log('الأصول جاهزة في apps/mobile/assets');
