import { Inject, Injectable } from '@nestjs/common';
import { randomInt } from 'node:crypto';
import {
  PARTNER_CODE_ALPHABET,
  PARTNER_CODE_LENGTH,
  REFERRAL_COOKIE_DAYS,
  canRequestPayout,
  commissionBase,
  commissionReversal,
  conversionRate,
  formatSar,
  isSelfReferral,
  isValidSaudiIban,
  maskIban,
  normalizeIban,
  normalizePartnerCode,
  percentOf,
} from '@tasanad/domain';
import { CONFIG, type AppConfig } from '../../config.js';
import { DbService, many, maybe, one, type Db } from '../../db/db.service.js';
import { Errors } from '../../common/errors.js';
import { audit } from '../../common/audit.js';
import type { AuthContext } from '../../common/auth-context.js';
import { verifyPassword } from '../../common/crypto.js';
import { SettingsService } from '../settings/settings.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';

/** كوكي الإحالة: كود الشريك الذي فتح الزائر رابطه (HttpOnly، يقرؤه الخادم فقط). */
export const REFERRAL_COOKIE = 'tsn_ref';

export interface ReferralHint {
  code: string;
  /** LINK: من رابط الشريك (الكوكي)، CODE: كتبه التاجر بنفسه */
  source: 'LINK' | 'CODE';
}

type PartnerStatus = 'ACTIVE' | 'SUSPENDED';
type PayoutStatus = 'REQUESTED' | 'APPROVED' | 'PAID' | 'REJECTED';

interface PartnerRow {
  id: string;
  user_id: string;
  code: string;
  status: PartnerStatus;
  status_reason: string | null;
  payout_iban: string | null;
  payout_name: string | null;
  payout_updated_at: Date | null;
  created_at: Date;
}

interface ReferralRow {
  id: string;
  partner_id: string;
  status: 'SIGNED_UP' | 'QUALIFIED' | 'REJECTED';
  rate_bp: number | null;
  include_one_time: boolean | null;
  window_ends_at: Date | null;
}

interface PayoutRow {
  id: string;
  partner_id: string;
  amount: number;
  status: PayoutStatus;
  iban: string;
  beneficiary_name: string;
  account_updated_at: Date;
  requested_at: Date;
  decided_at: Date | null;
  reject_reason: string | null;
  paid_at: Date | null;
  transfer_ref: string | null;
}

export interface PartnerBalances {
  /** عمولات داخل مهلة الاسترداد (تصير متاحة بعدها) */
  pending: number;
  /** متاح للسحب الآن = المستحق − طلبات السحب المفتوحة − المصروف. سالب = مبلغ يُخصم من العمولات القادمة (استرداد بعد الصرف) */
  available: number;
  /** طلب سحب مفتوح (بانتظار الاعتماد أو التحويل) */
  inProgress: number;
  /** حُوّل للشريك */
  paid: number;
  /** مجموع ما استحقه قبل أي استرداد */
  earned: number;
  /** مجموع ما عُكس بسبب الاسترداد (سالب أو صفر) */
  reversed: number;
}

/** ترقيم إحالات الشريك الموثّقة من الأقدم (رقم ١ = أول إحالة). يُعرض الرقم للشريك بدل بيانات التاجر. */
const NUMBERED_REFERRALS = `
  SELECT r.id, row_number() OVER (ORDER BY r.created_at, r.id)::int AS no
  FROM partner_referrals r JOIN users u ON u.id=r.user_id
  WHERE r.partner_id=$1 AND u.phone_verified_at IS NOT NULL`;

function randomCode(): string {
  let s = '';
  for (let i = 0; i < PARTNER_CODE_LENGTH; i++) s += PARTNER_CODE_ALPHABET[randomInt(PARTNER_CODE_ALPHABET.length)];
  return s;
}

function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/**
 * برنامج شركاء تسنّد (القسم ٤٦):
 * - الشريك: مستخدم موثّق الجوال انضم للبرنامج (فريق تسنّد لا ينضم: تعارض مصالح).
 * - الإحالة: من رابط الشريك (كوكي ٦٠ يوم) أو كود يكتبه التاجر، مرة واحدة لكل مستخدم ولكل منشأة.
 * - التأهل: أول دفعة اشتراك مكتملة لمنشأة التاجر، وتُثبَّت معها شروط الاتفاق (النسبة والمدة ونوع الرسوم).
 * - العمولة: على المحصّل فعليًا قبل الضريبة، لكل دفعة داخل المدة، مرة واحدة لكل دفعة، معلّقة حتى تمر مهلة الاسترداد.
 * - الاسترداد يعكس العمولة بنسبته. السحب: طلب ← اعتماد ← تحويل يدوي برقم الحوالة.
 */
@Injectable()
export class PartnersService {
  constructor(
    private readonly db: DbService,
    private readonly settings: SettingsService,
    private readonly notifications: NotificationsService,
    @Inject(CONFIG) private readonly cfg: AppConfig,
  ) {}

  link(code: string): string {
    return `${this.cfg.webOrigin}/r/${code}`;
  }

  /** كود مكتوب له الأولوية، وإلا كود الرابط من الكوكي. */
  static hint(typed: string | null | undefined, cookie: string | null | undefined): ReferralHint | null {
    const t = normalizePartnerCode(typed ?? null);
    if (t) return { code: t, source: 'CODE' };
    const c = normalizePartnerCode(cookie ?? null);
    return c ? { code: c, source: 'LINK' } : null;
  }

