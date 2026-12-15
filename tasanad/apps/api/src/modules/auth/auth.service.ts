import { Injectable } from '@nestjs/common';
import { DbService, maybe, one, isUniqueViolation, type Db } from '../../db/db.service.js';
import { Errors } from '../../common/errors.js';
import { hashPassword, normalizeSaudiPhone, passwordPolicy, verifyPassword } from '../../common/crypto.js';
import { SessionsService } from '../../common/sessions.service.js';
import { OtpService, OTP_RESEND_MS, OTP_TTL_MS } from './otp.service.js';
import { PLATFORM_PERMISSIONS, platformCan, type PlatformPermission } from '@tasanad/domain';
import type { AuthContext } from '../../common/auth-context.js';
import { PartnersService, type ReferralHint } from '../partners/partners.service.js';

export { OTP_TTL_MS, OTP_RESEND_MS, OTP_MAX_ATTEMPTS } from './otp.service.js';
export const MAX_FAILED_LOGINS = 5;
export const LOCK_MINUTES = 15;

type OtpPurpose = 'VERIFY_PHONE' | 'LOGIN' | 'RESET_PASSWORD';

@Injectable()
export class AuthService {
  constructor(
    private readonly db: DbService,
    private readonly sessions: SessionsService,
    private readonly otp: OtpService,
    private readonly partners: PartnersService,
  ) {}

  async register(
    input: { fullName: string; email: string; phone: string; password: string; acceptTerms: boolean; locale?: 'ar' | 'en' },
    referral: ReferralHint | null = null,
  ) {
    const phone = normalizeSaudiPhone(input.phone);
    if (!phone) throw Errors.badRequest('INVALID_PHONE', 'رقم الجوال لازم يكون سعودي ويبدأ بـ 05', 'Phone must be a Saudi mobile number');
    if (!input.acceptTerms) throw Errors.badRequest('TERMS_REQUIRED', 'لازم توافق على الشروط وسياسة الخصوصية', 'You must accept the terms');
    const pwErr = passwordPolicy(input.password);
    if (pwErr) throw Errors.badRequest('WEAK_PASSWORD', pwErr, 'Password must be at least 10 characters with letters and digits');
    const email = input.email.trim().toLowerCase();
    const passwordHash = await hashPassword(input.password);
    return this.db.platform(async (db) => {
      // كود إحالة مكتوب وغير صحيح: نوقف التسجيل برسالة واضحة بدل تجاهله بصمت
      await this.partners.assertTypedCode(db, referral);
      const existing = await maybe<{ id: string; phone_verified_at: Date | null; phone: string; email: string | null }>(
        db,
        `SELECT id, phone_verified_at, phone, email FROM users WHERE phone = $1 OR lower(email) = $2`,
        [phone, email],
      );
      let userId: string;
      if (existing) {
        // حساب غير مُفعّل بنفس الرقم والبريد: نسمح بإعادة التسجيل وتحديث البيانات
        if (existing.phone_verified_at || existing.phone !== phone || (existing.email ?? '').toLowerCase() !== email) {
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
      // الإحالة تُربط مع الحساب الآن، وتتأهل عند أول دفعة اشتراك
      await this.partners.attach(db, userId, referral, null);
      const otp = await this.otp.issue(db, phone, 'VERIFY_PHONE', userId, { force: true });
      return { userId, phone, ...otp };
    });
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
      return this.otp.issue(db, phone, purpose, user.id);
    });
  }

  async verifyOtp(input: { phone: string; code: string; purpose: 'VERIFY_PHONE' | 'LOGIN' | 'RESET_PASSWORD' }, meta: { ip?: string | null; userAgent?: string | null }) {
    const phone = normalizeSaudiPhone(input.phone);
    if (!phone || !/^\d{6}$/.test(input.code)) throw Errors.badRequest('INVALID_CODE', 'الرمز غير صحيح', 'Invalid code');
    return this.db.platform(async (db) => {
      const r = await this.otp.check(db, phone, input.purpose, input.code, { requireUser: true });
      if (!r.ok) return r;
      const userId = r.userId as string;
      if (input.purpose === 'VERIFY_PHONE' || input.purpose === 'LOGIN') {
        await db.query(`UPDATE users SET phone_verified_at = coalesce(phone_verified_at, now()), failed_logins = 0 WHERE id=$1`, [userId]);
      }
      const session = await this.sessions.create(db, userId, meta);
      return { ok: true as const, userId, session };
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
        const otp = await this.otp.issue(db, u.phone, 'VERIFY_PHONE', u.id, { force: true });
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
