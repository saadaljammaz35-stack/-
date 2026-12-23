/** حصص الشركات (القسم 19): أجزاء دقيقة من المليون، ومجموعها 100% دائماً. */
export const SHARE_SCALE = 1_000_000n;
/** أصغر جزء يُعرض للبيع: جزء من عشرة آلاف من شركة ما زادت رأس مالها. */
export const SHARE_LOT = 100n;

export const sharePpm = (shares: bigint, total: bigint): number =>
  total === 0n ? 0 : Number((shares * SHARE_SCALE) / total);

/** قيمة حصة من حقوق الملكية، لأقرب هللة للأسفل، فلا يزيد مجموع الحصص عن الأصل. */
export const shareValueMinor = (equityMinor: bigint, shares: bigint, total: bigint): bigint =>
  equityMinor <= 0n || total === 0n ? 0n : (equityMinor * shares) / total;

/** أسهم جديدة عند زيادة رأس المال بالقيمة العادلة: لا يكسب أحد من تخفيف غيره. */
export function sharesForRaise(raiseMinor: bigint, equityMinor: bigint, total: bigint): bigint {
  const base = equityMinor > 0n ? equityMinor : 1n;
  return (raiseMinor * total) / base;
}
