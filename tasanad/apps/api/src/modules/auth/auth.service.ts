import { Inject, Injectable } from '@nestjs/common';
import { CONFIG, type AppConfig } from '../../config.js';
import { DbService, maybe, one, isUniqueViolation, type Db } from '../../db/db.service.js';
import { Errors, AppError } from '../../common/errors.js';
import { hashPassword, hmac, normalizeSaudiPhone, otpCode, passwordPolicy, verifyPassword } from '../../common/crypto.js';
import { SessionsService } from '../../common/sessions.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { timingSafeEqual } from 'node:crypto';
import { PLATFORM_PERMISSIONS, platformCan, type PlatformPermission } from '@tasanad/domain';
import type { AuthContext } from '../../common/auth-context.js';

export const OTP_TTL_MS = 5 * 60_000;
export const OTP_RESEND_MS = 45_000;
export const OTP_MAX_ATTEMPTS = 5;
export const MAX_FAILED_LOGINS = 5;
export const LOCK_MINUTES = 15;

type OtpPurpose = 'VERIFY_PHONE' | 'LOGIN' | 'RESET_PASSWORD';

@Injectable()
export class AuthService {
  constructor(
    private readonly db: DbService,
    private readonly sessions: SessionsService,
    private readonly notifications: NotificationsService,
    @Inject(CONFIG) private readonly cfg: AppConfig,
  ) {}

  private otpHash(phone: string, purpose: string, code: string): Buffer {
    return hmac(this.cfg.otpPepper, `${phone}:${purpose}:${code}`);
  }

  async register(input: { fullName: string; email: string; phone: string; password: string; acceptTerms: boolean; locale?: 'ar' | 'en' }) {
    const phone = normalizeSaudiPhone(input.phone);
    if (!phone) throw Errors.badRequest('INVALID_PHONE', 'رقم الجوال لازم يكون سعودي ويبدأ بـ 05', 'Phone must be a Saudi mobile number');
    if (!input.acceptTerms) throw Errors.badRequest('TERMS_REQUIRED', 'لازم توافق على الشروط وسياسة الخصوصية', 'You must accept the terms');
    const pwErr = passwordPolicy(input.password);
    if (pwErr) throw Errors.badRequest('WEAK_PASSWORD', pwErr, 'Password must be at least 10 characters with letters and digits');
    const email = input.email.trim().toLowerCase();
    const passwordHash = await hashPassword(input.password);
    return this.db.platform(async (db) => {
      const existing = await maybe<{ id: string; phone_verified_at: Date | null; phone: string; email: string }>(
        db,
        `SELECT id, phone_verified_at, phone, email FROM users WHERE phone = $1 OR lower(email) = $2`,
        [phone, email],
      );
      let userId: string;
      if (existing) {
        // حساب غير مُفعّل بنفس الرقم والبريد: نسمح بإعادة التسجيل وتحديث البيانات
        if (existing.phone_verified_at || existing.phone !== phone || existing.email.toLowerCase() !== email) {
          throw Errors.conflict('ACCOUNT_EXISTS', 'الرقم أو البريد مسجّل عندنا، سجّل دخولك', 'Phone or email already registered');
        }
        userId = existing.id;
        await db.query(`UPDATE users SET full_name=$2, password_hash=$3, terms_accepted_at=now(), locale=$4 WHERE id=$1`, [
          userId,
          input.fullName.trim(),
          passwordHash,
          input.locale ?? 'ar',
        ]);
      } else {
        try {
          const u = await one<{ id: string }>(
            db,
            `INSERT INTO users (full_name, email, phone, password_hash, terms_accepted_at, locale) VALUES ($1,$2,$3,$4,now(),$5) RETURNING id`,
            [input.fullName.trim(), email, phone, passwordHash, input.locale ?? 'ar'],
          );
          userId = u.id;
        } catch (e) {
          if (isUniqueViolation(e)) throw Errors.conflict('ACCOUNT_EXISTS', 'الرقم أو البريد مسجّل عندنا، سجّل دخولك', 'Phone or email already registered');
          throw e;
        }
      }
      const otp = await this.issueOtp(db, phone, 'VERIFY_PHONE', userId, true);
      return { userId, phone, ...otp };
    });
  }