  // ─────────────── عام ───────────────

  async program() {
    const c = await this.settings.get('partners.program');
    return {
      rateBp: c.rateBp,
      durationMonths: c.durationMonths,
      minPayout: c.minPayout,
      holdDays: c.holdDays,
      includeOneTimeFees: c.includeOneTimeFees,
      cookieDays: REFERRAL_COOKIE_DAYS,
    };
  }

  /**
   * زيارة رابط الإحالة: يرجع الكود إذا كان لشريك فعّال (فتُحفظ الكوكي).
   * الزيارة تُعدّ مرة لكل متصفح (إذا كانت الكوكي نفسها موجودة ما تنعد)، ولا تُعد زيارة الشريك لرابطه.
   * لا يُخزَّن عنوان الزائر ولا أي بيانات عنه: عدّاد يومي فقط.
   */
  async recordVisit(rawCode: string, opts: { existingCookie: string | null; userId: string | null; countable: boolean }): Promise<string | null> {
    const code = normalizePartnerCode(rawCode);
    if (!code) return null;
    return this.db.platform(async (db) => {
      const p = await maybe<{ id: string; user_id: string }>(db, `SELECT id, user_id FROM partners WHERE code=$1 AND status='ACTIVE'`, [code]);
      if (!p || p.user_id === opts.userId) return null;
      if (opts.countable && opts.existingCookie !== code) {
        await db.query(
          `INSERT INTO partner_visit_days (partner_id, day, visits) VALUES ($1, (now() AT TIME ZONE 'Asia/Riyadh')::date, 1)
           ON CONFLICT (partner_id, day) DO UPDATE SET visits = partner_visit_days.visits + 1`,
          [p.id],
        );
      }
      return code;
    });
  }

  /** كود يكتبه التاجر بنفسه: لازم يكون لشريك فعّال، وإلا رسالة واضحة بدل تجاهله بصمت. */
  async assertTypedCode(db: Db, hint: ReferralHint | null): Promise<void> {
    if (!hint || hint.source !== 'CODE') return;
    const p = await maybe(db, `SELECT 1 FROM partners WHERE code=$1 AND status='ACTIVE'`, [hint.code]);
    if (!p) throw Errors.badRequest('INVALID_REFERRAL_CODE', 'كود الإحالة غير صحيح أو غير فعّال', 'This referral code is not valid');
  }

  /**
   * ربط التاجر بالشريك، عند التسجيل (بدون منشأة) أو عند الدفع (مع المنشأة الجديدة). مرة واحدة لكل مستخدم:
   * - إحالة قائمة بانتظار أول دفعة تنتقل للمنشأة الجديدة إذا كانت السابقة محاولة دفع ما اكتملت.
   * - الإحالة الذاتية، ومن عنده منشأة مدفوعة من قبل: تُسجَّل مرفوضة بسببها ولا يُحتسب لها شيء.
   */
  async attach(db: Db, userId: string, hint: ReferralHint | null, tenantId: string | null): Promise<void> {
    const existing = await maybe<{ id: string; status: string; tenant_id: string | null }>(
      db,
      `SELECT id, status, tenant_id FROM partner_referrals WHERE user_id=$1 FOR UPDATE`,
      [userId],
    );
    if (existing) {
      if (tenantId && existing.status === 'SIGNED_UP' && existing.tenant_id !== tenantId) {
        await db.query(
          `UPDATE partner_referrals SET tenant_id=$2
           WHERE id=$1 AND (tenant_id IS NULL OR tenant_id IN (SELECT id FROM tenants WHERE status='PENDING_PAYMENT'))`,
          [existing.id, tenantId],
        );
      }
      return;
    }
    if (!hint) return;
    const partner = await maybe<{ id: string; user_id: string; email: string | null; phone: string }>(
      db,
      `SELECT p.id, p.user_id, u.email, u.phone FROM partners p JOIN users u ON u.id=p.user_id WHERE p.code=$1 AND p.status='ACTIVE'`,
      [hint.code],
    );
    if (!partner) return;
    const merchant = await one<{ email: string | null; phone: string }>(db, `SELECT email, phone FROM users WHERE id=$1`, [userId]);
    let reject: 'SELF_REFERRAL' | 'EXISTING_CUSTOMER' | null = null;
    if (isSelfReferral({ userId: partner.user_id, email: partner.email, phone: partner.phone }, { userId, email: merchant.email, phone: merchant.phone })) {
      reject = 'SELF_REFERRAL';
    } else {
      // عميل قائم: يملك منشأة تجاوزت مرحلة الدفع (مدفوعة الآن أو سابقًا)
      const customer = await maybe(db, `SELECT 1 FROM tenants WHERE owner_user_id=$1 AND status <> 'PENDING_PAYMENT' LIMIT 1`, [userId]);
      if (customer) reject = 'EXISTING_CUSTOMER';
    }
    const r = await maybe<{ id: string }>(
      db,
      `INSERT INTO partner_referrals (partner_id, user_id, tenant_id, source, status, reject_reason)
       VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING id`,
      [partner.id, userId, reject ? null : tenantId, hint.source, reject ? 'REJECTED' : 'SIGNED_UP', reject],
    );
    if (r) {
      await audit(db, null, {
        tenantId: reject ? null : tenantId,
        action: reject ? 'partner.referral.rejected' : 'partner.referral.created',
        entityType: 'partner_referral',
        entityId: r.id,
        after: { partnerId: partner.id, source: hint.source, reason: reject },
      });
    }
  }

