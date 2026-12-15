import { randomInt } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  ACCOUNTS,
  GIFT_CARD_LIMITS,
  formatGiftCardCode,
  formatSar,
  generateGiftCardCode,
  giftCardCancelPosting,
  giftCardIssuePosting,
  giftCardLast4,
  type GiftCardDesign,
  type GiftCardFunding,
} from '@tasanad/domain';
import { CONFIG, type AppConfig } from '../../config.js';
import { DbService, isUniqueViolation, many, maybe, one, type Db } from '../../db/db.service.js';
import { Errors } from '../../common/errors.js';
import { audit } from '../../common/audit.js';
import { normalizeSaudiPhone } from '../../common/crypto.js';
import { assertBranchAccess, hasPerm, tenantOf, userOf, type AuthContext } from '../../common/auth-context.js';
import { rateLimit } from '../../common/rate-limit.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { postJournal, riyadhDate } from '../accounting/ledger.js';
import { loadBranch } from '../orders/order-engine.js';
import { GiftErrors, giftCardHeldAmount, giftCodeHash, requireGiftCode } from './gift-card-ledger.js';
import { searchPatterns } from '../../common/search.js';

export interface IssueGiftCardInput {
  /** معرف العملية من الجهاز: إعادة الإرسال لا تصدر بطاقة ثانية */
  id: string;
  branchId: string;
  amount: number;
  design: GiftCardDesign;
  senderName?: string | null;
  recipientName?: string | null;
  recipientPhone?: string | null;
  message?: string | null;
  /** موعد إرسال البطاقة لجوال المستلم (فارغ = بدون إرسال آلي) */
  sendAt?: string | null;
  payment: { method: GiftCardFunding; tendered?: number | null; reference?: string | null };
}

export interface CancelGiftCardInput {
  reason: string;
  /** طريقة رد الرصيد المتبقي للمشتري (للبطاقة المباعة فقط) */
  refundMethod?: 'CASH' | 'CARD_TERMINAL' | 'BANK_TRANSFER' | null;
  /** الفرع الذي يُرد منه المبلغ (لازم للرد النقدي من الوردية) */
  branchId?: string | null;
  reference?: string | null;
}

interface CardRow {
  id: string;
  code_last4: string;
  initial_amount: number;
  balance: number;
  status: 'ACTIVE' | 'CANCELLED';
  source: 'SOLD' | 'COMPLIMENTARY';
  design: GiftCardDesign;
  issue_branch_id: string | null;
}

const CARD_COLUMNS = `g.id, g.code_last4 AS "last4", g.initial_amount AS "initialAmount", g.balance, g.status, g.source, g.design,
  g.sender_name AS "senderName", g.recipient_name AS "recipientName", g.recipient_phone AS "recipientPhone", g.message,
  g.send_at AS "sendAt", g.issue_branch_id AS "branchId", b.name_ar AS "branchName", u.full_name AS "issuedBy",
  g.code_replaced_at AS "codeReplacedAt", g.cancelled_at AS "cancelledAt", g.cancel_reason AS "cancelReason", g.created_at AS "createdAt"`;

@Injectable()
export class GiftCardsService {
  constructor(
    private readonly db: DbService,
    private readonly notifications: NotificationsService,
    @Inject(CONFIG) private readonly cfg: AppConfig,
  ) {}

  private link(normalized: string): string {
    return `${this.cfg.webOrigin}/gift/${normalized}`;
  }

  // ─────────────── الإصدار ───────────────

