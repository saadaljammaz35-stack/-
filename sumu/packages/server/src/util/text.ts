import { toLatinDigits } from '@sumu/economy';

/** يوحّد كتابة الاسم للبحث والمقارنة: همزات وتشكيل وتطويل وحالة الحروف والأرقام. */
export function searchKey(text: string): string {
  return toLatinDigits(text)
    .normalize('NFKC')
    .replace(/[\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06ed\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/ة/g, 'ه')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** سطر واحد مختصر من نص طويل، للإشعارات والقوائم. */
export function excerpt(text: string, max = 60): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length <= max ? line : `${line.slice(0, max - 1).trimEnd()}…`;
}

const RESERVED = [
  'سمو',
  'سمو اللعبه',
  'بنك سمو',
  'النظام',
  'الاداره',
  'اداره سمو',
  'الدعم',
  'الدعم الفني',
  'مشرف',
  'المشرف',
  'الحكومه',
  'البنك المركزي',
  'sumu',
  'admin',
  'administrator',
  'system',
  'support',
  'moderator',
];

/** يمنع انتحال صفة اللعبة أو الدعم أو الجهات الحكومية داخلها. */
export function isReservedName(name: string): boolean {
  const key = searchKey(name)
    .replace(/[^\p{L}\p{N} ]/gu, '')
    .trim();
  return key === '' || RESERVED.includes(key);
}
