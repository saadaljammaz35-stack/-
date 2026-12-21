import { Inject, Injectable } from '@nestjs/common';
import { CONFIG, type AppConfig } from '../../config.js';
import type { Db } from '../../db/db.service.js';

export interface OutboxMessage {
  tenantId?: string | null;
  channel: 'SMS' | 'EMAIL' | 'WHATSAPP' | 'PUSH' | 'IN_APP';
  recipient: string;
  template: string;
  payload: Record<string, unknown>;
  containsSecret?: boolean;
  dedupeKey?: string;
  expiresAt?: Date;
  /** إرسال مجدول: تبقى الرسالة SCHEDULED حتى يحين موعدها ثم ينقلها العامل الخلفي للإرسال */
  sendAfter?: Date | null;
}

/**
 * صندوق الإرسال الموحد. الرسائل تُكتب داخل نفس معاملة العملية (لا تضيع ولا تتكرر بفضل dedupe_key).
 * - التطوير: تُلتقط في /dev/outbox (DEV_CAPTURED) ولا تُرسل فعليًا.
 * - الإنتاج: يرسلها العامل الخلفي عبر مزود SMS/واتساب/بريد بعد ربطه (BLOCKED_EXTERNAL حاليًا).
 */
@Injectable()
export class NotificationsService {
  constructor(@Inject(CONFIG) private readonly cfg: AppConfig) {}

  async enqueue(db: Db, m: OutboxMessage): Promise<void> {
    const scheduled = !!m.sendAfter && m.sendAfter.getTime() > Date.now();
    await db.query(
      `INSERT INTO notification_outbox (tenant_id, channel, recipient, template, payload, contains_secret, status, dedupe_key, expires_at, send_after)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       ON CONFLICT (dedupe_key) DO NOTHING`,
      [
        m.tenantId ?? null,
        m.channel,
        m.recipient,
        m.template,
        JSON.stringify(m.payload),
        m.containsSecret ?? false,
        scheduled ? 'SCHEDULED' : this.readyStatus(),
        m.dedupeKey ?? null,
        m.expiresAt ?? null,
        m.sendAfter ?? null,
      ],
    );
  }

  /** حالة الرسالة الجاهزة للإرسال: تُلتقط في التطوير، وتنتظر مزود الإرسال في الإنتاج. */
  readyStatus(): 'DEV_CAPTURED' | 'PENDING' {
    return this.cfg.devOutboxEnabled ? 'DEV_CAPTURED' : 'PENDING';
  }

  /** ينقل الرسائل المجدولة التي حان موعدها إلى الإرسال. يرجع عددها. */
  async releaseScheduled(db: Db, now: Date): Promise<number> {
    const r = await db.query(`UPDATE notification_outbox SET status=$2 WHERE status='SCHEDULED' AND send_after <= $1`, [now, this.readyStatus()]);
    return r.rowCount ?? 0;
  }
}

