/**
 * حركة أسعار محددة سلفاً لكل يوم وموضوع: نفس اليوم يعطي نفس السعر في كل قراءة، فالرسم البياني
 * يعرض أسعاراً بيع بها فعلاً وليس منحنى مصنوعاً، ولا يوجد اتجاه صاعد مضمون.
 */

/**
 * الخادم يركّب هنا دالة بمفتاح سري من قاعدته، فلا يُحسب سعر بكرة من الكود المنشور.
 * بدونها تبقى الأرقام ثابتة ومعروفة، وهذا ما تحتاجه الاختبارات والمحاكاة.
 */
let keyed: ((text: string) => number) | null = null;
export const keyNoise = (unit: ((text: string) => number) | null): void => {
  keyed = unit;
};

function hash(text: string): number {
  let value = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    value ^= text.charCodeAt(index);
    value = Math.imul(value, 0x01000193);
  }
  value ^= value >>> 15;
  value = Math.imul(value, 0x2c1b3c6d);
  value ^= value >>> 12;
  return value >>> 0;
}

/** عدد ثابت من 0 إلى 1 لكل نص. */
export const unitOf = (seed: string): number =>
  keyed === null ? hash(seed) / 0xffffffff : keyed(seed);

/** موجة ناعمة بين ‎-1 و1: مرتكز عشوائي كل `span` أيام وتدرّج سلس بينها. */
export function wave(seed: string, day: number, span = 6): number {
  const step = Math.floor(day / span);
  const inside = day / span - step;
  const from = unitOf(`${seed}:${step}`) * 2 - 1;
  const to = unitOf(`${seed}:${step + 1}`) * 2 - 1;
  const eased = inside * inside * (3 - 2 * inside);
  return from + (to - from) * eased;
}

const DAY_MS = 86_400_000;
/** رقم اليوم بتوقيت الرياض (UTC+3 طوال السنة). */
export const dayIndex = (at: Date): number => Math.floor((at.getTime() + 3 * 3_600_000) / DAY_MS);
export const dayOfIndex = (day: number): Date => new Date(day * DAY_MS - 3 * 3_600_000);