  async issue(ctx: AuthContext, input: IssueGiftCardInput) {
    const tenantId = tenantOf(ctx);
    const userId = userOf(ctx);
    const method = input.payment.method;
    if (method === 'COMPLIMENTARY') {
      if (!hasPerm(ctx, 'giftcards.manage')) throw Errors.forbidden('giftcards.manage');
    } else if (!hasPerm(ctx, 'giftcards.sell') && !hasPerm(ctx, 'giftcards.manage')) {
      throw Errors.forbidden('giftcards.sell');
    }
    assertBranchAccess(ctx, input.branchId);
    if (!Number.isInteger(input.amount) || input.amount < GIFT_CARD_LIMITS.min || input.amount > GIFT_CARD_LIMITS.max) {
      throw Errors.badRequest('GIFT_AMOUNT_RANGE', `مبلغ البطاقة لازم يكون بين ${formatSar(GIFT_CARD_LIMITS.min)} و${formatSar(GIFT_CARD_LIMITS.max)}`, 'Gift card amount is out of range', {
        min: GIFT_CARD_LIMITS.min,
        max: GIFT_CARD_LIMITS.max,
      });
    }
    const recipientPhone = input.recipientPhone ? normalizeSaudiPhone(input.recipientPhone) : null;
    if (input.recipientPhone && !recipientPhone) throw Errors.badRequest('INVALID_PHONE', 'رقم جوال المستلم غير صحيح', 'Invalid recipient phone');
    let sendAt: Date | null = null;
    if (input.sendAt) {
      if (!recipientPhone) throw Errors.badRequest('RECIPIENT_PHONE_REQUIRED', 'اكتب جوال المستلم عشان نرسل له البطاقة', 'A recipient phone is required to send the card');
      sendAt = new Date(input.sendAt);
      const now = Date.now();
      if (Number.isNaN(sendAt.getTime()) || sendAt.getTime() < now - 10 * 60_000 || sendAt.getTime() > now + 366 * 86400_000) {
        throw Errors.badRequest('INVALID_SEND_AT', 'موعد الإرسال غير صحيح', 'Invalid send time');
      }
    }
    if (method === 'CASH' && input.payment.tendered != null && input.payment.tendered < input.amount) {
      throw Errors.badRequest('TENDERED_TOO_LOW', 'المبلغ المستلم أقل من المطلوب', 'Tendered amount is less than due');
    }

    return this.db.tenant(tenantId, async (db) => {
      await db.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 11))`, [input.id]);
      const prior = await maybe<{ gift_card_id: string; amount: number; payment_method: string; change_due: number | null }>(
        db,
        `SELECT gift_card_id, amount, payment_method, change_due FROM gift_card_transactions WHERE tenant_id=$1 AND idempotency_key=$2`,
        [tenantId, `issue:${input.id}`],
      );
      if (prior) {
        if (prior.amount !== input.amount || prior.payment_method !== method) {
          throw Errors.conflict('IDEMPOTENCY_MISMATCH', 'نفس رقم العملية استُخدم لبطاقة مختلفة', 'This operation id was used for a different card');
        }
        // الرمز يظهر مرة واحدة فقط؛ إعادة الإرسال ترجع البطاقة بدون رمز (يُستبدل الرمز من صفحة البطاقة إذا ضاع)
        const card = await this.cardDetail(db, tenantId, prior.gift_card_id);
        return { ...card, code: null, link: null, change: prior.change_due ?? 0, replayed: true };
      }

      const branch = await loadBranch(db, tenantId, input.branchId);
      const shift = await maybe<{ id: string }>(db, `SELECT id FROM cashier_shifts WHERE tenant_id=$1 AND branch_id=$2 AND opened_by=$3 AND status='OPEN'`, [tenantId, branch.id, userId]);
      if (method === 'CASH' && !shift) throw Errors.conflict('SHIFT_REQUIRED', 'البيع النقدي يحتاج وردية مفتوحة', 'Cash sales need an open shift');

      const source = method === 'COMPLIMENTARY' ? 'COMPLIMENTARY' : 'SOLD';
      let normalized = '';
      let card: { id: string } | null = null;
      for (let attempt = 0; attempt < 3 && !card; attempt++) {
        normalized = generateGiftCardCode((n) => randomInt(n));
        try {
          await db.query('SAVEPOINT gift_code');
          card = await one<{ id: string }>(
            db,
            `INSERT INTO gift_cards (tenant_id, code_hash, code_last4, initial_amount, balance, source, design, sender_name, recipient_name, recipient_phone, message, send_at, issue_branch_id, issued_by)
             VALUES ($1,$2,$3,$4,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
            [
              tenantId,
              giftCodeHash(normalized),
              giftCardLast4(normalized),
              input.amount,
              source,
              input.design,
              input.senderName?.trim() || null,
              input.recipientName?.trim() || null,
              recipientPhone,
              input.message?.trim() || null,
              sendAt,
              branch.id,
              userId,
            ],
          );
          await db.query('RELEASE SAVEPOINT gift_code');
        } catch (e) {
          // تصادم بصمة (احتمال ضئيل جدًا مع ٨٠ بت): نولّد رمزًا آخر
          if (!isUniqueViolation(e)) throw e;
          await db.query('ROLLBACK TO SAVEPOINT gift_code');
        }
      }
      if (!card) throw Errors.conflict('GIFT_CODE_RETRY', 'صار خطأ مؤقت، حاول مرة ثانية', 'Please try again');

      const change = method === 'CASH' && input.payment.tendered != null ? input.payment.tendered - input.amount : 0;
      const tx = await one<{ id: string }>(
        db,
        `INSERT INTO gift_card_transactions (tenant_id, gift_card_id, kind, amount, balance_after, branch_id, shift_id, payment_method, tendered, change_due, reference, idempotency_key, created_by)
         VALUES ($1,$2,'ISSUE',$3,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
        [
          tenantId,
          card.id,
          input.amount,
          branch.id,
          shift?.id ?? null,
          method,
          method === 'CASH' ? (input.payment.tendered ?? input.amount) : null,
          method === 'CASH' ? change : null,
          input.payment.reference?.trim() || null,
          `issue:${input.id}`,
          userId,
        ],
      );
      await postJournal(db, {
        tenantId,
        branchId: branch.id,
        entryDate: riyadhDate(),
        sourceType: 'GIFT_CARD',
        sourceId: tx.id,
        purpose: 'GIFT_CARD_ISSUE',
        memo: `${source === 'SOLD' ? 'بيع' : 'إهداء'} بطاقة هدية •••• ${giftCardLast4(normalized)}`,
        lines: giftCardIssuePosting({ amount: input.amount, method }),
        userId,
      });

      const link = this.link(normalized);
      if (recipientPhone && sendAt) {
        const t = await one<{ name_ar: string; name_en: string | null }>(db, `SELECT name_ar, name_en FROM tenants WHERE id=$1`, [tenantId]);
        await this.notifications.enqueue(db, {
          tenantId,
          channel: 'WHATSAPP',
          recipient: recipientPhone,
          template: 'GIFT_CARD',
          payload: {
            store: t.name_ar,
            storeEn: t.name_en ?? t.name_ar,
            amount: formatSar(input.amount, 'ar'),
            amountEn: formatSar(input.amount, 'en'),
            sender: input.senderName?.trim() || null,
            message: input.message?.trim() || null,
            link,
          },
          containsSecret: true,
          dedupeKey: `giftcard-send:${card.id}`,
          sendAfter: sendAt,
        });
      }
      await audit(db, ctx, {
        tenantId,
        action: 'giftcard.issued',
        entityType: 'gift_card',
        entityId: card.id,
        after: { amount: input.amount, method, source, design: input.design, last4: giftCardLast4(normalized), branchId: branch.id, sendAt },
      });
      const detail = await this.cardDetail(db, tenantId, card.id);
      return { ...detail, code: formatGiftCardCode(normalized), link, change, replayed: false };
    });
  }

  // ─────────────── الاستعلام ───────────────

  /** بحث الكاشير برمز البطاقة (لمعرفة الرصيد قبل الاستخدام). */
  async lookup(ctx: AuthContext, code: string) {
    const tenantId = tenantOf(ctx);
    if (!(['pos.sell', 'giftcards.sell', 'giftcards.view', 'giftcards.manage'] as const).some((p) => hasPerm(ctx, p))) throw Errors.forbidden('pos.sell');
    rateLimit(`gift-lookup:${ctx.userId ?? ctx.device?.id}`, 30, 600_000);
    const normalized = requireGiftCode(code);
    return this.db.tenant(tenantId, async (db) => {
      const c = await maybe<{ id: string; last4: string; balance: number; initialAmount: number; status: string; design: string; recipientName: string | null }>(
        db,
        `SELECT id, code_last4 AS "last4", balance, initial_amount AS "initialAmount", status, design, recipient_name AS "recipientName" FROM gift_cards WHERE tenant_id=$1 AND code_hash=$2`,
        [tenantId, giftCodeHash(normalized)],
      );
      if (!c) throw GiftErrors.notFound();
      return { ...c, held: await giftCardHeldAmount(db, tenantId, c.id) };
    });
  }

  private assertView(ctx: AuthContext) {
    if (!hasPerm(ctx, 'giftcards.view') && !hasPerm(ctx, 'giftcards.manage')) throw Errors.forbidden('giftcards.view');
  }

  async list(ctx: AuthContext, q: { status?: 'ACTIVE' | 'CANCELLED'; search?: string; page: number; pageSize: number }) {
    const tenantId = tenantOf(ctx);
    this.assertView(ctx);
    const scope = ctx.membership?.branchIds ?? null;
    return this.db.tenant(tenantId, async (db) => {
      const { text, phone } = searchPatterns(q.search);
      const params = [tenantId, q.status ?? null, text, scope, phone];
      const where = `g.tenant_id=$1 AND ($2::text IS NULL OR g.status=$2)
        AND ($3::text IS NULL OR g.code_last4 ILIKE $3 OR g.recipient_name ILIKE $3 OR g.sender_name ILIKE $3 OR g.recipient_phone ILIKE $3
             OR ($5::text IS NOT NULL AND g.recipient_phone LIKE $5))
        AND ($4::uuid[] IS NULL OR g.issue_branch_id = ANY($4::uuid[]))`;
      const items = await many(
        db,
        `SELECT ${CARD_COLUMNS} FROM gift_cards g LEFT JOIN branches b ON b.id=g.issue_branch_id LEFT JOIN users u ON u.id=g.issued_by
         WHERE ${where} ORDER BY g.created_at DESC LIMIT $6 OFFSET $7`,
        [...params, q.pageSize, (q.page - 1) * q.pageSize],
      );
      const count = await one<{ n: number }>(db, `SELECT count(*)::int AS n FROM gift_cards g WHERE ${where}`, params);
      // ملخص المطابقة يظهر لمن يرى كل الفروع فقط
      const summary = scope ? null : await this.reconciliation(db, tenantId);
      return { items, total: count.n, page: q.page, pageSize: q.pageSize, summary };
    });
  }

  /**
   * مطابقة الأرصدة مع الدفاتر: رصيد حساب الالتزام = مجموع أرصدة البطاقات + المحجوز لطلبات إلكترونية لم يكتمل دفعها.
   */
  async reconciliation(db: Db, tenantId: string) {
    const r = await one<{ outstanding: number; active: number; held: number; ledger: number }>(
      db,
      `SELECT
         coalesce((SELECT sum(balance) FROM gift_cards WHERE tenant_id=$1),0)::bigint AS outstanding,
         (SELECT count(*) FROM gift_cards WHERE tenant_id=$1 AND status='ACTIVE')::int AS active,
         coalesce((SELECT sum(p.amount) FROM order_payments p JOIN orders o ON o.id=p.order_id
                   WHERE p.tenant_id=$1 AND p.method='GIFT_CARD' AND p.status='PAID' AND o.payment_status IN ('UNPAID','PARTIALLY_PAID') AND o.status <> 'CANCELLED'),0)::bigint AS held,
         coalesce((SELECT sum(l.credit - l.debit) FROM journal_lines l JOIN accounts a ON a.id=l.account_id WHERE l.tenant_id=$1 AND a.code=$2),0)::bigint AS ledger`,
      [tenantId, ACCOUNTS.GIFT_CARD_LIABILITY],
    );
    return { ...r, matches: r.ledger === r.outstanding + r.held };
  }

  async get(ctx: AuthContext, id: string) {
    const tenantId = tenantOf(ctx);
    this.assertView(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const card = await this.cardDetail(db, tenantId, id);
      const scope = ctx.membership?.branchIds;
      if (scope && (!card.branchId || !scope.includes(card.branchId))) throw GiftErrors.notFound();
      const transactions = await many(
        db,
        `SELECT t.id, t.kind, t.amount, t.balance_after AS "balanceAfter", t.payment_method AS "paymentMethod", t.created_at AS "createdAt",
                t.order_id AS "orderId", o.order_no AS "orderNo", b.name_ar AS "branchName", u.full_name AS "byName", t.note
         FROM gift_card_transactions t LEFT JOIN orders o ON o.id=t.order_id LEFT JOIN branches b ON b.id=t.branch_id LEFT JOIN users u ON u.id=t.created_by
         WHERE t.tenant_id=$1 AND t.gift_card_id=$2 ORDER BY t.created_at, t.id`,
        [tenantId, id],
      );
      return { ...card, held: await giftCardHeldAmount(db, tenantId, id), transactions };
    });
  }

  private async cardDetail(db: Db, tenantId: string, id: string) {
    const c = await maybe<Record<string, unknown> & { id: string; branchId: string | null }>(
      db,
      `SELECT ${CARD_COLUMNS} FROM gift_cards g LEFT JOIN branches b ON b.id=g.issue_branch_id LEFT JOIN users u ON u.id=g.issued_by WHERE g.tenant_id=$1 AND g.id=$2`,
      [tenantId, id],
    );
    if (!c) throw GiftErrors.notFound();
    return c;
  }

  // ─────────────── الإلغاء واستبدال الرمز ───────────────

  async cancel(ctx: AuthContext, id: string, input: CancelGiftCardInput) {
    const tenantId = tenantOf(ctx);
    const userId = userOf(ctx);
    if (!hasPerm(ctx, 'giftcards.manage')) throw Errors.forbidden('giftcards.manage');
    return this.db.tenant(tenantId, async (db) => {
      const c = await maybe<CardRow>(db, `SELECT id, code_last4, initial_amount, balance, status, source, design, issue_branch_id FROM gift_cards WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [tenantId, id]);
      if (!c) throw GiftErrors.notFound();
      this.assertCardScope(ctx, c);
      if (c.status !== 'ACTIVE') throw GiftErrors.inactive();
      if ((await giftCardHeldAmount(db, tenantId, id)) > 0) {
        throw Errors.conflict('GIFT_CARD_HAS_HOLDS', 'فيه طلب إلكتروني معلّق مدفوع جزئيًا بهالبطاقة، انتظر اكتماله أو ألغه أول', 'An unfinished online order holds part of this card');
      }
      const amount = c.balance;
      let method: GiftCardFunding = 'COMPLIMENTARY';
      let shiftId: string | null = null;
      const branchId = input.branchId ?? c.issue_branch_id;
      if (c.source === 'SOLD' && amount > 0) {
        if (!input.refundMethod) throw Errors.badRequest('REFUND_METHOD_REQUIRED', 'اختر طريقة رد المبلغ المتبقي للمشتري', 'Choose how the remaining balance is returned');
        method = input.refundMethod;
        if (method === 'CASH') {
          if (!input.branchId) throw Errors.badRequest('BRANCH_REQUIRED', 'اختر الفرع اللي بيرد المبلغ نقدًا', 'Choose the branch paying the cash');
          assertBranchAccess(ctx, input.branchId);
          const s = await maybe<{ id: string }>(db, `SELECT id FROM cashier_shifts WHERE tenant_id=$1 AND branch_id=$2 AND opened_by=$3 AND status='OPEN'`, [tenantId, input.branchId, userId]);
          if (!s) throw Errors.conflict('SHIFT_REQUIRED', 'الرد النقدي يحتاج وردية مفتوحة', 'Cash refunds need an open shift');
          shiftId = s.id;
        }
      }
      if (branchId) assertBranchAccess(ctx, branchId);
      await db.query(`UPDATE gift_cards SET status='CANCELLED', balance=0, cancelled_at=now(), cancelled_by=$3, cancel_reason=$4 WHERE tenant_id=$1 AND id=$2`, [tenantId, id, userId, input.reason]);
      const tx = await one<{ id: string }>(
        db,
        `INSERT INTO gift_card_transactions (tenant_id, gift_card_id, kind, amount, balance_after, branch_id, shift_id, payment_method, reference, note, idempotency_key, created_by)
         VALUES ($1,$2,'CANCEL',$3,0,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
        [tenantId, id, -amount, branchId, shiftId, method, input.reference?.trim() || null, input.reason, `cancel:${id}`, userId],
      );
      if (amount > 0) {
        await postJournal(db, {
          tenantId,
          branchId,
          entryDate: riyadhDate(),
          sourceType: 'GIFT_CARD',
          sourceId: tx.id,
          purpose: 'GIFT_CARD_CANCEL',
          memo: `إلغاء بطاقة هدية •••• ${c.code_last4}: ${input.reason}`,
          lines: giftCardCancelPosting({ amount, method }),
          userId,
        });
      }
      // رسالة مجدولة لم تُرسل بعد: تُلغى ويُمسح منها الرابط (فيه الرمز)
      await db.query(`UPDATE notification_outbox SET status='CANCELLED', payload = payload - 'link' WHERE dedupe_key=$1 AND status='SCHEDULED'`, [`giftcard-send:${id}`]);
      await audit(db, ctx, { tenantId, action: 'giftcard.cancelled', entityType: 'gift_card', entityId: id, before: { balance: amount }, after: { refundMethod: method, reason: input.reason, last4: c.code_last4 } });
      return { ...(await this.cardDetail(db, tenantId, id)), refunded: amount, refundMethod: amount > 0 ? method : null };
    });
  }

  /** رمز البطاقة ضاع أو انكشف: رمز جديد بنفس الرصيد، والقديم يتوقف فورًا. */
  async replaceCode(ctx: AuthContext, id: string) {
    const tenantId = tenantOf(ctx);
    if (!hasPerm(ctx, 'giftcards.manage')) throw Errors.forbidden('giftcards.manage');
    return this.db.tenant(tenantId, async (db) => {
      const c = await maybe<CardRow>(db, `SELECT id, code_last4, initial_amount, balance, status, source, design, issue_branch_id FROM gift_cards WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [tenantId, id]);
      if (!c) throw GiftErrors.notFound();
      this.assertCardScope(ctx, c);
      if (c.status !== 'ACTIVE') throw GiftErrors.inactive();
      let normalized = '';
      for (let attempt = 0; ; attempt++) {
        normalized = generateGiftCardCode((n) => randomInt(n));
        try {
          await db.query('SAVEPOINT gift_code');
          await db.query(`UPDATE gift_cards SET code_hash=$3, code_last4=$4, code_replaced_at=now() WHERE tenant_id=$1 AND id=$2`, [tenantId, id, giftCodeHash(normalized), giftCardLast4(normalized)]);
          await db.query('RELEASE SAVEPOINT gift_code');
          break;
        } catch (e) {
          if (!isUniqueViolation(e) || attempt >= 2) throw e;
          await db.query('ROLLBACK TO SAVEPOINT gift_code');
        }
      }
      const link = this.link(normalized);
      // رسالة مجدولة لم تُرسل: تحمل الرابط الجديد بدل القديم
      await db.query(`UPDATE notification_outbox SET payload = jsonb_set(payload, '{link}', to_jsonb($2::text)) WHERE dedupe_key=$1 AND status='SCHEDULED'`, [`giftcard-send:${id}`, link]);
      await audit(db, ctx, { tenantId, action: 'giftcard.code_replaced', entityType: 'gift_card', entityId: id, before: { last4: c.code_last4 }, after: { last4: giftCardLast4(normalized) } });
      return { ...(await this.cardDetail(db, tenantId, id)), code: formatGiftCardCode(normalized), link };
    });
  }

  private assertCardScope(ctx: AuthContext, c: Pick<CardRow, 'issue_branch_id'>) {
    const scope = ctx.membership?.branchIds;
    if (scope && (!c.issue_branch_id || !scope.includes(c.issue_branch_id))) throw GiftErrors.notFound();
  }

  // ─────────────── الصفحات العامة ───────────────

  /** صفحة البطاقة لمن معه الرمز (المستلم): التصميم والرسالة والرصيد. */
  async publicView(code: string) {
    const normalized = requireGiftCode(code);
    return this.db.platform(async (db) => {
      const c = await maybe<Record<string, unknown>>(
        db,
        `SELECT g.code_last4 AS "last4", g.initial_amount AS "initialAmount", g.balance, g.status, g.design,
                g.sender_name AS "senderName", g.recipient_name AS "recipientName", g.message, g.created_at AS "createdAt",
                t.name_ar AS "storeNameAr", t.name_en AS "storeNameEn", t.slug AS "storeSlug", t.brand, t.is_demo AS "demo",
                t.status IN ('ACTIVE','GRACE') AS "storeOpen"
         FROM gift_cards g JOIN tenants t ON t.id=g.tenant_id WHERE g.code_hash=$1`,
        [giftCodeHash(normalized)],
      );
      if (!c) throw GiftErrors.notFound();
      return { ...c, code: formatGiftCardCode(normalized) };
    });
  }

  /** فحص البطاقة في صفحة الدفع بالمتجر الإلكتروني. */
  async storeCheck(tenantId: string, code: string) {
    const normalized = requireGiftCode(code);
    return this.db.tenant(tenantId, async (db) => {
      const c = await maybe<{ id: string; last4: string; balance: number; status: string }>(
        db,
        `SELECT id, code_last4 AS "last4", balance, status FROM gift_cards WHERE tenant_id=$1 AND code_hash=$2`,
        [tenantId, giftCodeHash(normalized)],
      );
      if (!c) throw GiftErrors.notFound();
      if (c.status !== 'ACTIVE') throw GiftErrors.inactive();
      return { last4: c.last4, balance: c.balance };
    });
  }
}
