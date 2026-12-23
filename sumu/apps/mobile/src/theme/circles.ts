import type { AvatarKeyDto } from '@sumu/contracts';

/**
 * لون دائرة الحرف يتبع الصورة الرمزية، فيبقى ثابتاً لكل لاعب أينما ظهر.
 * نورة وعمر وريم في عالم العرض يأخذون ألوان الصورة 05.
 */
export const circleColors: Readonly<Record<AvatarKeyDto, string>> = {
  star: '#D1E6D3',
  camel: '#E9E0C8',
  palm: '#C1CFDE',
  falcon: '#F0D9BF',
  dallah: '#E3D5E6',
  tower: '#CFE4EA',
  tent: '#EBD3CD',
  wave: '#CBE3DF',
};
