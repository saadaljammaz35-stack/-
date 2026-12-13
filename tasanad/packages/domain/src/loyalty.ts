import type { Halalas } from './money.js';

/**
 * الولاء والمكافآت وبطاقات الهدايا: قواعد حسابية بحتة.
 * منع الصرف المكرر يتم في قاعدة البيانات (تحديث مشروط + سجل حركات بمفتاح فريد).
 */
export interface PointsProgram {
  /** نقاط لكل ريال مدفوع */
  pointsPerRiyal: number;
  /** قيمة النقطة بالهللات عند الاستبدال */
  pointValue: Halalas;
  minRedeemPoints: number;
  expiryDays: number | null;
}

export function pointsEarned(paid: Halalas, program: PointsProgram): number {
  if (paid <= 0) return 0;
  return Math.floor((paid / 100) * program.pointsPerRiyal);
}

export function pointsRedemptionValue(points: number, program: PointsProgram): Halalas {
  if (points < program.minRedeemPoints) return 0;
  return points * program.pointValue;
}

export interface StampsProgram {
  stampsRequired: number;
  eligibleProductIds: string[] | null;
}

/** اشترِ ٩ واحصل على العاشر مجانًا: stampsRequired = 9 */
export function stampsAfterPurchase(current: number, eligibleQty: number, program: StampsProgram): { stamps: number; rewardsEarned: number } {
  const total = current + eligibleQty;
  const rewards = Math.floor(total / program.stampsRequired);
  return { stamps: total % program.stampsRequired, rewardsEarned: rewards };
}

export type Tier = 'BRONZE' | 'SILVER' | 'GOLD' | 'PLATINUM' | 'DIAMOND';

export const DEFAULT_TIER_THRESHOLDS: Record<Tier, Halalas> = {
  BRONZE: 0,
  SILVER: 100_000,
  GOLD: 300_000,
  PLATINUM: 750_000,
  DIAMOND: 1_500_000,
};

export function tierFor(spend: Halalas, thresholds: Record<Tier, Halalas> = DEFAULT_TIER_THRESHOLDS): Tier {
  const order: Tier[] = ['DIAMOND', 'PLATINUM', 'GOLD', 'SILVER', 'BRONZE'];
  for (const t of order) if (spend >= thresholds[t]) return t;
  return 'BRONZE';
}

export type CustomerSegment = 'NEW' | 'RETURNING' | 'VIP' | 'LAPSED' | 'HIGH_SPENDER';

export interface SegmentRules {
  newWithinDays: number;
  returningMinOrders: number;
  vipMinOrders: number;
  lapsedAfterDays: number;
  highSpenderMin: Halalas;
}

export const DEFAULT_SEGMENT_RULES: SegmentRules = {
  newWithinDays: 30,
  returningMinOrders: 2,
  vipMinOrders: 10,
  lapsedAfterDays: 60,
  highSpenderMin: 200_000,
};

/** تصنيف العملاء بقواعد حسابية قابلة للتخصيص (بدون ذكاء اصطناعي). */
export function segmentsFor(
  c: { firstSeenAt: Date; lastOrderAt: Date | null; orderCount: number; totalSpent: Halalas },
  now: Date,
  rules: SegmentRules = DEFAULT_SEGMENT_RULES,
): CustomerSegment[] {
  const out: CustomerSegment[] = [];
  const day = 86_400_000;
  if (now.getTime() - c.firstSeenAt.getTime() <= rules.newWithinDays * day) out.push('NEW');
  if (c.orderCount >= rules.returningMinOrders) out.push('RETURNING');
  if (c.orderCount >= rules.vipMinOrders) out.push('VIP');
  if (c.lastOrderAt && now.getTime() - c.lastOrderAt.getTime() > rules.lapsedAfterDays * day) out.push('LAPSED');
  if (c.totalSpent >= rules.highSpenderMin) out.push('HIGH_SPENDER');
  return out;
}

/** رمز استرداد بطاقة الهدية: ١٦ خانة بدون أحرف ملتبسة، مقسمة على ٤ مجموعات. */
export function giftCardCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const b = new Uint8Array(16);
  globalThis.crypto.getRandomValues(b);
  const s = Array.from(b, (x) => alphabet[x % alphabet.length]).join('');
  return `${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}`;
}
