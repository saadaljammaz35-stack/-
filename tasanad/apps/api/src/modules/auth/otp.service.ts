import { Inject, Injectable } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import { CONFIG, type AppConfig } from '../../config.js';
import { maybe, one, type Db } from '../../db/db.service.js';
import { AppError, Errors } from '../../common/errors.js';
import { hmac, otpCode } from '../../common/crypto.js';
import { NotificationsService } from '../notifications/notifications.service.js';

export const OTP_TTL_MS = 5 * 60_000;
export const OTP_RESEND_MS = 45_000;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_DAILY_LIMIT = 10;

export type OtpPurpose = 'VERIFY_PHONE' | 'LOGIN' | 'RESET_PASSWORD' | 'ACCEPT_INVITE';

export type OtpCheck = { ok: true; userId: string | null } | { ok: false; attemptsLeft: number };

/**
 * رموز التحقق برسالة نصية: تُخزن بصمتها فقط (HMAC مع pepper)، صالحة ٥ دقائق، ٥ محاولات، وحد يومي لكل رقم.
 * الرمز نفسه لا يُكتب في أي سجل؛ يُرسل عبر صندوق الإرسال فقط (وفي التطوير يُلتقط في /dev/outbox).
 */
@Injectable()
export class OtpService {
  constructor(
    private readonly notifications: NotificationsService,
    @Inject(CONFIG) private readonly cfg: AppConfig,
  ) {}

  private hash(phone: string, purpose: string, code: string): Buffer {
    return hmac(this.cfg.otpPepper, `${phone}:${purpose}:${code}`);
  }

  /** يصدر رمزًا جديدًا ويلغي الرموز السابقة لنفس الرقم والغرض. `template` نص الرسالة (الافتراضي رمز التحقق العام). */
  async issue(db: Db, phone: string, purpose: OtpPurpose, userId: string | null, opts: { force?: boolean; tenantId?: string | null; template?: string } = {}) {
    const last = await maybe<{ resend_available_at: Date }>(
      db,
      `SELECT resend_available_at FROM otp_codes WHERE phone=$1 AND purpose=$2 AND consumed_at IS NULL ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
      [phone, purpose],
    );
    if (!opts.force && last && new Date(last.resend_available_at).getTime() > Date.now()) {
      const wait = Math.ceil((new Date(last.resend_available_at).getTime() - Date.now()) / 1000);
      throw new AppError(429, 'OTP_RESEND_TOO_SOON', `تقدر تطلب رمز جديد بعد ${wait} ثانية`, `You can request a new code in ${wait}s`, { retryAfterSec: wait });
    }
    // حد يومي لمنع إساءة الاستخدام (وتكلفة الرسائل)
    const daily = await one<{ n: number }>(db, `SELECT count(*)::int AS n FROM otp_codes WHERE phone=$1 AND created_at > now() - interval '1 day'`, [phone]);
    if (daily.n >= OTP_DAILY_LIMIT) throw Errors.tooMany(3600);
    await db.query(`UPDATE otp_codes SET consumed_at = now() WHERE phone=$1 AND purpose=$2 AND consumed_at IS NULL`, [phone, purpose]);
    const code = otpCode();
    const now = Date.now();
    const expiresAt = new Date(now + OTP_TTL_MS);
    const resendAvailableAt = new Date(now + OTP_RESEND_MS);
    await db.query(
      `INSERT INTO otp_codes (user_id, phone, purpose, code_hash, expires_at, resend_available_at, max_attempts) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [userId, phone, purpose, this.hash(phone, purpose, code), expiresAt, resendAvailableAt, OTP_MAX_ATTEMPTS],
    );
    await this.notifications.enqueue(db, {
      tenantId: opts.tenantId ?? null,
      channel: 'SMS',
      recipient: phone,
      template: opts.template ?? 'OTP',
      payload: { code },
      containsSecret: true,
      expiresAt,
    });
    return { expiresAt: expiresAt.toISOString(), resendAvailableAt: resendAvailableAt.toISOString() };
  }

  /**
   * يتحقق من آخر رمز فعّال ويستهلكه عند النجاح.
   * عند الخطأ يرجع {ok:false} بدل الرمي حتى يُحفظ عدد المحاولات (الرمي يلغي المعاملة).
   */
  async check(db: Db, phone: string, purpose: OtpPurpose, code: string, opts: { requireUser?: boolean } = {}): Promise<OtpCheck> {
    if (!/^\d{6}$/.test(code)) throw Errors.badRequest('INVALID_CODE', 'الرمز غير صحيح', 'Invalid code');
    const otp = await maybe<{ id: string; code_hash: Buffer; attempts: number; max_attempts: number; expires_at: Date; user_id: string | null }>(
      db,
      `SELECT id, code_hash, attempts, max_attempts, expires_at, user_id FROM otp_codes
       WHERE phone=$1 AND purpose=$2 AND consumed_at IS NULL ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
      [phone, purpose],
    );
    if (!otp || (opts.requireUser && !otp.user_id)) throw Errors.badRequest('OTP_NOT_FOUND', 'ما فيه رمز فعّال، اطلب رمز جديد', 'No active code, request a new one');
    if (new Date(otp.expires_at).getTime() < Date.now()) {
      await db.query(`UPDATE otp_codes SET consumed_at = now() WHERE id=$1`, [otp.id]);
      throw Errors.badRequest('OTP_EXPIRED', 'انتهت صلاحية الرمز، اطلب رمز جديد', 'Code expired');
    }
    if (otp.attempts >= otp.max_attempts) {
      await db.query(`UPDATE otp_codes SET consumed_at = now() WHERE id=$1`, [otp.id]);
      throw Errors.badRequest('OTP_LOCKED', 'تجاوزت عدد المحاولات، اطلب رمز جديد', 'Too many attempts, request a new code');
    }
    const ok = timingSafeEqual(Buffer.from(otp.code_hash), this.hash(phone, purpose, code));
    if (!ok) {
      await db.query(`UPDATE otp_codes SET attempts = attempts + 1 WHERE id=$1`, [otp.id]);
      return { ok: false, attemptsLeft: otp.max_attempts - otp.attempts - 1 };
    }
    // رمز يُستخدم مرة واحدة فقط
    await db.query(`UPDATE otp_codes SET consumed_at = now() WHERE id=$1`, [otp.id]);
    return { ok: true, userId: otp.user_id };
  }
}
