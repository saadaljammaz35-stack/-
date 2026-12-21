import { Injectable } from '@nestjs/common';
import { DbService, many, maybe, one, isUniqueViolation, type Db } from '../../db/db.service.js';
import { AppError, Errors } from '../../common/errors.js';
import { hashPassword, normalizeSaudiPhone, passwordPolicy, verifyPassword } from '../../common/crypto.js';
import { SessionsService } from '../../common/sessions.service.js';
import { audit } from '../../common/audit.js';
import { OtpService, OTP_RESEND_MS, OTP_TTL_MS } from './otp.service.js';
import { PLATFORM_PERMISSIONS, platformCan, type PlatformPermission } from '@tasanad/domain';
import { userOf, type AuthContext } from '../../common/auth-context.js';
import { PartnersService, type ReferralHint } from '../partners/partners.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';

export { OTP_TTL_MS, OTP_RESEND_MS, OTP_MAX_ATTEMPTS } from './otp.service.js';
export const MAX_FAILED_LOGINS = 5;
export const LOCK_MINUTES = 15;

type Meta = { ip?: string | null; userAgent?: string | null };

const WEAK_PASSWORD_EN = 'Password must be at least 10 characters with letters and digits';
const noActiveCode = () => Errors.badRequest('OTP_NOT_FOUND', 'ما فيه رمز فعّال، اطلب رمز جديد', 'No active code, request a new one');

/** سجل التدقيق باسم صاحب الحساب نفسه (الطلب بدون جلسة، مثل الاستعادة). */
const asUser = (userId: string): AuthContext => ({
  kind: 'USER',
  userId,
  sessionId: null,
  fullName: null,
  platformRole: null,
  phoneVerified: false,
  tenantId: null,
  tenantStatus: null,
  membership: null,
  device: null,
});

