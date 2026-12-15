/**
 * عمليات رصيد بطاقات الهدايا المشتركة بين الكاشير والمتجر والمرتجعات والعامل الخلفي.
 * كل الدوال تعمل داخل معاملة المنشأة (أو المنصة للعامل الخلفي) وتمرر tenant_id صراحة.
 *
 * - الخصم بتحديث مشروط واحد: لا يمر إلا إذا كانت البطاقة نشطة ورصيدها يكفي.
 *   طلبان متزامنان على آخر رصيد: الثاني ينتظر قفل الصف ثم يعيد تقييم الشرط فيُرفض.
 * - كل حركة لها سطر في السجل الإلحاقي بمفتاح فريد، فلا تتكرر حتى لو أعيد الطلب.
 * - الرمز نفسه لا يُحفظ ولا يُسجل في أي سجل؛ المطابقة ببصمته فقط.
 */
import { createHash } from 'node:crypto';
import { normalizeGiftCardCode } from '@tasanad/domain';
import { many, maybe, one, type Db } from '../../db/db.service.js';
import { AppError, Errors } from '../../common/errors.js';

export function giftCodeHash(normalized: string): Buffer {
  return createHash('sha256').update(`tasanad-gift:${normalized}`).digest();
}

export const GiftErrors = {
  invalidCode: () => Errors.badRequest('INVALID_GIFT_CODE', 'رمز البطاقة غير صحيح، تأكد منه', 'Invalid gift card code'),
  notFound: () => new AppError(404, 'GIFT_CARD_NOT_FOUND', 'ما لقينا بطاقة بهالرمز', 'Gift card not found'),
  inactive: () => Errors.conflict('GIFT_CARD_INACTIVE', 'البطاقة ملغية وما تنفع للاستخدام', 'This gift card is cancelled'),
  insufficient: (balance: number) =>
    Errors.conflict('GIFT_CARD_INSUFFICIENT', 'رصيد البطاقة ما يكفي لهالمبلغ', 'Insufficient gift card balance', { balance }),
};

/** يطبّع الرمز أو يرمي خطأ واضح. */
export function requireGiftCode(code: string | null | undefined): string {
  const n = normalizeGiftCardCode(code);
  if (!n) throw GiftErrors.invalidCode();
  return n;
}

export interface RedeemResult {
  giftCardId: string;
  last4: string;
  balanceAfter: number;
}

/**
 * يخصم مبلغًا من البطاقة لطلب. يُستدعى بعد إدراج الطلب وضمن نفس المعاملة:
 * أي فشل لاحق يلغي الخصم مع الطلب كله.
 */
export async function redeemGiftCard(
  db: Db,
  a: { tenantId: string; code: string; amount: number; orderId: string; branchId: string; userId: string | null },
): Promise<RedeemResult> {
  const normalized = requireGiftCode(a.code);
  const hash = giftCodeHash(normalized);
  if (!Number.isInteger(a.amount) || a.amount <= 0) throw Errors.badRequest('INVALID_AMOUNT', 'المبلغ غير صحيح', 'Invalid amount');
  const row = await maybe<{ id: string; balance: number; code_last4: string }>(
    db,
    `UPDATE gift_cards SET balance = balance - $3
     WHERE tenant_id=$1 AND code_hash=$2 AND status='ACTIVE' AND balance >= $3
     RETURNING id, balance, code_last4`,
    [a.tenantId, hash, a.amount],
  );
  if (!row) {
    const c = await maybe<{ status: string; balance: number }>(db, `SELECT status, balance FROM gift_cards WHERE tenant_id=$1 AND code_hash=$2`, [a.tenantId, hash]);
    if (!c) throw GiftErrors.notFound();
    if (c.status !== 'ACTIVE') throw GiftErrors.inactive();
    throw GiftErrors.insufficient(c.balance);
  }
  await db.query(
    `INSERT INTO gift_card_transactions (tenant_id, gift_card_id, kind, amount, balance_after, branch_id, order_id, idempotency_key, created_by)
     VALUES ($1,$2,'REDEEM',$3,$4,$5,$6,$7,$8)`,
    [a.tenantId, row.id, -a.amount, row.balance, a.branchId, a.orderId, `redeem:${a.orderId}`, a.userId],
  );
  return { giftCardId: row.id, last4: row.code_last4, balanceAfter: row.balance };
}

