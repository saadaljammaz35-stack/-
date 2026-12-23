/** عروض محارف الأرقام في خط سُمُوّ العريض، بوحدة em. من جدول hmtx في ملف الخط نفسه. */
const WIDTHS: Readonly<Record<string, number>> = {
  ',': 0.265,
  '.': 0.257,
  '٬': 0.257,
  '٫': 0.257,
  '\u2212': 0.534,
  '-': 0.321,
  '+': 0.534,
  '•': 0.436,
  ' ': 0.232,
  '\u200e': 0,
};
const DIGIT = 0.574;

/** عرض نص رقمي بالنقاط عند حجم خط معيّن. الأرقام كلها بعرض واحد، فالحساب دقيق بلا قياس على الشاشة. */
export function numberWidth(text: string, fontSize: number): number {
  let em = 0;
  for (const char of text) em += WIDTHS[char] ?? DIGIT;
  return em * fontSize;
}

/** أكبر حجم خط يتسع له الرقم كاملاً: مليارات الأرصدة تصغر ولا تنقص (القسم 36). */
export function fitNumber(text: string, room: number, preferred: number, minimum = 13): number {
  const needed = numberWidth(text, 1);
  if (needed === 0) return preferred;
  return Math.max(minimum, Math.min(preferred, Math.floor((room / needed) * 10) / 10));
}
