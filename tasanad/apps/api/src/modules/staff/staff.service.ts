import { Inject, Injectable } from '@nestjs/common';
import { DEFAULT_MAX_DISCOUNT_BP, ROLE_LABELS, effectivePermissions, type MerchantRole, type Permission } from '@tasanad/domain';
import { CONFIG, type AppConfig } from '../../config.js';
import { DbService, isUniqueViolation, many, maybe, one, type Db } from '../../db/db.service.js';
import { AppError, Errors } from '../../common/errors.js';
import { audit } from '../../common/audit.js';
import { hashPassword, hmac, normalizeSaudiPhone, passwordPolicy, randomToken } from '../../common/crypto.js';
import { tenantOf, type AuthContext } from '../../common/auth-context.js';
import { SessionsService } from '../../common/sessions.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { OtpService } from '../auth/otp.service.js';

export const INVITE_TTL_DAYS = 7;
/** حد الدعوات لكل منشأة في اليوم (كل دعوة رسالة نصية لها تكلفة). */
export const INVITE_DAILY_LIMIT = 50;
const RESEND_COOLDOWN_MS = 60_000;
const MAX_SENDS = 5;

export type InviteRole = Exclude<MerchantRole, 'OWNER'>;

export interface Grants {
  role: InviteRole;
  jobTitle?: string | null;
  branchIds?: string[] | null;
  maxDiscountBp?: number | null;
  granted?: Permission[];
  revoked?: Permission[];
}

interface MemberRow {
  id: string;
  user_id: string;
  role: MerchantRole;
  granted: string[];
  revoked: string[];
  max_discount_bp: number | null;
  branch_ids: string[] | null;
  status: 'ACTIVE' | 'INVITED' | 'DISABLED';
}

const forbidden = (code: string, ar: string, en: string, details?: unknown) => new AppError(403, code, ar, en, details);

/** ‎+966512345678 ← 05•••••678 (للعرض لمن يحمل رابط الدعوة فقط) */
export function maskPhone(phone: string): string {
  const local = `0${phone.slice(4)}`;
  return `${local.slice(0, 2)}•••••${local.slice(-3)}`;
}

/** الصلاحيات المضافة والمسحوبة تُحفظ كفرق عن صلاحيات الدور، بلا تكرار وبترتيب ثابت. */
function normalizeDiff(g: Grants) {
  const granted = [...new Set(g.granted ?? [])].sort();
  const revoked = [...new Set(g.revoked ?? [])].filter((p) => !granted.includes(p as Permission)).sort();
  return { granted, revoked };
}

/**
 * الموظفون والدعوات.
 * - كل التحقق في الخادم: لا أحد يمنح صلاحية أو خصمًا أو فرعًا أوسع مما عنده، ولا يعدّل من هو أعلى منه أو نفسه.
 * - صاحب المنشأة لا يُعدَّل ولا يُوقف من هنا (نقل الملكية إجراء منفصل).
 * - إيقاف الموظف يقطع وصوله للمنشأة من الطلب التالي (الجلسة تتحقق من العضوية في كل طلب).
 */
@Injectable()
export class StaffService {
  constructor(
    private readonly db: DbService,
    private readonly sessions: SessionsService,
    private readonly notifications: NotificationsService,
    private readonly otp: OtpService,
    @Inject(CONFIG) private readonly cfg: AppConfig,
  ) {}

  private tokenHash(token: string): Buffer {
    return hmac(this.cfg.sessionSecret, `invite:${token}`);
  }

  private link(token: string): string {
    return `${this.cfg.webOrigin.replace(/\/$/, '')}/invite/${token}`;
  }