  /**
   * دفعة اشتراك مؤكدة (داخل معاملة إشعار الدفع): أول دفعة تؤهل الإحالة وتثبّت شروطها، ثم عمولة هذه الدفعة
   * إذا كانت داخل المدة والشريك فعّال. القيد الفريد على الدفعة يمنع احتسابها مرتين.
   */
  async onPaymentPaid(db: Db, p: { id: string; tenant_id: string; invoice_id: string }): Promise<void> {
    const ref = await maybe<ReferralRow & { partner_status: PartnerStatus }>(
      db,
      `SELECT r.id, r.partner_id, r.status, r.rate_bp, r.include_one_time, r.window_ends_at, pa.status AS partner_status
       FROM partner_referrals r JOIN partners pa ON pa.id=r.partner_id
       WHERE r.tenant_id=$1 AND r.status IN ('SIGNED_UP','QUALIFIED') FOR UPDATE OF r`,
      [p.tenant_id],
    );
    if (!ref) return;
    const program = await this.settings.get('partners.program', db);
    let r: ReferralRow = ref;
    if (ref.status === 'SIGNED_UP') {
      r = await one<ReferralRow>(
        db,
        `UPDATE partner_referrals SET status='QUALIFIED', qualified_at=now(), window_ends_at=now() + make_interval(months => $2::int),
                rate_bp=$3, duration_months=$2, include_one_time=$4
         WHERE id=$1 RETURNING id, partner_id, status, rate_bp, include_one_time, window_ends_at`,
        [ref.id, program.durationMonths, program.rateBp, program.includeOneTimeFees],
      );
      await audit(db, null, {
        tenantId: p.tenant_id,
        action: 'partner.referral.qualified',
        entityType: 'partner_referral',
        entityId: r.id,
        after: { partnerId: r.partner_id, rateBp: program.rateBp, durationMonths: program.durationMonths, includeOneTimeFees: program.includeOneTimeFees },
      });
    }
    if (ref.partner_status !== 'ACTIVE') {
      await audit(db, null, {
        tenantId: p.tenant_id,
        action: 'partner.commission.skipped',
        entityType: 'platform_payment',
        entityId: p.id,
        after: { partnerId: r.partner_id, reason: 'PARTNER_SUSPENDED' },
      });
      return;
    }
    const inWindow = await one<{ ok: boolean }>(db, `SELECT now() < $1::timestamptz AS ok`, [r.window_ends_at]);
    if (!inWindow.ok) return;
    const inv = await one<{ recurring_subtotal: number; one_time_subtotal: number; vat_mode: 'NONE' | 'EXCLUSIVE' | 'INCLUSIVE'; vat: number }>(
      db,
      `SELECT recurring_subtotal, one_time_subtotal, vat_mode, vat FROM platform_invoices WHERE id=$1`,
      [p.invoice_id],
    );
    // الوعاء دائمًا قبل الضريبة، حتى لو كانت الأسعار شاملة الضريبة
    const base = commissionBase(
      { recurringSubtotal: inv.recurring_subtotal, oneTimeSubtotal: inv.one_time_subtotal, vatMode: inv.vat_mode, vat: inv.vat },
      !!r.include_one_time,
    );
    const amount = percentOf(base, r.rate_bp ?? 0);
    if (amount <= 0) return;
    const c = await maybe<{ id: string }>(
      db,
      `INSERT INTO partner_commissions (partner_id, referral_id, tenant_id, payment_id, kind, base, rate_bp, amount, available_at)
       VALUES ($1,$2,$3,$4,'EARNED',$5,$6,$7, now() + make_interval(days => $8::int))
       ON CONFLICT (payment_id) WHERE kind = 'EARNED' DO NOTHING RETURNING id`,
      [r.partner_id, r.id, p.tenant_id, p.id, base, r.rate_bp, amount, program.holdDays],
    );
    if (c) {
      await audit(db, null, {
        tenantId: p.tenant_id,
        action: 'partner.commission.earned',
        entityType: 'partner_commission',
        entityId: c.id,
        after: { partnerId: r.partner_id, paymentId: p.id, base, rateBp: r.rate_bp, amount },
      });
    }
  }

