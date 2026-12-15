import type { Halalas } from './money.js';

/**
 * بطاقات الهدايا: صيغة الرمز وحدود المبالغ والتصاميم.
 *
 * الرمز ١٦ خانة من أبجدية Crockford (بدون I و L و O و U لتفادي الالتباس) = ٨٠ بت عشوائية.
 * يُعرض بالشكل XXXX-XXXX-XXXX-XXXX، ويُقبل بأي حالة أحرف ومع أو بدون شرطات ومسافات،
 * وتُحوَّل الأحرف الملتبسة (O ← 0، I و L ← 1) قبل المطابقة.
 */
export const GIFT_CARD_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const GIFT_CARD_CODE_LENGTH = 16;

export const GIFT_CARD_LIMITS = {
  /** أقل مبلغ للبطاقة: ريال واحد */
  min: 100 as Halalas,
  /** أعلى مبلغ للبطاقة الواحدة: ٥٬٠٠٠ ريال */
  max: 500_000 as Halalas,
  /** مبالغ جاهزة في الواجهة */
  presets: [5_000, 10_000, 20_000, 50_000] as Halalas[],
} as const;

/** يحول المدخل إلى الصيغة المعيارية (١٦ خانة كبيرة بدون فواصل) أو null إذا لم يكن رمزًا صالحًا. */
export function normalizeGiftCardCode(input: string | null | undefined): string | null {
  if (typeof input !== 'string') return null;
  const s = input
    .toUpperCase()
    .replace(/[\s\-_.]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
  if (s.length !== GIFT_CARD_CODE_LENGTH) return null;
  for (const ch of s) if (!GIFT_CARD_ALPHABET.includes(ch)) return null;
  return s;
}

/** XXXX-XXXX-XXXX-XXXX */
export function formatGiftCardCode(normalized: string): string {
  return normalized.replace(/(.{4})(?=.)/g, '$1-');
}

/** آخر ٤ خانات للعرض المقنّع (•••• ABCD). */
export function giftCardLast4(normalized: string): string {
  return normalized.slice(-4);
}

/**
 * يولّد رمزًا جديدًا من مصدر عشوائية آمن يُمرَّر من الخادم (crypto.randomInt).
 * لا تولّد الرمز في الواجهة.
 */
export function generateGiftCardCode(randomInt: (maxExclusive: number) => number): string {
  let s = '';
  for (let i = 0; i < GIFT_CARD_CODE_LENGTH; i++) s += GIFT_CARD_ALPHABET[randomInt(GIFT_CARD_ALPHABET.length)];
  return s;
}

export const GIFT_CARD_DESIGNS = {
  CLASSIC: { ar: 'كلاسيكي', en: 'Classic' },
  RAMADAN: { ar: 'رمضان', en: 'Ramadan' },
  EID_FITR: { ar: 'عيد الفطر', en: 'Eid al-Fitr' },
  EID_ADHA: { ar: 'عيد الأضحى', en: 'Eid al-Adha' },
  NATIONAL_DAY: { ar: 'اليوم الوطني', en: 'National Day' },
  FOUNDING_DAY: { ar: 'يوم التأسيس', en: 'Founding Day' },
  GRADUATION: { ar: 'التخرج', en: 'Graduation' },
  WEDDING: { ar: 'الزواج', en: 'Wedding' },
  BIRTHDAY: { ar: 'عيد الميلاد', en: 'Birthday' },
  PERSONAL: { ar: 'مناسبة خاصة', en: 'Personal occasion' },
} as const;

export type GiftCardDesign = keyof typeof GIFT_CARD_DESIGNS;
export const GIFT_CARD_DESIGN_KEYS = Object.keys(GIFT_CARD_DESIGNS) as GiftCardDesign[];

/** طرق دفع ثمن البطاقة (أو ردّه عند الإلغاء). COMPLIMENTARY = بطاقة مهداة من التاجر. */
export type GiftCardFunding = 'CASH' | 'CARD_TERMINAL' | 'BANK_TRANSFER' | 'COMPLIMENTARY';
export const GIFT_CARD_FUNDING: readonly GiftCardFunding[] = ['CASH', 'CARD_TERMINAL', 'BANK_TRANSFER', 'COMPLIMENTARY'];

/** المبلغ الذي يُصرف من البطاقة لطلب: لا يتجاوز الرصيد ولا المستحق. */
export function giftCardApplicable(balance: Halalas, due: Halalas): Halalas {
  if (balance <= 0 || due <= 0) return 0;
  return Math.min(balance, due);
}