/**
 * يعيد مبلغًا للبطاقة: مرتجع طلب مدفوع بها (REFUND) أو فك حجز طلب إلكتروني ملغي قبل اكتمال دفعه (RELEASE).
 * البطاقة الملغية لا تستقبل رصيدًا.
 */
export async function creditGiftCard(
  db: Db,
  a: { tenantId: string; giftCardId: string; amount: number; kind: 'REFUND' | 'RELEASE'; orderId: string; refundId?: string | null; branchId: string | null; userId: string | null; key: string },
): Promise<{ balanceAfter: number; last4: string; applied: boolean }> {
  const done = await maybe<{ balance_after: number }>(db, `SELECT balance_after FROM gift_card_transactions WHERE tenant_id=$1 AND idempotency_key=$2`, [a.tenantId, a.key]);
  const card = await one<{ status: string; balance: number; code_last4: string }>(db, `SELECT status, balance, code_last4 FROM gift_cards WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [a.tenantId, a.giftCardId]);
  if (done) return { balanceAfter: card.balance, last4: card.code_last4, applied: false };
  if (card.status !== 'ACTIVE') {
    throw Errors.conflict('GIFT_CARD_INACTIVE', 'البطاقة ملغية وما يمكن إرجاع رصيد لها', 'The gift card is cancelled; the amount cannot be returned to it');
  }
  const r = await one<{ balance: number }>(db, `UPDATE gift_cards SET balance = balance + $3 WHERE tenant_id=$1 AND id=$2 RETURNING balance`, [a.tenantId, a.giftCardId, a.amount]);
  await db.query(
    `INSERT INTO gift_card_transactions (tenant_id, gift_card_id, kind, amount, balance_after, branch_id, order_id, refund_id, idempotency_key, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [a.tenantId, a.giftCardId, a.kind, a.amount, r.balance, a.branchId, a.orderId, a.refundId ?? null, a.key, a.userId],
  );
  return { balanceAfter: r.balance, last4: card.code_last4, applied: true };
}

/**
 * طلب إلكتروني ملغي قبل اكتمال دفعه: المبالغ المخصومة من بطاقات الهدايا (المحجوزة) ترجع لها.
 * لم يُسجل لها قيد بعد (القيد يُسجل عند اكتمال دفع الطلب)، فلا حاجة لقيد عكسي.
 */
export async function releaseGiftCardHolds(db: Db, tenantId: string, orderId: string, userId: string | null): Promise<number> {
  const holds = await many<{ id: string; gift_card_id: string; amount: number; branch_id: string }>(
    db,
    `SELECT p.id, p.gift_card_id, p.amount, o.branch_id FROM order_payments p JOIN orders o ON o.id=p.order_id
     WHERE p.tenant_id=$1 AND p.order_id=$2 AND p.method='GIFT_CARD' AND p.status='PAID' FOR UPDATE OF p`,
    [tenantId, orderId],
  );
  for (const h of holds) {
    await creditGiftCard(db, { tenantId, giftCardId: h.gift_card_id, amount: h.amount, kind: 'RELEASE', orderId, branchId: h.branch_id, userId, key: `release:${orderId}:${h.id}` });
    await db.query(`UPDATE order_payments SET status='REFUNDED' WHERE id=$1`, [h.id]);
  }
  if (holds.length) await db.query(`UPDATE orders SET payment_status='UNPAID' WHERE id=$1 AND payment_status='PARTIALLY_PAID'`, [orderId]);
  return holds.length;
}

/** هل على البطاقة مبالغ محجوزة لطلبات إلكترونية لم يكتمل دفعها؟ */
export async function giftCardHeldAmount(db: Db, tenantId: string, giftCardId: string): Promise<number> {
  const r = await one<{ v: number }>(
    db,
    `SELECT coalesce(sum(p.amount),0)::bigint AS v FROM order_payments p JOIN orders o ON o.id=p.order_id
     WHERE p.tenant_id=$1 AND p.gift_card_id=$2 AND p.status='PAID' AND o.payment_status IN ('UNPAID','PARTIALLY_PAID') AND o.status <> 'CANCELLED'`,
    [tenantId, giftCardId],
  );
  return Number(r.v);
}