  /** استرداد دفعة (داخل نفس معاملة الاسترداد): يعكس عمولتها بنسبة المسترد. يرجع مبلغ العكس (سالب أو صفر). */
  async onRefund(db: Db, r: { paymentId: string; paymentAmount: number; refundedBefore: number; refundAmount: number; refundId: string }): Promise<number> {
    const earned = await maybe<{ partner_id: string; referral_id: string; tenant_id: string; amount: number; rate_bp: number; available_at: Date }>(
      db,
      `SELECT partner_id, referral_id, tenant_id, amount, rate_bp, available_at FROM partner_commissions WHERE payment_id=$1 AND kind='EARNED'`,
      [r.paymentId],
    );
    if (!earned) return 0;
    const delta = commissionReversal(earned.amount, r.paymentAmount, r.refundedBefore, r.refundAmount);
    if (delta >= 0) return 0;
    const c = await one<{ id: string }>(
      db,
      `INSERT INTO partner_commissions (partner_id, referral_id, tenant_id, payment_id, refund_id, kind, base, rate_bp, amount, available_at)
       VALUES ($1,$2,$3,$4,$5,'REVERSED',$6,$7,$8,$9) RETURNING id`,
      [earned.partner_id, earned.referral_id, earned.tenant_id, r.paymentId, r.refundId, r.refundAmount, earned.rate_bp, delta, earned.available_at],
    );
    await audit(db, null, {
      tenantId: earned.tenant_id,
      action: 'partner.commission.reversed',
      entityType: 'partner_commission',
      entityId: c.id,
      after: { partnerId: earned.partner_id, refundId: r.refundId, amount: delta },
    });
    return delta;
  }

  // ─────────────── لوحة الشريك ───────────────

  async join(ctx: AuthContext) {
    if (!ctx.userId) throw Errors.unauthenticated();
    if (ctx.platformRole) {
      throw Errors.conflict('STAFF_NOT_ELIGIBLE', 'فريق تسنّد ما ينضم لبرنامج الشركاء (تعارض مصالح)', 'Tasanad staff cannot join the partner programme');
    }
    if (!ctx.phoneVerified) throw Errors.badRequest('PHONE_NOT_VERIFIED', 'وثّق رقم جوالك أول', 'Verify your phone first');
    return this.db.platform(async (db) => {
      for (let i = 0; i < 8; i++) {
        const r = await maybe<{ id: string; code: string }>(
          db,
          `INSERT INTO partners (user_id, code, terms_accepted_at) VALUES ($1,$2,now()) ON CONFLICT DO NOTHING RETURNING id, code`,
          [ctx.userId, randomCode()],
        );
        if (r) {
          await audit(db, ctx, { tenantId: null, action: 'partner.joined', entityType: 'partner', entityId: r.id, after: { code: r.code } });
          return { code: r.code, link: this.link(r.code), created: true };
        }
        // منضم من قبل (أو طلبان معًا): نرجع نفس الشريك؛ غير ذلك تكرار كود نادر فنعيد المحاولة
        const mine = await maybe<{ code: string }>(db, `SELECT code FROM partners WHERE user_id=$1`, [ctx.userId]);
        if (mine) return { code: mine.code, link: this.link(mine.code), created: false };
      }
      throw new Error('partner code allocation failed');
    });
  }

  /** كل ما تعرضه لوحة الشريك في طلب واحد. `partner: null` إذا ما انضم بعد. */
  async me(ctx: AuthContext) {
    if (!ctx.userId) throw Errors.unauthenticated();
    const program = await this.program();
    return this.db.platform(async (db) => {
      const p = await maybe<PartnerRow>(db, `SELECT * FROM partners WHERE user_id=$1`, [ctx.userId]);
      if (!p) {
        const blockedReason = ctx.platformRole ? 'STAFF' : !ctx.phoneVerified ? 'PHONE_NOT_VERIFIED' : null;
        return { partner: null, program, canJoin: blockedReason === null, blockedReason };
      }
      const stats = await this.stats(db, p.id);
      const balances = await this.balances(db, p.id);
      const referrals = await this.referralsFor(db, p.id);
      const ledger = await this.ledgerFor(db, p.id);
      const payouts = await many<PayoutRow>(db, `SELECT * FROM partner_payouts WHERE partner_id=$1 ORDER BY requested_at DESC LIMIT 100`, [p.id]);
      const cfg = await this.settings.get('partners.program', db);
      return {
        partner: {
          code: p.code,
          link: this.link(p.code),
          status: p.status,
          statusReason: p.status === 'SUSPENDED' ? p.status_reason : null,
          joinedAt: p.created_at,
          payoutAccount: p.payout_iban ? { ibanMasked: maskIban(p.payout_iban), name: p.payout_name, updatedAt: p.payout_updated_at } : null,
        },
        program,
        stats,
        balances,
        canRequestPayout: p.status === 'ACTIVE' && !!p.payout_iban && balances.inProgress === 0 && canRequestPayout(balances.available, cfg),
        referrals,
        ledger,
        payouts: payouts.map((x) => this.payoutView(x, false)),
      };
    });
  }

