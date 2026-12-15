/**
 * أنماط البحث النصي في القوائم (الطلبات، بطاقات الهدايا…).
 * - `text`: النص كما هو داخل `%…%` بعد تهريب `% _ \` (فلا تتحول لأحرف بدل).
 * - `phone`: الجوال محفوظ بصيغة ‎+9665XXXXXXXX، والتاجر يكتبه غالبًا 05XXXXXXXX
 *   (وأحيانًا بأرقام عربية أو بمفتاح الدولة): نطابق الجزء بعد الصفر/مفتاح الدولة. `null` إذا ما يشبه رقمًا.
 */
export function searchPatterns(search: string | undefined): { text: string | null; phone: string | null } {
  const s = search?.trim();
  if (!s) return { text: null, phone: null };
  const escaped = s.replace(/[\\%_]/g, (c) => `\\${c}`);
  const digits = s.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[\s\-()+]/g, '');
  const local = /^\d{4,}$/.test(digits) ? digits.replace(/^(?:00966|966|0)/, '') : '';
  return { text: `%${escaped}%`, phone: local.length >= 4 ? `%${local}%` : null };
}