@Injectable()
export class AuthService {
  constructor(
    private readonly db: DbService,
    private readonly sessions: SessionsService,
    private readonly otp: OtpService,
    private readonly partners: PartnersService,
    private readonly notifications: NotificationsService,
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

  /**
   * إعادة إرسال رمز توثيق الجوال. يُصدر فقط لحساب ما توثّق جواله بعد: الحساب الموثّق يدخل بكلمة المرور،
   * والرمز وحده ما يفتح حسابًا موثقًا (الاستعادة لها مسارها الخاص). الرد نفسه في كل الحالات.
   */
  async resendOtp(phoneInput: string) {
    const phone = normalizeSaudiPhone(phoneInput);
    if (!phone) throw Errors.badRequest('INVALID_PHONE', 'رقم الجوال غير صحيح', 'Invalid phone');
    return this.db.platform(async (db) => {
      const user = await maybe<{ id: string; phone_verified_at: Date | null }>(db, `SELECT id, phone_verified_at FROM users WHERE phone=$1`, [phone]);
      if (!user || user.phone_verified_at) {
        return { expiresAt: new Date(Date.now() + OTP_TTL_MS).toISOString(), resendAvailableAt: new Date(Date.now() + OTP_RESEND_MS).toISOString() };
      }
      return this.otp.issue(db, phone, 'VERIFY_PHONE', user.id);
    });
  }

  async verifyOtp(input: { phone: string; code: string }, meta: Meta) {
    const phone = normalizeSaudiPhone(input.phone);
    if (!phone || !/^\d{6}$/.test(input.code)) throw Errors.badRequest('INVALID_CODE', 'الرمز غير صحيح', 'Invalid code');
    return this.db.platform(async (db) => {
      const r = await this.otp.check(db, phone, 'VERIFY_PHONE', input.code, { requireUser: true });
      if (!r.ok) return r;
      const userId = r.userId as string;
      await db.query(`UPDATE users SET phone_verified_at = coalesce(phone_verified_at, now()), failed_logins = 0 WHERE id=$1`, [userId]);
      const session = await this.sessions.create(db, userId, meta);
      return { ok: true as const, userId, session };
    });
  }

  // ─────────────── استعادة كلمة المرور ───────────────

  /**
   * الحساب اللي تنفع له الاستعادة برمز الجوال: موجود ونشط، وليس من فريق تسنّد
   * (حسابات الفريق تفتح لوحة المؤسس، وتُستعاد من الخادم فقط حتى يُبنى التحقق بخطوتين).
   */
  private async resetTarget(db: Db, identifier: string) {
    const id = identifier.trim();
    const phone = normalizeSaudiPhone(id);
    if (!phone && !id.includes('@')) return null;
    const u = await maybe<{ id: string; phone: string; status: string; platform_role: string | null }>(
      db,
      `SELECT id, phone, status, platform_role FROM users WHERE ${phone ? 'phone = $1' : 'lower(email) = lower($1)'} FOR UPDATE`,
      [phone ?? id],
    );
    if (!u || u.status !== 'ACTIVE' || u.platform_role) return null;
    return u;
  }

  /**
   * طلب رمز الاستعادة بالجوال أو البريد. الرمز يروح لجوال الحساب دائمًا.
   * الرد واحد سواء الحساب موجود أو لا، وحتى لو طلب رمزًا قبل ٤٥ ثانية أو تجاوز الحد اليومي (ما يُرسل رمز جديد وقتها).
   */
  async requestPasswordReset(identifier: string, meta: Meta) {
    await this.db.platform(async (db) => {
      const u = await this.resetTarget(db, identifier);
      if (!u) return;
      try {
        await this.otp.issue(db, u.phone, 'RESET_PASSWORD', u.id, { template: 'PASSWORD_RESET_OTP' });
      } catch (e) {
        if (e instanceof AppError && e.status === 429) return;
        throw e;
      }
      await audit(db, asUser(u.id), { tenantId: null, action: 'auth.password_reset_requested', entityType: 'user', entityId: u.id, ip: meta.ip ?? null });
    });
    return { ok: true as const, expiresInSec: OTP_TTL_MS / 1000, resendAfterSec: OTP_RESEND_MS / 1000 };
  }

  /**
   * تعيين كلمة مرور جديدة بالرمز: نفس قواعد القوة، والرمز لمرة واحدة وخمس محاولات.
   * بعدها: تنفك قفلة الحساب، يتوثق الجوال (الرمز وصل له)، تُلغى كل الجلسات، ويُنبَّه صاحب الحساب، ثم جلسة جديدة لهذا الجهاز.
   */
  async resetPassword(input: { identifier: string; code: string; password: string }, meta: Meta) {
    const pwErr = passwordPolicy(input.password);
    if (pwErr) throw Errors.badRequest('WEAK_PASSWORD', pwErr, WEAK_PASSWORD_EN);
    if (!/^\d{6}$/.test(input.code)) throw Errors.badRequest('INVALID_CODE', 'الرمز غير صحيح', 'Invalid code');
    // البصمة قبل البحث عن الحساب: نفس الزمن سواء الحساب موجود أو لا
    const passwordHash = await hashPassword(input.password);
    return this.db.platform(async (db) => {
      const u = await this.resetTarget(db, input.identifier);
      if (!u) throw noActiveCode();
      const r = await this.otp.check(db, u.phone, 'RESET_PASSWORD', input.code, { requireUser: true });
      if (!r.ok) return r;
      if (r.userId !== u.id) throw noActiveCode();
      await db.query(
        `UPDATE users SET password_hash=$2, failed_logins=0, locked_until=NULL, phone_verified_at=coalesce(phone_verified_at, now()) WHERE id=$1`,
        [u.id, passwordHash],
      );
      const revoked = await db.query(`UPDATE sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL`, [u.id]);
      await this.notifications.enqueue(db, { channel: 'SMS', recipient: u.phone, template: 'PASSWORD_CHANGED', payload: { via: 'RESET' } });
      await audit(db, asUser(u.id), {
        tenantId: null,
        action: 'auth.password_reset',
        entityType: 'user',
        entityId: u.id,
        after: { sessionsRevoked: revoked.rowCount ?? 0 },
        ip: meta.ip ?? null,
      });
      const session = await this.sessions.create(db, u.id, meta);
      return { ok: true as const, userId: u.id, session };
    });
  }

  // ─────────────── كلمة المرور والجلسات لصاحب الحساب ───────────────

  /** تغيير كلمة المرور بمعرفة الحالية؛ تُلغى بقية الجلسات وتبقى جلسة هذا الجهاز. */
  async changePassword(ctx: AuthContext, input: { currentPassword: string; newPassword: string }, meta: Meta) {
    const userId = userOf(ctx);
    const pwErr = passwordPolicy(input.newPassword);
    if (pwErr) throw Errors.badRequest('WEAK_PASSWORD', pwErr, WEAK_PASSWORD_EN);
    if (input.newPassword === input.currentPassword) throw Errors.badRequest('SAME_PASSWORD', 'كلمة المرور الجديدة نفس الحالية', 'The new password is the same as the current one');
    const passwordHash = await hashPassword(input.newPassword);
    return this.db.platform(async (db) => {
      const u = await one<{ password_hash: string | null; phone: string }>(db, `SELECT password_hash, phone FROM users WHERE id=$1 FOR UPDATE`, [userId]);
      if (!(await verifyPassword(input.currentPassword, u.password_hash))) {
        throw Errors.badRequest('WRONG_PASSWORD', 'كلمة المرور الحالية غير صحيحة', 'The current password is incorrect');
      }
      await db.query(`UPDATE users SET password_hash=$2 WHERE id=$1`, [userId, passwordHash]);
      const revoked = await db.query(`UPDATE sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL AND id IS DISTINCT FROM $2`, [userId, ctx.sessionId]);
      await this.notifications.enqueue(db, { channel: 'SMS', recipient: u.phone, template: 'PASSWORD_CHANGED', payload: { via: 'CHANGE' } });
      await audit(db, ctx, { tenantId: null, action: 'auth.password_changed', entityType: 'user', entityId: userId, after: { sessionsRevoked: revoked.rowCount ?? 0 }, ip: meta.ip ?? null });
      return { ok: true as const, sessionsRevoked: revoked.rowCount ?? 0 };
    });
  }

  /** الجلسات النشطة لصاحب الحساب (أجهزة الدخول): الحالية أولًا ومعلّمة، ثم البقية بآخر نشاط (آخر ٥٠). */
  async listSessions(ctx: AuthContext) {
    const userId = userOf(ctx);
    return this.db.platform(async (db) => {
      const rows = await many<{ id: string; created_at: Date; last_seen_at: Date; ip: string | null; user_agent: string | null }>(
        db,
        `SELECT id, created_at, last_seen_at, host(ip) AS ip, user_agent FROM sessions
         WHERE user_id=$1 AND revoked_at IS NULL AND expires_at > now()
         ORDER BY id IS NOT DISTINCT FROM $2 DESC, last_seen_at DESC LIMIT 50`,
        [userId, ctx.sessionId],
      );
      return rows.map((r) => ({ id: r.id, createdAt: r.created_at, lastSeenAt: r.last_seen_at, ip: r.ip, userAgent: r.user_agent, current: r.id === ctx.sessionId }));
    });
  }

  /** خروج جهاز واحد من أجهزة صاحب الحساب (ومنها الجهاز الحالي = تسجيل خروج). */
  async revokeSession(ctx: AuthContext, sessionId: string, meta: Meta) {
    const userId = userOf(ctx);
    return this.db.platform(async (db) => {
      const r = await maybe<{ id: string }>(db, `UPDATE sessions SET revoked_at=now() WHERE id=$2 AND user_id=$1 AND revoked_at IS NULL RETURNING id`, [userId, sessionId]);
      if (!r) throw Errors.notFound('session');
      await audit(db, ctx, { tenantId: null, action: 'auth.session_revoked', entityType: 'session', entityId: sessionId, ip: meta.ip ?? null });
      return { ok: true as const, current: sessionId === ctx.sessionId };
    });
  }

  /** خروج كل الأجهزة الأخرى، وتبقى جلسة هذا الجهاز. */
  async revokeOtherSessions(ctx: AuthContext, meta: Meta) {
    const userId = userOf(ctx);
    return this.db.platform(async (db) => {
      const r = await db.query(`UPDATE sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL AND id IS DISTINCT FROM $2`, [userId, ctx.sessionId]);
      await audit(db, ctx, { tenantId: null, action: 'auth.sessions_revoked', entityType: 'user', entityId: userId, after: { revoked: r.rowCount ?? 0 }, ip: meta.ip ?? null });
      return { ok: true as const, revoked: r.rowCount ?? 0 };
    });
  }

  async login(input: { identifier: string; password: string }, meta: Meta) {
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