  /** يصدر رمزًا جديدًا ويلغي الرموز السابقة لنفس الغرض. */
  private async issueOtp(db: Db, phone: string, purpose: OtpPurpose, userId: string | null, force = false) {
    const last = await maybe<{ resend_available_at: Date }>(
      db,
      `SELECT resend_available_at FROM otp_codes WHERE phone=$1 AND purpose=$2 AND consumed_at IS NULL ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
      [phone, purpose],
    );
    if (!force && last && new Date(last.resend_available_at).getTime() > Date.now()) {
      const wait = Math.ceil((new Date(last.resend_available_at).getTime() - Date.now()) / 1000);
      throw new AppError(429, 'OTP_RESEND_TOO_SOON', `تقدر تطلب رمز جديد بعد ${wait} ثانية`, `You can request a new code in ${wait}s`, { retryAfterSec: wait });
    }
    // حد يومي لمنع إساءة الاستخدام
    const daily = await one<{ n: number }>(db, `SELECT count(*)::int AS n FROM otp_codes WHERE phone=$1 AND created_at > now() - interval '1 day'`, [phone]);
    if (daily.n >= 10) throw Errors.tooMany(3600);
    await db.query(`UPDATE otp_codes SET consumed_at = now() WHERE phone=$1 AND purpose=$2 AND consumed_at IS NULL`, [phone, purpose]);
    const code = otpCode();
    const now = Date.now();
    const expiresAt = new Date(now + OTP_TTL_MS);
    const resendAvailableAt = new Date(now + OTP_RESEND_MS);
    await db.query(
      `INSERT INTO otp_codes (user_id, phone, purpose, code_hash, expires_at, resend_available_at, max_attempts) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [userId, phone, purpose, this.otpHash(phone, purpose, code), expiresAt, resendAvailableAt, OTP_MAX_ATTEMPTS],
    );
    // الرمز يُرسل عبر SMS فقط ولا يُسجل في السجلات. في التطوير يُلتقط في صندوق /dev/outbox.
    await this.notifications.enqueue(db, {
      channel: 'SMS',
      recipient: phone,
      template: 'OTP',
      payload: { code },
      containsSecret: true,
      expiresAt,
    });
    return { expiresAt: expiresAt.toISOString(), resendAvailableAt: resendAvailableAt.toISOString() };
  }

  async resendOtp(phoneInput: string, purpose: OtpPurpose) {
    const phone = normalizeSaudiPhone(phoneInput);
    if (!phone) throw Errors.badRequest('INVALID_PHONE', 'رقم الجوال غير صحيح', 'Invalid phone');
    return this.db.platform(async (db) => {
      const user = await maybe<{ id: string }>(db, `SELECT id FROM users WHERE phone=$1`, [phone]);
      // لا نكشف وجود الحساب: نرد بنفس الشكل حتى لو ما فيه مستخدم
      if (!user) {
        return { expiresAt: new Date(Date.now() + OTP_TTL_MS).toISOString(), resendAvailableAt: new Date(Date.now() + OTP_RESEND_MS).toISOString() };
      }
      return this.issueOtp(db, phone, purpose, user.id);
    });
  }