  /** حساب استلام العمولات. يتطلب كلمة المرور الحالية، ويصل الشريك تنبيه بالتغيير (حماية من سرقة الجلسة). */
  async setPayoutAccount(ctx: AuthContext, input: { iban: string; name: string; password: string }) {
    if (!ctx.userId) throw Errors.unauthenticated();
    const iban = normalizeIban(input.iban);
    if (!isValidSaudiIban(iban)) {
      throw Errors.badRequest('INVALID_IBAN', 'رقم الآيبان غير صحيح، تأكد منه (يبدأ بـ SA وبعده ٢٢ رقم)', 'Invalid IBAN (SA followed by 22 digits)');
    }
    const name = input.name.trim().replace(/\s+/g, ' ');
    return this.db.platform(async (db) => {
      const before = await maybe<PartnerRow & { password_hash: string | null; phone: string }>(
        db,
        `SELECT p.*, u.password_hash, u.phone FROM partners p JOIN users u ON u.id=p.user_id WHERE p.user_id=$1 FOR UPDATE OF p`,
        [ctx.userId],
      );
      if (!before) throw Errors.notFound('partner');
      if (!(await verifyPassword(input.password, before.password_hash))) {
        throw Errors.badRequest('WRONG_PASSWORD', 'كلمة المرور غير صحيحة', 'Incorrect password');
      }
      const r = await one<{ payout_updated_at: Date }>(
        db,
        `UPDATE partners SET payout_iban=$2, payout_name=$3, payout_updated_at=now() WHERE id=$1 RETURNING payout_updated_at`,
        [before.id, iban, name],
      );
      await audit(db, ctx, {
        tenantId: null,
        action: 'partner.payout_account.updated',
        entityType: 'partner',
        entityId: before.id,
        before: before.payout_iban ? { iban: maskIban(before.payout_iban), name: before.payout_name } : null,
        after: { iban: maskIban(iban), name },
      });
      await this.notifications.enqueue(db, {
        channel: 'WHATSAPP',
        recipient: before.phone,
        template: 'PARTNER_PAYOUT_ACCOUNT_CHANGED',
        payload: { ibanLast4: iban.slice(-4) },
        dedupeKey: `partner-account:${before.id}:${r.payout_updated_at.toISOString()}`,
      });
      return { ibanMasked: maskIban(iban), name, updatedAt: r.payout_updated_at };
    });
  }

