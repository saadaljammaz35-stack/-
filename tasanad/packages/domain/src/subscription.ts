/**
 * دورة حياة اشتراك التاجر في تسنّد.
 * - الاشتراك السنوي يبدأ من تاريخ تسليم النظام الفعلي، لا من تاريخ الدفع.
 * - بعد الانتهاء: مهلة ١٥ يومًا يمكن التجديد خلالها مع استمرار الخدمة.
 * - بعد المهلة: إيقاف الخدمات مع الاحتفاظ بالبيانات ٩٠ يومًا.
 * - بعد فترة الاحتفاظ: يصبح الحساب مؤهلًا للحذف، ولا يُحذف إلا بعد اعتماد يدوي ومراجعة الاستثناءات النظامية.
 */
export const GRACE_DAYS = 15;
export const RETENTION_DAYS = 90;
export const RENEWAL_REMINDER_DAYS = [30, 14, 7, 1] as const;
export const DELETION_WARNING_DAYS = [30, 7, 1] as const;

const DAY_MS = 86_400_000;

export type SubscriptionPhase =
  | 'AWAITING_PAYMENT'
  | 'AWAITING_DELIVERY'
  | 'ACTIVE'
  | 'GRACE'
  | 'SUSPENDED'
  | 'RETENTION_EXPIRED'
  | 'CANCELLED';

export interface SubscriptionTimeline {
  paidAt: Date | null;
  startsAt: Date | null;
  endsAt: Date | null;
  cancelledAt?: Date | null;
}

/** يضيف سنة ميلادية؛ ٢٩ فبراير يصبح ٢٨ فبراير. */
export function addYearsUtc(d: Date, years: number): Date {
  const out = new Date(d.getTime());
  const month = out.getUTCMonth();
  out.setUTCFullYear(out.getUTCFullYear() + years);
  if (out.getUTCMonth() !== month) out.setUTCDate(0);
  return out;
}

export function addDays(d: Date, days: number): Date {
  return new Date(d.getTime() + days * DAY_MS);
}

export function termFromDelivery(deliveredAt: Date): { startsAt: Date; endsAt: Date } {
  return { startsAt: deliveredAt, endsAt: addYearsUtc(deliveredAt, 1) };
}

export function graceEndsAt(endsAt: Date): Date {
  return addDays(endsAt, GRACE_DAYS);
}

export function retentionEndsAt(endsAt: Date): Date {
  return addDays(endsAt, GRACE_DAYS + RETENTION_DAYS);
}

export function phaseAt(t: SubscriptionTimeline, now: Date): SubscriptionPhase {
  if (t.cancelledAt && t.cancelledAt <= now && !t.endsAt) return 'CANCELLED';
  if (!t.paidAt) return 'AWAITING_PAYMENT';
  if (!t.startsAt || !t.endsAt) return 'AWAITING_DELIVERY';
  if (now < t.endsAt) return 'ACTIVE';
  if (now < graceEndsAt(t.endsAt)) return 'GRACE';
  if (now < retentionEndsAt(t.endsAt)) return 'SUSPENDED';
  return 'RETENTION_EXPIRED';
}

/** هل تعمل خدمات التاجر (الكاشير، المتجر، الشاشات)؟ */
export function servicesEnabled(phase: SubscriptionPhase): boolean {
  return phase === 'ACTIVE' || phase === 'GRACE';
}

/** هل يمكن استعادة البيانات بالتجديد؟ */
export function restorable(phase: SubscriptionPhase): boolean {
  return phase === 'ACTIVE' || phase === 'GRACE' || phase === 'SUSPENDED';
}

/**
 * المدة الجديدة عند التجديد:
 * - قبل الانتهاء أو خلال المهلة: تستمر من تاريخ الانتهاء السابق (بدون فجوة وبدون خسارة أيام).
 * - بعد الإيقاف (خلال فترة الاحتفاظ): تبدأ من تاريخ إعادة التفعيل.
 */
export function renewalTerm(current: { endsAt: Date }, renewedAt: Date): { startsAt: Date; endsAt: Date } {
  const phase = phaseAt({ paidAt: renewedAt, startsAt: renewedAt, endsAt: current.endsAt }, renewedAt);
  if (phase === 'ACTIVE' || phase === 'GRACE') {
    return { startsAt: current.endsAt, endsAt: addYearsUtc(current.endsAt, 1) };
  }
  if (phase === 'SUSPENDED') {
    return { startsAt: renewedAt, endsAt: addYearsUtc(renewedAt, 1) };
  }
  throw new Error('SUBSCRIPTION_NOT_RESTORABLE');
}

export function daysBetween(a: Date, b: Date): number {
  return Math.floor((b.getTime() - a.getTime()) / DAY_MS);
}

/** التنبيهات المستحقة في يوم معين (يستدعيها العامل الخلفي يوميًا، مع منع التكرار بمفتاح فريد). */
export function dueLifecycleNotices(t: SubscriptionTimeline, now: Date): string[] {
  if (!t.endsAt) return [];
  const notices: string[] = [];
  const daysToEnd = daysBetween(now, t.endsAt);
  for (const d of RENEWAL_REMINDER_DAYS) if (daysToEnd === d) notices.push(`RENEWAL_REMINDER_${d}`);
  const phase = phaseAt(t, now);
  if (phase === 'GRACE' && daysBetween(t.endsAt, now) === 0) notices.push('GRACE_STARTED');
  if (phase === 'SUSPENDED' && daysBetween(graceEndsAt(t.endsAt), now) === 0) notices.push('SERVICES_SUSPENDED');
  if (phase === 'SUSPENDED') {
    const daysToPurge = daysBetween(now, retentionEndsAt(t.endsAt));
    for (const d of DELETION_WARNING_DAYS) if (daysToPurge === d) notices.push(`DELETION_WARNING_${d}`);
  }
  return notices;
}