  /** المنفّذ لا يمنح أكثر مما عنده. */
  private assertWithinActor(ctx: AuthContext, g: { role: MerchantRole; granted: string[]; revoked: string[]; maxDiscountBp: number | null; branchIds: string[] | null }) {
    const actor = ctx.membership;
    if (!actor) throw Errors.forbidden();
    const target = effectivePermissions(g);
    const missing = [...target].filter((p) => !actor.permissions.has(p)).sort();
    if (missing.length) {
      throw forbidden('PERMISSION_ESCALATION', 'ما تقدر تعطي صلاحيات ما عندك', 'You cannot grant permissions you do not have', { permissions: missing });
    }
    const discount = g.maxDiscountBp ?? DEFAULT_MAX_DISCOUNT_BP[g.role];
    if (discount > actor.maxDiscountBp) {
      throw forbidden('DISCOUNT_ABOVE_YOURS', 'حد الخصم أعلى من حدّك', 'Discount limit is above your own', { max: actor.maxDiscountBp });
    }
    if (actor.branchIds) {
      if (!g.branchIds || g.branchIds.some((b) => !actor.branchIds!.includes(b))) {
        throw forbidden('BRANCH_SCOPE', 'تقدر تختار الفروع اللي عندك صلاحية عليها فقط', 'You can only assign your own branches');
      }
    }
  }

  /** لا يعدّل نفسه، ولا صاحب المنشأة، ولا من صلاحياته أوسع من المنفّذ. */
  private assertCanManage(ctx: AuthContext, m: MemberRow) {
    if (m.user_id === ctx.userId) throw Errors.badRequest('CANNOT_EDIT_SELF', 'ما تقدر تعدّل حسابك أنت من هنا', 'You cannot change your own membership here');
    if (m.role === 'OWNER') throw forbidden('OWNER_PROTECTED', 'حساب صاحب المنشأة ما يُعدَّل من هنا', 'The owner membership cannot be changed here');
    const theirs = effectivePermissions({ role: m.role, granted: m.granted, revoked: m.revoked });
    const actor = ctx.membership!;
    if ([...theirs].some((p) => !actor.permissions.has(p))) {
      throw forbidden('MEMBER_ABOVE_YOU', 'صلاحيات هذا الموظف أوسع من صلاحياتك', 'This member has permissions you do not have');
    }
    if (actor.branchIds) {
      const mb = m.branch_ids && m.branch_ids.length ? m.branch_ids : null;
      if (!mb || mb.some((b) => !actor.branchIds!.includes(b))) {
        throw forbidden('BRANCH_SCOPE', 'هذا الموظف على فروع خارج صلاحيتك', 'This member works in branches outside your scope');
      }
    }
  }

  private async assertBranches(db: Db, tenantId: string, branchIds: string[] | null | undefined) {
    if (!branchIds || branchIds.length === 0) return null;
    const ids = [...new Set(branchIds)];
    const found = await many<{ id: string }>(db, `SELECT id FROM branches WHERE tenant_id=$1 AND id = ANY($2::uuid[])`, [tenantId, ids]);
    if (found.length !== ids.length) throw Errors.badRequest('UNKNOWN_BRANCH', 'فيه فرع غير موجود', 'Unknown branch');
    return ids.sort();
  }