  async requestPayout(ctx: AuthContext, input: { amount?: number }) {
    if (!ctx.userId) throw Errors.unauthenticated();
    return this.db.platform(async (db) => {
      const program = await this.settings.get('partners.program', db);
      const p = await maybe<PartnerRow>(db, `SELECT * FROM partners WHERE user_id=$1 FOR UPDATE`, [ctx.userId]);
      if (!p) throw Errors.notFound('partner');
      if (p.status !== 'ACTIVE') throw Errors.conflict('PARTNER_SUSPENDED', 'حسابك في البرنامج موقوف، تواصل مع فريق تسنّد', 'Your partner account is suspended');
      if (!p.payout_iban || !p.payout_name || !p.payout_updated_at) {
        throw Errors.badRequest('PAYOUT_ACCOUNT_REQUIRED', 'أضف حسابك البنكي (الآيبان) أول', 'Add your bank account (IBAN) first');
      }
      const bal = await this.balances(db, p.id);
      if (bal.inProgress > 0) throw Errors.conflict('PAYOUT_IN_PROGRESS', 'عندك طلب سحب قيد المراجعة', 'You already have a payout in progress');
      const amount = input.amount ?? bal.available;
      if (amount < program.minPayout) {
        throw Errors.badRequest(
          'BELOW_MIN_PAYOUT',
          `الحد الأدنى للسحب ${formatSar(program.minPayout, 'ar', { compact: true })}`,
          `Minimum payout is ${formatSar(program.minPayout, 'en', { compact: true })}`,
          { minPayout: program.minPayout, available: bal.available },
        );
      }
      if (amount > bal.available) {
        throw Errors.badRequest('INSUFFICIENT_BALANCE', `المتاح للسحب ${formatSar(Math.max(0, bal.available), 'ar')}`, `Available: ${formatSar(Math.max(0, bal.available), 'en')}`, {
          available: bal.available,
        });
      }
      const row = await one<PayoutRow>(
        db,
        `INSERT INTO partner_payouts (partner_id, amount, iban, beneficiary_name, account_updated_at) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
        [p.id, amount, p.payout_iban, p.payout_name, p.payout_updated_at],
      );
      await audit(db, ctx, { tenantId: null, action: 'partner.payout.requested', entityType: 'partner_payout', entityId: row.id, after: { amount, iban: maskIban(p.payout_iban) } });
      return this.payoutView(row, false);
    });
  }

  // ─────────────── لوحة المؤسس ───────────────

  async osList(q: { search?: string; status?: PartnerStatus }) {
    return this.db.platform(async (db) => {
      const partners = await many<Record<string, unknown> & { visits: number; subscribers: number }>(
        db,
        `SELECT p.id, p.code, p.status, p.created_at AS "createdAt", u.full_name AS name, u.phone, u.email,
                coalesce(v.visits,0)::int AS visits, coalesce(r.signups,0)::int AS signups, coalesce(r.subscribers,0)::int AS subscribers,
                coalesce(c.pending,0)::bigint AS pending,
                (coalesce(c.matured,0) - coalesce(x.open,0) - coalesce(x.paid,0))::bigint AS available,
                coalesce(x.open,0)::bigint AS "inProgress", coalesce(x.paid,0)::bigint AS paid
         FROM partners p JOIN users u ON u.id=p.user_id
         LEFT JOIN (SELECT partner_id, sum(visits) AS visits FROM partner_visit_days GROUP BY partner_id) v ON v.partner_id=p.id
         LEFT JOIN (SELECT rr.partner_id,
                           count(*) FILTER (WHERE rr.status <> 'REJECTED' AND ru.phone_verified_at IS NOT NULL) AS signups,
                           count(*) FILTER (WHERE rr.status = 'QUALIFIED') AS subscribers
                    FROM partner_referrals rr JOIN users ru ON ru.id=rr.user_id GROUP BY rr.partner_id) r ON r.partner_id=p.id
         LEFT JOIN (SELECT partner_id, sum(amount) FILTER (WHERE available_at > now()) AS pending,
                           sum(amount) FILTER (WHERE available_at <= now()) AS matured
                    FROM partner_commissions GROUP BY partner_id) c ON c.partner_id=p.id
         LEFT JOIN (SELECT partner_id, sum(amount) FILTER (WHERE status IN ('REQUESTED','APPROVED')) AS open,
                           sum(amount) FILTER (WHERE status = 'PAID') AS paid
                    FROM partner_payouts GROUP BY partner_id) x ON x.partner_id=p.id
         WHERE ($1::text IS NULL OR u.full_name ILIKE $1 OR p.code ILIKE $1 OR u.phone ILIKE $1 OR u.email ILIKE $1) AND ($2::text IS NULL OR p.status=$2)
         ORDER BY p.created_at DESC LIMIT 500`,
        [q.search ? `%${escapeLike(q.search)}%` : null, q.status ?? null],
      );
      const t = await one<{ pending: number; matured: number; open: number; paid: number; openCount: number }>(
        db,
        `SELECT coalesce((SELECT sum(amount) FROM partner_commissions WHERE available_at > now()),0)::bigint AS pending,
                coalesce((SELECT sum(amount) FROM partner_commissions WHERE available_at <= now()),0)::bigint AS matured,
                coalesce((SELECT sum(amount) FROM partner_payouts WHERE status IN ('REQUESTED','APPROVED')),0)::bigint AS open,
                coalesce((SELECT sum(amount) FROM partner_payouts WHERE status='PAID'),0)::bigint AS paid,
                (SELECT count(*)::int FROM partner_payouts WHERE status IN ('REQUESTED','APPROVED')) AS "openCount"`,
      );
      return {
        partners: partners.map((p) => ({ ...p, conversionRate: conversionRate(p.subscribers, p.visits) })),
        totals: { pending: t.pending, available: t.matured - t.open - t.paid, inProgress: t.open, paid: t.paid, openPayouts: t.openCount },
      };
    });
  }

  async osDetail(id: string) {
    return this.db.platform(async (db) => {
      const p = await maybe<PartnerRow & { name: string; phone: string; email: string | null }>(
        db,
        `SELECT p.*, u.full_name AS name, u.phone, u.email FROM partners p JOIN users u ON u.id=p.user_id WHERE p.id=$1`,
        [id],
      );
      if (!p) throw Errors.notFound('partner');
      const referrals = await many(
        db,
        `SELECT r.id, n.no, r.status, r.reject_reason AS "rejectReason", r.source, r.created_at AS "createdAt", r.qualified_at AS "qualifiedAt",
                r.window_ends_at AS "windowEndsAt", r.rate_bp AS "rateBp", r.tenant_id AS "tenantId", t.name_ar AS "tenantName", t.status AS "tenantStatus",
                u.full_name AS "merchantName", (u.phone_verified_at IS NOT NULL) AS verified,
                coalesce((SELECT sum(c.amount) FROM partner_commissions c WHERE c.referral_id=r.id),0)::bigint AS earned
         FROM partner_referrals r JOIN users u ON u.id=r.user_id LEFT JOIN tenants t ON t.id=r.tenant_id
         LEFT JOIN (${NUMBERED_REFERRALS}) n ON n.id=r.id
         WHERE r.partner_id=$1 ORDER BY r.created_at DESC`,
        [id],
      );
      const payouts = await many<PayoutRow>(db, `SELECT * FROM partner_payouts WHERE partner_id=$1 ORDER BY requested_at DESC`, [id]);
      return {
        partner: {
          id: p.id,
          code: p.code,
          link: this.link(p.code),
          status: p.status,
          statusReason: p.status_reason,
          name: p.name,
          phone: p.phone,
          email: p.email,
          joinedAt: p.created_at,
          payoutAccount: p.payout_iban ? { iban: p.payout_iban, name: p.payout_name, updatedAt: p.payout_updated_at } : null,
        },
        stats: await this.stats(db, id),
        balances: await this.balances(db, id),
        referrals,
        ledger: await this.ledgerFor(db, id),
        payouts: payouts.map((x) => this.payoutView(x, true)),
      };
    });
  }

  async osSetStatus(ctx: AuthContext, id: string, status: PartnerStatus, reason: string) {
    return this.db.platform(async (db) => {
      const p = await maybe<PartnerRow>(db, `SELECT * FROM partners WHERE id=$1 FOR UPDATE`, [id]);
      if (!p) throw Errors.notFound('partner');
      if (p.user_id === ctx.userId) throw Errors.forbidden('partners.self');
      await db.query(`UPDATE partners SET status=$2, status_reason=$3 WHERE id=$1`, [id, status, reason]);
      await audit(db, ctx, { tenantId: null, action: 'partner.status', entityType: 'partner', entityId: id, before: { status: p.status }, after: { status, reason } });
      return { id, status };
    });
  }

  async osPayouts(q: { status?: PayoutStatus | 'OPEN' }) {
    return this.db.platform(async (db) => {
      const rows = await many<PayoutRow & { code: string; name: string; phone: string; partner_status: PartnerStatus }>(
        db,
        `SELECT x.*, p.code, p.status AS partner_status, u.full_name AS name, u.phone
         FROM partner_payouts x JOIN partners p ON p.id=x.partner_id JOIN users u ON u.id=p.user_id
         WHERE ($1::text IS NULL OR ($1 = 'OPEN' AND x.status IN ('REQUESTED','APPROVED')) OR x.status=$1)
         ORDER BY (x.status IN ('REQUESTED','APPROVED')) DESC, x.requested_at DESC LIMIT 500`,
        [q.status ?? null],
      );
      const balances = new Map<string, PartnerBalances>();
      for (const r of rows) {
        if ((r.status === 'REQUESTED' || r.status === 'APPROVED') && !balances.has(r.partner_id)) balances.set(r.partner_id, await this.balances(db, r.partner_id));
      }
      return rows.map((r) => {
        const open = r.status === 'REQUESTED' || r.status === 'APPROVED';
        return {
          ...this.payoutView(r, true),
          partner: { id: r.partner_id, code: r.code, name: r.name, phone: r.phone, status: r.partner_status },
          // الطلب مغطى إذا بقي الرصيد غير سالب بعد احتسابه (استرداد بعد الطلب قد ينقصه)
          covered: open ? (balances.get(r.partner_id)?.available ?? 0) >= 0 : null,
          // تغيّر الحساب البنكي قبل الطلب بأقل من ٧ أيام: يستحق تأكيدًا مع الشريك قبل التحويل
          accountRecentlyChanged: open ? new Date(r.requested_at).getTime() - new Date(r.account_updated_at).getTime() < 7 * 86_400_000 : null,
        };
      });
    });
  }

  async osDecidePayout(
    ctx: AuthContext,
    id: string,
    decision: { action: 'APPROVE' } | { action: 'REJECT'; reason: string } | { action: 'PAID'; transferRef: string },
  ) {
    return this.db.platform(async (db) => {
      const x = await maybe<PayoutRow & { partner_user_id: string; phone: string }>(
        db,
        `SELECT x.*, p.user_id AS partner_user_id, u.phone FROM partner_payouts x JOIN partners p ON p.id=x.partner_id JOIN users u ON u.id=p.user_id
         WHERE x.id=$1 FOR UPDATE OF x`,
        [id],
      );
      if (!x) throw Errors.notFound('payout');
      // من يعتمد أو يصرف ما يكون هو الشريك نفسه
      if (x.partner_user_id === ctx.userId) throw Errors.forbidden('partners.self');
      const wrong = () => Errors.conflict('PAYOUT_STATE', 'حالة الطلب ما تسمح بهذا الإجراء', 'This payout is not in a state that allows this action', { status: x.status });
      if (decision.action === 'APPROVE' || decision.action === 'PAID') {
        if (decision.action === 'APPROVE' && x.status !== 'REQUESTED') throw wrong();
        if (decision.action === 'PAID' && x.status !== 'APPROVED') throw wrong();
        // الرصيد ما زال يغطي الطلب؟ (استرداد بعد الطلب يعكس عمولات)
        const bal = await this.balances(db, x.partner_id);
        if (bal.available < 0) {
          throw Errors.conflict(
            'BALANCE_CHANGED',
            'رصيد الشريك نقص بعد الطلب (استرداد)، ارفض الطلب ليطلب من جديد بالمبلغ الصحيح',
            'The partner balance dropped after the request (refund); reject it so they can request the correct amount',
            { available: bal.available },
          );
        }
      } else if (x.status !== 'REQUESTED' && x.status !== 'APPROVED') {
        throw wrong();
      }
      let row: PayoutRow;
      if (decision.action === 'APPROVE') {
        row = await one<PayoutRow>(db, `UPDATE partner_payouts SET status='APPROVED', decided_by=$2, decided_at=now() WHERE id=$1 RETURNING *`, [id, ctx.userId]);
      } else if (decision.action === 'REJECT') {
        row = await one<PayoutRow>(db, `UPDATE partner_payouts SET status='REJECTED', decided_by=$2, decided_at=now(), reject_reason=$3 WHERE id=$1 RETURNING *`, [
          id,
          ctx.userId,
          decision.reason,
        ]);
        await this.notifications.enqueue(db, {
          channel: 'WHATSAPP',
          recipient: x.phone,
          template: 'PARTNER_PAYOUT_REJECTED',
          payload: { amount: formatSar(x.amount, 'ar'), amountEn: formatSar(x.amount, 'en'), reason: decision.reason },
          dedupeKey: `partner-payout-rejected:${id}`,
        });
      } else {
        row = await one<PayoutRow>(db, `UPDATE partner_payouts SET status='PAID', paid_by=$2, paid_at=now(), transfer_ref=$3 WHERE id=$1 RETURNING *`, [
          id,
          ctx.userId,
          decision.transferRef,
        ]);
        await this.notifications.enqueue(db, {
          channel: 'WHATSAPP',
          recipient: x.phone,
          template: 'PARTNER_PAYOUT_PAID',
          payload: { amount: formatSar(x.amount, 'ar'), amountEn: formatSar(x.amount, 'en'), ibanLast4: x.iban.slice(-4), transferRef: decision.transferRef },
          dedupeKey: `partner-payout-paid:${id}`,
        });
      }
      await audit(db, ctx, {
        tenantId: null,
        action: `partner.payout.${decision.action.toLowerCase()}`,
        entityType: 'partner_payout',
        entityId: id,
        before: { status: x.status },
        after: {
          status: row.status,
          amount: x.amount,
          ...(decision.action === 'REJECT' ? { reason: decision.reason } : {}),
          ...(decision.action === 'PAID' ? { transferRef: decision.transferRef } : {}),
        },
      });
      return this.payoutView(row, true);
    });
  }

  // ─────────────── مساعدات ───────────────

  private async stats(db: Db, partnerId: string) {
    const s = await one<{ visits: number; signups: number; subscribers: number }>(
      db,
      `SELECT (SELECT coalesce(sum(visits),0)::int FROM partner_visit_days WHERE partner_id=$1) AS visits,
              (SELECT count(*)::int FROM partner_referrals r JOIN users u ON u.id=r.user_id
                WHERE r.partner_id=$1 AND r.status <> 'REJECTED' AND u.phone_verified_at IS NOT NULL) AS signups,
              (SELECT count(*)::int FROM partner_referrals WHERE partner_id=$1 AND status='QUALIFIED') AS subscribers`,
      [partnerId],
    );
    return { ...s, conversionRate: conversionRate(s.subscribers, s.visits) };
  }

  async balances(db: Db, partnerId: string): Promise<PartnerBalances> {
    const c = await one<{ pending: number; matured: number; earned: number; reversed: number }>(
      db,
      `SELECT coalesce(sum(amount) FILTER (WHERE available_at > now()),0)::bigint AS pending,
              coalesce(sum(amount) FILTER (WHERE available_at <= now()),0)::bigint AS matured,
              coalesce(sum(amount) FILTER (WHERE kind='EARNED'),0)::bigint AS earned,
              coalesce(sum(amount) FILTER (WHERE kind='REVERSED'),0)::bigint AS reversed
       FROM partner_commissions WHERE partner_id=$1`,
      [partnerId],
    );
    const x = await one<{ open: number; paid: number }>(
      db,
      `SELECT coalesce(sum(amount) FILTER (WHERE status IN ('REQUESTED','APPROVED')),0)::bigint AS open,
              coalesce(sum(amount) FILTER (WHERE status='PAID'),0)::bigint AS paid
       FROM partner_payouts WHERE partner_id=$1`,
      [partnerId],
    );
    return { pending: c.pending, available: c.matured - x.open - x.paid, inProgress: x.open, paid: x.paid, earned: c.earned, reversed: c.reversed };
  }

  /** إحالات الشريك بدون بيانات التاجر: رقم تسلسلي وتاريخ وحالة ومبلغ (التسجيلات الموثّقة فقط). */
  private async referralsFor(db: Db, partnerId: string) {
    return many<{
      no: number;
      status: string;
      rejectReason: string | null;
      source: string;
      createdAt: Date;
      qualifiedAt: Date | null;
      windowEndsAt: Date | null;
      rateBp: number | null;
      earned: number;
    }>(
      db,
      `SELECT n.no, r.status, r.reject_reason AS "rejectReason", r.source, r.created_at AS "createdAt",
              r.qualified_at AS "qualifiedAt", r.window_ends_at AS "windowEndsAt", r.rate_bp AS "rateBp",
              coalesce((SELECT sum(c.amount) FROM partner_commissions c WHERE c.referral_id=r.id),0)::bigint AS earned
       FROM (${NUMBERED_REFERRALS}) n JOIN partner_referrals r ON r.id=n.id
       ORDER BY n.no DESC`,
      [partnerId],
    );
  }

  /** سجل العمليات: العمولات وعكسها مع رقم الإحالة، وطلبات السحب. */
  private async ledgerFor(db: Db, partnerId: string) {
    return many<{
      id: string;
      type: 'EARNED' | 'REVERSED' | 'PAYOUT';
      amount: number;
      at: Date;
      availableAt: Date | null;
      referralNo: number | null;
      payoutStatus: PayoutStatus | null;
      base: number | null;
      rateBp: number | null;
    }>(
      db,
      `WITH refs AS (${NUMBERED_REFERRALS})
       SELECT * FROM (
         SELECT c.id, c.kind AS type, c.amount, c.created_at AS at, c.available_at AS "availableAt", refs.no AS "referralNo",
                NULL::text AS "payoutStatus", c.base, c.rate_bp AS "rateBp"
         FROM partner_commissions c LEFT JOIN refs ON refs.id=c.referral_id WHERE c.partner_id=$1
         UNION ALL
         SELECT x.id, 'PAYOUT', -x.amount, x.requested_at, NULL, NULL, x.status, NULL, NULL
         FROM partner_payouts x WHERE x.partner_id=$1
       ) l ORDER BY at DESC LIMIT 300`,
      [partnerId],
    );
  }

  private payoutView(x: PayoutRow, full: boolean) {
    return {
      id: x.id,
      amount: x.amount,
      status: x.status,
      iban: full ? x.iban : maskIban(x.iban),
      beneficiaryName: x.beneficiary_name,
      accountUpdatedAt: full ? x.account_updated_at : null,
      requestedAt: x.requested_at,
      decidedAt: x.decided_at,
      rejectReason: x.reject_reason,
      paidAt: x.paid_at,
      transferRef: x.transfer_ref,
    };
  }
}
