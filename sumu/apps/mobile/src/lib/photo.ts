import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { api } from './api.ts';
import { server } from './server.ts';

export interface Photo {
  readonly id: string;
  readonly path: string;
  readonly width: number;
  readonly height: number;
}

/** حد الخادم على النص المرسل، بهامش بسيط. */
const LIMIT = 540_000;
const STEPS = [
  { side: 1_280, compress: 0.72 },
  { side: 1_080, compress: 0.6 },
  { side: 820, compress: 0.5 },
  { side: 640, compress: 0.4 },
] as const;

export class PhotoTooBig extends Error {}

export const mediaUrl = (path: string): string => `${server.get()}${path}`;

/**
 * يفتح ألبوم الجوال، يصغّر الصورة ويحولها JPEG، ثم يرفعها.
 * النسخة المصغرة ما فيها بيانات الموقع، والخادم ينظفها مرة ثانية من عنده.
 */
export async function pickPhoto(): Promise<Photo | null> {
  const picked = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsMultipleSelection: false,
    exif: false,
    quality: 1,
  });
  const asset = picked.canceled ? undefined : picked.assets[0];
  if (asset === undefined) return null;
  const { uri, width, height } = asset;
  for (const { side, compress } of STEPS) {
    const context = ImageManipulator.manipulate(uri);
    if (Math.max(width, height) > side) {
      context.resize(width >= height ? { width: side } : { height: side });
    }
    const image = await context.renderAsync();
    const { base64 } = await image.saveAsync({ base64: true, compress, format: SaveFormat.JPEG });
    const data = base64?.replace(/^data:[^,]*,/, '');
    if (data !== undefined && data.length <= LIMIT) return api('uploadMedia', { body: { data } });
  }
  throw new PhotoTooBig();
}