/** نصوص الرسائل بالعربية (اللهجة النجدية المهذبة) */
export const TEMPLATES: Record<string, (p: Record<string, unknown>) => { ar: string; en: string }> = {
  OTP: (p) => ({
    ar: `رمز التحقق في تسنّد: ${p.code}\nصالح لمدة ٥ دقائق. لا تعطيه لأحد.`,
    en: `Your Tasanad verification code: ${p.code}. Valid for 5 minutes.`,
  }),
  PASSWORD_RESET_OTP: (p) => ({
    ar: `رمز استعادة كلمة المرور في تسنّد: ${p.code}\nصالح لمدة ٥ دقائق. إذا ما طلبته أنت تجاهل الرسالة، وكلمة مرورك ما تتغير.`,
    en: `Your Tasanad password reset code: ${p.code}. Valid for 5 minutes. If you did not ask for it, ignore this message.`,
  }),
  PASSWORD_CHANGED: (p) => ({
    ar: p.via === 'RESET'
      ? 'تغيّرت كلمة مرور حسابك في تسنّد برمز الاستعادة، وخرجنا من بقية الأجهزة. إذا ما سويتها أنت، استعد كلمة المرور من صفحة الدخول فورًا.'
      : 'تغيّرت كلمة مرور حسابك في تسنّد، وخرجنا من بقية الأجهزة. إذا ما سويتها أنت، استعد كلمة المرور من صفحة الدخول فورًا.',
    en: p.via === 'RESET'
      ? 'Your Tasanad password was reset with a recovery code and your other devices were signed out. If this was not you, reset your password from the login page now.'
      : 'Your Tasanad password was changed and your other devices were signed out. If this was not you, reset your password from the login page now.',
  }),
  PAYMENT_RECEIVED: (p) => ({
    ar: `حيّاك في تسنّد! وصلنا دفعك (${p.amount}). خلّنا نبدأ: عبّ بيانات نشاطك عشان نجهّز لك النظام.`,
    en: `Welcome to Tasanad! We received your payment (${p.amount}). Next: fill in your business details.`,
  }),
  ONBOARDING_MISSING_INFO: (p) => ({
    ar: `نحتاج منك نكمّل بعض البيانات: ${p.note}`,
    en: `We need a few more details: ${p.note}`,
  }),
  ONBOARDING_DELIVERED: (p) => ({
    ar: `نظامك جاهز! حيّاك في تسنّد، تجارتك لها سند. اشتراكك يبدأ اليوم وينتهي ${p.endsAt}.`,
    en: `Your system is ready! Your subscription starts today and ends ${p.endsAt}.`,
  }),
  STAFF_INVITE: (p) => ({
    ar: `حيّاك! ${p.tenant} يدعوك تنضم لفريقه في تسنّد بدور «${p.role}». افتح الرابط خلال ٧ أيام: ${p.link}`,
    en: `${p.tenant} invited you to join their team on Tasanad as ${p.roleEn}. Open within 7 days: ${p.link}`,
  }),
  GIFT_CARD: (p) => ({
    ar: `${p.sender ? `${p.sender} أهداك` : 'وصلتك'} بطاقة هدية من ${p.store} بقيمة ${p.amount}.${p.message ? `\n«${p.message}»` : ''}\nافتح بطاقتك: ${p.link}`,
    en: `${p.sender ? `${p.sender} sent you` : 'You received'} a ${p.storeEn ?? p.store} gift card worth ${p.amountEn ?? p.amount}. Open it: ${p.link}`,
  }),
  BOOKING_CONFIRMED: (p) => ({
    ar: `تم تأكيد حجزك في ${p.store}: ${p.service} مع ${p.staff}، ${p.when}.\nلعرض الحجز أو إلغائه: ${p.link}`,
    en: `Your booking at ${p.storeEn} is confirmed: ${p.serviceEn} with ${p.staffEn}, ${p.whenEn}. View or cancel: ${p.link}`,
  }),
  BOOKING_RESCHEDULED: (p) => ({
    ar: `تم تعديل موعدك في ${p.store}: ${p.service} مع ${p.staff}، ${p.when}.\nلعرض الحجز: ${p.link}`,
    en: `Your booking at ${p.storeEn} was moved: ${p.serviceEn} with ${p.staffEn}, ${p.whenEn}. View: ${p.link}`,
  }),
  BOOKING_REMINDER: (p) => ({
    ar: `تذكير: موعدك في ${p.store} ${p.when} (${p.service} مع ${p.staff}). حيّاك!\nللإلغاء: ${p.link}`,
    en: `Reminder: your appointment at ${p.storeEn} is ${p.whenEn} (${p.serviceEn} with ${p.staffEn}). Cancel: ${p.link}`,
  }),
  BOOKING_CANCELLED: (p) => ({
    ar: `تم إلغاء حجزك في ${p.store} (${p.service}، ${p.when}). نتشرف فيك بموعد ثاني.`,
    en: `Your booking at ${p.storeEn} (${p.serviceEn}, ${p.whenEn}) was cancelled.`,
  }),
  ORDER_READY: (p) => ({
    ar: `طلبك ${p.orderNo} جاهز، حيّاك`,
    en: `Your order ${p.orderNo} is ready`,
  }),
  SUBSCRIPTION_RENEWED: (p) => ({
    ar: `تم تجديد اشتراكك في تسنّد. الاشتراك الجديد ينتهي ${p.endsAt}. تجارتك لها سند.`,
    en: `Your Tasanad subscription was renewed. It now ends ${p.endsAt}.`,
  }),
  SUBSCRIPTION_NOTICE: (p) => ({
    ar: `تنبيه اشتراك تسنّد: ${p.kind}`,
    en: `Tasanad subscription notice: ${p.kind}`,
  }),
  CAMERA_OFFLINE: (p) => ({
    ar: `تنبيه من تسنّد: الكاميرا «${p.camera}» في ${p.branch} انقطعت عن التحليل الساعة ${p.time}. ما بتظهر لها أرقام جديدة لين يرجع الاتصال.`,
    en: `Tasanad alert: camera "${p.camera}" at ${p.branch} went offline at ${p.time}. No new stats will appear until it reconnects.`,
  }),
  CAMERA_QUEUE_ALERT: (p) => ({
    ar: `تنبيه من تسنّد: الطابور عند الكاميرا «${p.camera}» في ${p.branch} وصل ${p.queue} أشخاص ٣ دقائق متتالية (الحد اللي حددته ${p.threshold}).`,
    en: `Tasanad alert: the queue at camera "${p.camera}" (${p.branch}) reached ${p.queue} people for 3 minutes in a row (your limit is ${p.threshold}).`,
  }),
  PARTNER_PAYOUT_PAID: (p) => ({
    ar: `شركاء تسنّد: حوّلنا لك ${p.amount} على حسابك المنتهي بـ ${p.ibanLast4}. رقم الحوالة: ${p.transferRef}. شكرًا لك!`,
    en: `Tasanad Partners: we transferred ${p.amountEn} to your account ending ${p.ibanLast4}. Transfer ref: ${p.transferRef}.`,
  }),
  PARTNER_PAYOUT_ACCOUNT_CHANGED: (p) => ({
    ar: `شركاء تسنّد: تحدّث حساب استلام عمولاتك إلى الحساب المنتهي بـ ${p.ibanLast4}. إذا ما كنت أنت، غيّر كلمة المرور فورًا.`,
    en: `Tasanad Partners: your payout account was changed to the account ending ${p.ibanLast4}. If this was not you, change your password now.`,
  }),
  PARTNER_PAYOUT_REJECTED: (p) => ({
    ar: `شركاء تسنّد: ما قدرنا نعتمد طلب السحب (${p.amount}). السبب: ${p.reason}. المبلغ رجع لرصيدك المتاح.`,
    en: `Tasanad Partners: your payout request (${p.amountEn}) was not approved. Reason: ${p.reason}. The amount is back in your balance.`,
  }),
  BUDGET_ALERT: (p) => ({
    ar:
      p.level === 'OVER'
        ? `تنبيه من تسنّد: ${p.scope} في ${p.branch} لشهر ${p.month} تجاوزت الميزانية: صُرف ${p.spent} من ${p.budget}.`
        : `تنبيه من تسنّد: ${p.scope} في ${p.branch} لشهر ${p.month} وصلت ${p.percent} من الميزانية: صُرف ${p.spent} من ${p.budget}.`,
    en:
      p.level === 'OVER'
        ? `Tasanad alert: ${p.scopeEn} at ${p.branch} for ${p.month} are over budget: ${p.spentEn} of ${p.budgetEn}.`
        : `Tasanad alert: ${p.scopeEn} at ${p.branch} for ${p.month} reached ${p.percent} of the budget: ${p.spentEn} of ${p.budgetEn}.`,
  }),
};