  async verifyOtp(input: { phone: string; code: string; purpose: OtpPurpose }, meta: { ip?: string | null; userAgent?: string | null }) {
    const phone = normalizeSaudiPhone(input.phone);
    if (!phone || !/^\d{6}$/.test(input.code)) throw Errors.badRequest('INVALID_CODE', 'الرمز غير صحيح', 'Invalid code');
    return this.db.platform(async (db) => {
      const otp = await maybe<{ id: string; code_hash: Buffer; attempts: number; max_attempts: number; expires_at: Date; user_id: string | null }>(
        db,
        `SELECT id, code_hash, attempts, max_attempts, expires_at, user_id FROM otp_codes
         WHERE phone=$1 AND purpose=$2 AND consumed_at IS NULL ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
        [phone, input.purpose],
      );
      if (!otp || !otp.user_id) throw Errors.badRequest('OTP_NOT_FOUND', 'ما فيه رمز فعّال، اطلب رمز جديد', 'No active code, request a new one');
      if (new Date(otp.expires_at).getTime() < Date.now()) {
        await db.query(`UPDATE otp_codes SET consumed_at = now() WHERE id=$1`, [otp.id]);
        throw Errors.badRequest('OTP_EXPIRED', 'انتهت صلاحية الرمز، اطلب رمز جديد', 'Code expired');
      }
      if (otp.attempts >= otp.max_attempts) {
        await db.query(`UPDATE otp_codes SET consumed_at = now() WHERE id=$1`, [otp.id]);
        throw Errors.badRequest('OTP_LOCKED', 'تجاوزت عدد المحاولات، اطلب رمز جديد', 'Too many attempts, request a new code');
      }
      const ok = timingSafeEqual(Buffer.from(otp.code_hash), this.otpHash(phone, input.purpose, input.code));
      if (!ok) {
        await db.query(`UPDATE otp_codes SET attempts = attempts + 1 WHERE id=$1`, [otp.id]);
        // نرجع الخطأ بعد حفظ عدد المحاولات (لا نرمي داخل المعاملة حتى لا يُلغى التحديث)
        return { ok: false as const, attemptsLeft: otp.max_attempts - otp.attempts - 1 };
      }
      // رمز يُستخدم مرة واحدة فقط
      await db.query(`UPDATE otp_codes SET consumed_at = now() WHERE id=$1`, [otp.id]);
      if (input.purpose === 'VERIFY_PHONE' || input.purpose === 'LOGIN') {
        await db.query(`UPDATE users SET phone_verified_at = coalesce(phone_verified_at, now()), failed_logins = 0 WHERE id=$1`, [otp.user_id]);
      }
      const session = await this.sessions.create(db, otp.user_id, meta);
      return { ok: true as const, userId: otp.user_id, session };
    });
  }

  async login(input: { identifier: string; password: string }, meta: { ip?: string | null; userAgent?: string | null }) {
    const id = input.identifier.trim();
    const phone = normalizeSaudiPhone(id);
    return this.db.platform(async (db) => {
      const u = await maybe<{ id: string; password_hash: string | null; status: string; locked_until: Date | null; failed_logins: number; phone_verified_at: Date | null; phone: string }>(
        db,
        `SELECT id, password_hash, status, locked_until, failed_logins, phone_verified_at, phone FROM users
         WHERE ${phone ? 'phone = $1' : 'lower(email) = lower($1)'} FOR UPDATE`,
        [phone ?? id],
      );
      if (u?.locked_until && new Date(u.locked_until).getTime() > Date.now()) {
        const mins = Math.ceil((new Date(u.locked_until).getTime() - Date.now()) / 60_000);
        return { kind: 'LOCKED' as const, minutes: mins };
      }
      const ok = await verifyPassword(input.password, u?.password_hash ?? null);
      if (!u || !ok || u.status === 'DISABLED') {
        if (u) {
          const failed = u.failed_logins + 1;
          await db.query(
            `UPDATE users SET failed_logins=$2::int, locked_until = CASE WHEN $2::int >= $3::int THEN now() + make_interval(mins => $4::int) ELSE locked_until END WHERE id=$1`,
            [u.id, failed, MAX_FAILED_LOGINS, LOCK_MINUTES],
          );
        }
        return { kind: 'INVALID' as const };
      }
      await db.query(`UPDATE users SET failed_logins=0, locked_until=NULL WHERE id=$1`, [u.id]);
      if (!u.phone_verified_at) {
        const otp = await this.issueOtp(db, u.phone, 'VERIFY_PHONE', u.id, true);
        return { kind: 'OTP_REQUIRED' as const, phone: u.phone, ...otp };
      }
      const session = await this.sessions.create(db, u.id, meta);
      return { kind: 'OK' as const, userId: u.id, session };
    });
  }

  async me(ctx: AuthContext) {
    const userId = ctx.userId as string;
    const activeTenantId = ctx.tenantId;
    return this.db.platform(async (db) => {
      const user = await one<Record<string, unknown>>(
        db,
        `SELECT id, full_name AS "fullName", email, phone, locale, platform_role AS "platformRole",
                phone_verified_at IS NOT NULL AS "phoneVerified"
         FROM users WHERE id=$1`,
        [userId],
      );
      const memberships = (
        await db.query(
          `SELECT m.tenant_id AS "tenantId", m.role, t.name_ar AS "nameAr", t.name_en AS "nameEn", t.slug, t.status,
                  t.business_type_code AS "businessType", t.is_demo AS "isDemo"
           FROM memberships m JOIN tenants t ON t.id = m.tenant_id
           WHERE m.user_id = $1 AND m.status = 'ACTIVE' ORDER BY m.created_at`,
          [userId],
        )
      ).rows;
      // ما تعرضه الواجهة فقط؛ الخادم يتحقق من كل طلب بشكل مستقل.
      const active = ctx.membership
        ? {
            tenantId: activeTenantId,
            tenantStatus: ctx.tenantStatus,
            role: ctx.membership.role,
            permissions: [...ctx.membership.permissions].sort(),
            maxDiscountBp: ctx.membership.maxDiscountBp,
            branchIds: ctx.membership.branchIds,
          }
        : null;
      const platformPermissions = (Object.keys(PLATFORM_PERMISSIONS) as PlatformPermission[]).filter((p) => platformCan(ctx.platformRole, p));
      return { user, memberships, activeTenantId, active, platformPermissions };
    });
  }

  async switchTenant(sessionId: string, userId: string, tenantId: string) {
    return this.db.platform(async (db) => {
      const m = await maybe(db, `SELECT 1 FROM memberships WHERE user_id=$1 AND tenant_id=$2 AND status='ACTIVE'`, [userId, tenantId]);
      if (!m) throw Errors.forbidden();
      await db.query(`UPDATE sessions SET active_tenant_id=$2 WHERE id=$1`, [sessionId, tenantId]);
      return { activeTenantId: tenantId };
    });
  }
}