  async list(ctx: AuthContext) {
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const members = await many<Record<string, unknown> & { branch_ids: string[] | null; role: MerchantRole; granted: string[]; revoked: string[]; max_discount_bp: number | null }>(
        db,
        `SELECT m.id, m.user_id, u.full_name, u.phone, m.role, m.job_title, m.branch_ids, m.max_discount_bp, m.granted, m.revoked, m.status, m.created_at
         FROM memberships m JOIN users u ON u.id = m.user_id
         WHERE m.tenant_id = $1
         ORDER BY (m.role = 'OWNER') DESC, (m.status = 'ACTIVE') DESC, u.full_name`,
        [tenantId],
      );
      const invitations = await many<Record<string, unknown> & { branch_ids: string[] | null }>(
        db,
        `SELECT id, phone, full_name, role, job_title, branch_ids, max_discount_bp, granted, revoked, expires_at, send_count, last_sent_at, created_at,
                expires_at < now() AS expired
         FROM staff_invitations WHERE tenant_id=$1 AND status='PENDING' ORDER BY created_at DESC`,
        [tenantId],
      );
      // مدير الفرع يرى من يعمل في فروعه (ومن له كل الفروع) فقط
      const scope = ctx.membership?.branchIds ?? null;
      const visible = (b: string[] | null) => !scope || !b || b.length === 0 || b.some((x) => scope.includes(x));
      return {
        members: members
          .filter((m) => visible(m.branch_ids))
          .map((m) => ({
            id: m.id,
            userId: m.user_id,
            fullName: m.full_name,
            phone: m.phone,
            role: m.role,
            jobTitle: m.job_title,
            branchIds: m.branch_ids && m.branch_ids.length ? m.branch_ids : null,
            maxDiscountBp: m.max_discount_bp ?? DEFAULT_MAX_DISCOUNT_BP[m.role],
            customDiscount: m.max_discount_bp !== null,
            granted: m.granted,
            revoked: m.revoked,
            permissions: [...effectivePermissions({ role: m.role, granted: m.granted, revoked: m.revoked })].sort(),
            status: m.status,
            isSelf: m.user_id === ctx.userId,
            createdAt: m.created_at,
          })),
        invitations: invitations
          .filter((i) => visible(i.branch_ids))
          .map((i) => ({
            id: i.id,
            phone: i.phone,
            fullName: i.full_name,
            role: i.role,
            jobTitle: i.job_title,
            branchIds: i.branch_ids && i.branch_ids.length ? i.branch_ids : null,
            maxDiscountBp: i.max_discount_bp,
            granted: i.granted,
            revoked: i.revoked,
            expiresAt: i.expires_at,
            expired: i.expired,
            sendCount: i.send_count,
            lastSentAt: i.last_sent_at,
            createdAt: i.created_at,
          })),
      };
    });
  }

  async invite(ctx: AuthContext, input: Grants & { phone: string; fullName: string }) {
    const tenantId = tenantOf(ctx);
    const phone = normalizeSaudiPhone(input.phone);
    if (!phone) throw Errors.badRequest('INVALID_PHONE', 'رقم الجوال لازم يكون سعودي ويبدأ بـ 05', 'Phone must be a Saudi mobile number');
    const { granted, revoked } = normalizeDiff(input);
    return this.db.tenant(tenantId, async (db) => {
      const branchIds = await this.assertBranches(db, tenantId, input.branchIds);
      const maxDiscountBp = input.maxDiscountBp ?? null;
      this.assertWithinActor(ctx, { role: input.role, granted, revoked, maxDiscountBp, branchIds });

      const today = await one<{ n: number }>(db, `SELECT count(*)::int AS n FROM staff_invitations WHERE tenant_id=$1 AND created_at > now() - interval '1 day'`, [tenantId]);
      if (today.n >= INVITE_DAILY_LIMIT) throw Errors.tooMany(3600);

      const existing = await maybe<{ status: string }>(
        db,
        `SELECT m.status FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.tenant_id=$1 AND u.phone=$2`,
        [tenantId, phone],
      );
      if (existing?.status === 'DISABLED') {
        throw Errors.conflict('MEMBER_DISABLED', 'هذا الرقم لموظف موقوف عندك، فعّله بدل الدعوة', 'This number belongs to a disabled member; re-enable them instead');
      }
      if (existing) throw Errors.conflict('ALREADY_MEMBER', 'هذا الرقم موظف عندك من قبل', 'This number is already a member');

      // دعوة منتهية بنفس الرقم تُلغى تلقائيًا قبل إنشاء الجديدة
      await db.query(`UPDATE staff_invitations SET status='REVOKED', revoked_at=now() WHERE tenant_id=$1 AND phone=$2 AND status='PENDING' AND expires_at < now()`, [tenantId, phone]);

      const token = randomToken(32);
      const expiresAt = new Date(Date.now() + INVITE_TTL_DAYS * 86_400_000);
      let id: string;
      try {
        const r = await one<{ id: string }>(
          db,
          `INSERT INTO staff_invitations (tenant_id, phone, full_name, role, granted, revoked, max_discount_bp, branch_ids, job_title, token_hash, expires_at, invited_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
          [tenantId, phone, input.fullName.trim(), input.role, granted, revoked, maxDiscountBp, branchIds, input.jobTitle?.trim() || null, this.tokenHash(token), expiresAt, ctx.userId],
        );
        id = r.id;
      } catch (e) {
        if (isUniqueViolation(e)) throw Errors.conflict('INVITE_PENDING', 'فيه دعوة معلّقة لهذا الرقم، أعد إرسالها بدل دعوة جديدة', 'An invitation is already pending for this number');
        throw e;
      }
      await this.sendInvite(db, tenantId, phone, token, input.role, expiresAt, `staff-invite:${id}:1`);
      await audit(db, ctx, { tenantId, action: 'staff.invited', entityType: 'staff_invitation', entityId: id, after: { role: input.role, branchIds, maxDiscountBp, granted, revoked } });
      return { id, expiresAt: expiresAt.toISOString(), link: this.link(token) };
    });
  }

  private async sendInvite(db: Db, tenantId: string, phone: string, token: string, role: InviteRole, expiresAt: Date, dedupeKey: string) {
    const t = await one<{ name_ar: string }>(db, `SELECT name_ar FROM tenants WHERE id=$1`, [tenantId]);
    await this.notifications.enqueue(db, {
      tenantId,
      channel: 'SMS',
      recipient: phone,
      template: 'STAFF_INVITE',
      payload: { tenant: t.name_ar, role: ROLE_LABELS[role].ar, roleEn: ROLE_LABELS[role].en, link: this.link(token) },
      // الرابط فيه رمز سري: يُحجب من الصندوق بعد الإرسال أو الانتهاء
      containsSecret: true,
      dedupeKey,
      expiresAt,
    });
  }

  /** إعادة الإرسال تولّد رابطًا جديدًا (القديم يتوقف) وتمدد الصلاحية. */
  async resend(ctx: AuthContext, id: string) {
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const inv = await maybe<{ id: string; phone: string; role: InviteRole; granted: string[]; revoked: string[]; max_discount_bp: number | null; branch_ids: string[] | null; send_count: number; last_sent_at: Date }>(
        db,
        `SELECT id, phone, role, granted, revoked, max_discount_bp, branch_ids, send_count, last_sent_at FROM staff_invitations WHERE tenant_id=$1 AND id=$2 AND status='PENDING' FOR UPDATE`,
        [tenantId, id],
      );
      if (!inv) throw Errors.notFound('invitation');
      this.assertWithinActor(ctx, { role: inv.role, granted: inv.granted, revoked: inv.revoked, maxDiscountBp: inv.max_discount_bp, branchIds: inv.branch_ids });
      if (inv.send_count >= MAX_SENDS) throw Errors.badRequest('RESEND_LIMIT', 'وصلت حد إعادة الإرسال لهذي الدعوة، ألغها وأنشئ دعوة جديدة', 'Resend limit reached; revoke and invite again');
      const wait = new Date(inv.last_sent_at).getTime() + RESEND_COOLDOWN_MS - Date.now();
      if (wait > 0) throw Errors.tooMany(Math.ceil(wait / 1000));
      const token = randomToken(32);
      const expiresAt = new Date(Date.now() + INVITE_TTL_DAYS * 86_400_000);
      await db.query(
        `UPDATE staff_invitations SET token_hash=$3, expires_at=$4, send_count=send_count+1, last_sent_at=now() WHERE tenant_id=$1 AND id=$2`,
        [tenantId, id, this.tokenHash(token), expiresAt],
      );
      await this.sendInvite(db, tenantId, inv.phone, token, inv.role, expiresAt, `staff-invite:${id}:${inv.send_count + 1}`);
      await audit(db, ctx, { tenantId, action: 'staff.invite_resent', entityType: 'staff_invitation', entityId: id });
      return { id, expiresAt: expiresAt.toISOString(), link: this.link(token) };
    });
  }

  async revokeInvitation(ctx: AuthContext, id: string) {
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const inv = await maybe<{ role: InviteRole; granted: string[]; revoked: string[]; max_discount_bp: number | null; branch_ids: string[] | null }>(
        db,
        `SELECT role, granted, revoked, max_discount_bp, branch_ids FROM staff_invitations WHERE tenant_id=$1 AND id=$2 AND status='PENDING' FOR UPDATE`,
        [tenantId, id],
      );
      if (!inv) throw Errors.notFound('invitation');
      this.assertWithinActor(ctx, { role: inv.role, granted: inv.granted, revoked: inv.revoked, maxDiscountBp: inv.max_discount_bp, branchIds: inv.branch_ids });
      await db.query(`UPDATE staff_invitations SET status='REVOKED', revoked_at=now() WHERE tenant_id=$1 AND id=$2`, [tenantId, id]);
      await audit(db, ctx, { tenantId, action: 'staff.invite_revoked', entityType: 'staff_invitation', entityId: id });
      return { ok: true };
    });
  }

  private async loadMember(db: Db, tenantId: string, id: string): Promise<MemberRow> {
    const m = await maybe<MemberRow>(
      db,
      `SELECT id, user_id, role, granted, revoked, max_discount_bp, branch_ids, status FROM memberships WHERE tenant_id=$1 AND id=$2 FOR UPDATE`,
      [tenantId, id],
    );
    if (!m) throw Errors.notFound('member');
    return m;
  }

  async update(ctx: AuthContext, id: string, input: Partial<Grants>) {
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const m = await this.loadMember(db, tenantId, id);
      this.assertCanManage(ctx, m);
      const role = (input.role ?? m.role) as InviteRole;
      const roleChanged = input.role !== undefined && input.role !== m.role;
      // إرسال أي من granted/revoked يستبدل الاثنين معًا (الناقص = فارغ).
      // تغيير الدور بدونهما يبدأ من صلاحيات الدور الجديد كما هي.
      const diff =
        input.granted !== undefined || input.revoked !== undefined
          ? normalizeDiff({ role, granted: input.granted ?? [], revoked: input.revoked ?? [] })
          : roleChanged
            ? { granted: [] as string[], revoked: [] as string[] }
            : { granted: m.granted, revoked: m.revoked };
      const branchIds = input.branchIds !== undefined ? await this.assertBranches(db, tenantId, input.branchIds) : m.branch_ids && m.branch_ids.length ? m.branch_ids : null;
      const maxDiscountBp = input.maxDiscountBp !== undefined ? input.maxDiscountBp : roleChanged ? null : m.max_discount_bp;
      this.assertWithinActor(ctx, { role, granted: diff.granted, revoked: diff.revoked, maxDiscountBp, branchIds });
      const before = { role: m.role, granted: m.granted, revoked: m.revoked, maxDiscountBp: m.max_discount_bp, branchIds: m.branch_ids };
      await db.query(
        `UPDATE memberships SET role=$3, granted=$4, revoked=$5, max_discount_bp=$6, branch_ids=$7, job_title = CASE WHEN $8::boolean THEN $9 ELSE job_title END
         WHERE tenant_id=$1 AND id=$2`,
        [tenantId, id, role, diff.granted, diff.revoked, maxDiscountBp, branchIds, input.jobTitle !== undefined, input.jobTitle?.trim() || null],
      );
      await audit(db, ctx, { tenantId, action: 'staff.updated', entityType: 'membership', entityId: id, before, after: { role, granted: diff.granted, revoked: diff.revoked, maxDiscountBp, branchIds } });
      return { ok: true };
    });
  }

  async setStatus(ctx: AuthContext, id: string, status: 'ACTIVE' | 'DISABLED') {
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const m = await this.loadMember(db, tenantId, id);
      this.assertCanManage(ctx, m);
      if (m.status === status) return { ok: true, status };
      await db.query(`UPDATE memberships SET status=$3 WHERE tenant_id=$1 AND id=$2`, [tenantId, id, status]);
      await audit(db, ctx, { tenantId, action: status === 'DISABLED' ? 'staff.disabled' : 'staff.enabled', entityType: 'membership', entityId: id, before: { status: m.status }, after: { status } });
      return { ok: true, status };
    });
  }

  // ───────────── جهة الموظف المدعو (رابط الدعوة) ─────────────

  private async findInvitation(db: Db, token: string, lock = false) {
    if (!/^[\w-]{20,100}$/.test(token)) return null;
    const inv = await maybe<{
      id: string;
      tenant_id: string;
      phone: string;
      full_name: string;
      role: InviteRole;
      granted: string[];
      revoked: string[];
      max_discount_bp: number | null;
      branch_ids: string[] | null;
      job_title: string | null;
      expires_at: Date;
      tenant_name: string;
    }>(
      db,
      `SELECT i.id, i.tenant_id, i.phone, i.full_name, i.role, i.granted, i.revoked, i.max_discount_bp, i.branch_ids, i.job_title, i.expires_at, t.name_ar AS tenant_name
       FROM staff_invitations i JOIN tenants t ON t.id = i.tenant_id
       WHERE i.token_hash=$1 AND i.status='PENDING' ${lock ? 'FOR UPDATE OF i' : ''}`,
      [this.tokenHash(token)],
    );
    if (!inv || new Date(inv.expires_at).getTime() < Date.now()) return null;
    return inv;
  }

  private invalid() {
    return Errors.badRequest('INVITE_INVALID', 'رابط الدعوة غير صالح أو منتهي، اطلب من مديرك دعوة جديدة', 'This invitation link is invalid or expired');
  }

  async view(token: string, viewer: AuthContext | null) {
    return this.db.platform(async (db) => {
      const inv = await this.findInvitation(db, token);
      if (!inv) throw this.invalid();
      const account = await maybe<{ id: string }>(db, `SELECT id FROM users WHERE phone=$1`, [inv.phone]);
      let viewerMatches = false;
      if (viewer?.userId) {
        const v = await maybe<{ phone: string }>(db, `SELECT phone FROM users WHERE id=$1`, [viewer.userId]);
        viewerMatches = v?.phone === inv.phone;
      }
      return {
        tenantName: inv.tenant_name,
        fullName: inv.full_name,
        role: inv.role,
        roleLabel: ROLE_LABELS[inv.role],
        jobTitle: inv.job_title,
        phoneMasked: maskPhone(inv.phone),
        expiresAt: inv.expires_at,
        accountExists: !!account,
        signedInAsInvitee: viewerMatches,
      };
    });
  }

  /** رمز تحقق لجوال الدعوة (للحساب الجديد فقط؛ صاحب الحساب الموجود يسجل دخوله). */
  async sendOtp(token: string) {
    return this.db.platform(async (db) => {
      const inv = await this.findInvitation(db, token, true);
      if (!inv) throw this.invalid();
      const account = await maybe(db, `SELECT 1 FROM users WHERE phone=$1`, [inv.phone]);
      if (account) throw Errors.conflict('LOGIN_REQUIRED', 'عندك حساب في تسنّد بهذا الرقم، سجّل دخولك ثم افتح الرابط', 'You already have an account; sign in, then open the link again');
      const r = await this.otp.issue(db, inv.phone, 'ACCEPT_INVITE', null, { tenantId: inv.tenant_id });
      return { ...r, phoneMasked: maskPhone(inv.phone) };
    });
  }

  async accept(
    token: string,
    viewer: AuthContext | null,
    input: { code?: string; fullName?: string; password?: string; email?: string | null },
    meta: { ip?: string | null; userAgent?: string | null },
  ): Promise<{ ok: true; tenantId: string; session?: { token: string } } | { ok: false; attemptsLeft: number }> {
    if (input.password) {
      const pwErr = passwordPolicy(input.password);
      if (pwErr) throw Errors.badRequest('WEAK_PASSWORD', pwErr, 'Password must be at least 10 characters with letters and digits');
    }
    const passwordHash = input.password ? await hashPassword(input.password) : null;
    return this.db.platform(async (db) => {
      const inv = await this.findInvitation(db, token, true);
      if (!inv) throw this.invalid();
      const account = await maybe<{ id: string }>(db, `SELECT id FROM users WHERE phone=$1`, [inv.phone]);
      let userId: string;
      let session: { token: string } | undefined;

      if (account) {
        // حساب موجود: القبول بجلسة صاحب الرقم فقط (لا طريق دخول جديد برمز الدعوة)
        if (!viewer?.userId) throw Errors.conflict('LOGIN_REQUIRED', 'عندك حساب في تسنّد بهذا الرقم، سجّل دخولك ثم افتح الرابط', 'You already have an account; sign in, then open the link again');
        if (viewer.userId !== account.id) throw forbidden('INVITE_OTHER_ACCOUNT', 'الدعوة لرقم جوال مختلف عن حسابك الحالي', 'This invitation is for a different phone number than your account');
        userId = account.id;
      } else {
        if (!input.code || !input.fullName || !passwordHash) throw Errors.badRequest('ACCEPT_FIELDS', 'أدخل الاسم وكلمة المرور ورمز التحقق', 'Name, password and verification code are required');
        const check = await this.otp.check(db, inv.phone, 'ACCEPT_INVITE', input.code);
        if (!check.ok) return check;
        try {
          const u = await one<{ id: string }>(
            db,
            `INSERT INTO users (full_name, email, phone, password_hash, phone_verified_at, terms_accepted_at, locale) VALUES ($1,$2,$3,$4,now(),now(),'ar') RETURNING id`,
            [input.fullName.trim(), input.email?.trim().toLowerCase() || null, inv.phone, passwordHash],
          );
          userId = u.id;
        } catch (e) {
          if (isUniqueViolation(e)) throw Errors.conflict('ACCOUNT_EXISTS', 'البريد أو الرقم مسجّل عندنا، سجّل دخولك', 'Phone or email already registered');
          throw e;
        }
      }

      const existing = await maybe<{ id: string; status: string }>(db, `SELECT id, status FROM memberships WHERE tenant_id=$1 AND user_id=$2`, [inv.tenant_id, userId]);
      if (existing?.status === 'DISABLED') throw forbidden('MEMBER_DISABLED', 'عضويتك في هذي المنشأة موقوفة، تواصل مع مديرك', 'Your membership in this business is disabled');
      if (!existing) {
        await db.query(
          `INSERT INTO memberships (tenant_id, user_id, role, granted, revoked, max_discount_bp, branch_ids, job_title, status)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'ACTIVE')`,
          [inv.tenant_id, userId, inv.role, inv.granted, inv.revoked, inv.max_discount_bp, inv.branch_ids, inv.job_title],
        );
      }
      await db.query(`UPDATE staff_invitations SET status='ACCEPTED', accepted_by=$2, accepted_at=now() WHERE id=$1`, [inv.id, userId]);
      await audit(db, null, { tenantId: inv.tenant_id, action: 'staff.invite_accepted', entityType: 'staff_invitation', entityId: inv.id, after: { userId, role: inv.role } });

      if (viewer?.sessionId && viewer.userId === userId) {
        await db.query(`UPDATE sessions SET active_tenant_id=$2 WHERE id=$1`, [viewer.sessionId, inv.tenant_id]);
      } else {
        const s = await this.sessions.create(db, userId, { ...meta, tenantId: inv.tenant_id });
        session = { token: s.token };
      }
      return { ok: true, tenantId: inv.tenant_id, session };
    });
  }
}
