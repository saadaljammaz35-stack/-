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
    await db.query(
      `INSERT INTO notification_outbox (tenant_id, channel, recipient, template, payload, contains_secret, status, dedupe_key, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (dedupe_key) DO NOTHING`,
      [
        m.tenantId ?? null,
        m.channel,
        m.recipient,
        m.template,
        JSON.stringify(m.payload),
        m.containsSecret ?? false,
        this.cfg.devOutboxEnabled ? 'DEV_CAPTURED' : 'PENDING',
        m.dedupeKey ?? null,
        m.expiresAt ?? null,
      ],
    );
  }
}

/** نصوص الرسائل بالعربية (اللهجة النجدية المهذبة) */
export const TEMPLATES: Record<string, (p: Record<string, unknown>) => { ar: string; en: string }> = {
  OTP: (p) => ({
    ar: `رمز التحقق في تسنّد: ${p.code}\nصالح لمدة ٥ دقائق. لا تعطيه لأحد.`,
    en: `Your Tasanad verification code: ${p.code}. Valid for 5 minutes.`,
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
};
