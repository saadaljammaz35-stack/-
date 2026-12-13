import type { Halalas } from './money.js';

/**
 * عمولة تسنّد على الطلبات: ريال واحد لكل طلب إلكتروني مؤهل ومدفوع إلكترونيًا.
 * التاجر يتحمل العمولة. رسوم بوابة الدفع مستقلة.
 *
 * - طلب الكاشير: صفر دائمًا.
 * - طلب إلكتروني مدفوع إلكترونيًا: ١ ريال.
 * - طلب إلكتروني والدفع عند الاستلام: صفر.
 * - الكشك والطاولة والدفع المختلط والنقاط: سياسة قابلة للتحكم من لوحة المؤسس (لم تُحسم تجاريًا بعد).
 */
export type OrderChannel = 'POS' | 'ONLINE_STORE' | 'APP' | 'KIOSK' | 'TABLE_QR';

export type PaymentMethod =
  | 'CASH'
  | 'CARD_TERMINAL'
  | 'ONLINE_GATEWAY'
  | 'PAY_AT_PICKUP'
  | 'GIFT_CARD'
  | 'WALLET'
  | 'LOYALTY_POINTS'
  | 'BANK_TRANSFER';

export interface CommissionPolicy {
  feePerOrder: Halalas;
  /** هل تُحتسب العمولة على طلبات الكشك المدفوعة إلكترونيًا عبر بوابة الدفع؟ */
  kioskElectronic: boolean;
  /** هل تُحتسب العمولة على طلبات الطاولة (QR) المدفوعة إلكترونيًا؟ */
  tableQrElectronic: boolean;
  /** الطلب الإلكتروني المدفوع جزئيًا إلكترونيًا وجزئيًا بطريقة أخرى. */
  mixedPayment: 'NONE' | 'IF_ANY_ONLINE';
}

export const DEFAULT_COMMISSION_POLICY: CommissionPolicy = {
  feePerOrder: 100,
  kioskElectronic: false,
  tableQrElectronic: false,
  mixedPayment: 'NONE',
};

export interface CommissionInputPayment {
  method: PaymentMethod;
  amount: Halalas;
  /** فقط الدفعات المؤكدة من مزود الدفع تُحتسب. */
  captured: boolean;
}

export interface CommissionDecision {
  amount: Halalas;
  reason:
    | 'POS_ORDER'
    | 'NOT_ELECTRONIC'
    | 'ONLINE_PAID_ELECTRONICALLY'
    | 'KIOSK_POLICY'
    | 'TABLE_POLICY'
    | 'MIXED_POLICY'
    | 'NO_CAPTURED_PAYMENT';
}

export function commissionForOrder(
  channel: OrderChannel,
  payments: readonly CommissionInputPayment[],
  policy: CommissionPolicy = DEFAULT_COMMISSION_POLICY,
): CommissionDecision {
  if (channel === 'POS') return { amount: 0, reason: 'POS_ORDER' };
  const captured = payments.filter((p) => p.captured && p.amount > 0);
  if (captured.length === 0) return { amount: 0, reason: 'NO_CAPTURED_PAYMENT' };
  const online = captured.filter((p) => p.method === 'ONLINE_GATEWAY');
  const onlineAmount = online.reduce((s, p) => s + p.amount, 0);
  if (online.length === 0) return { amount: 0, reason: 'NOT_ELECTRONIC' };
  const mixed = online.length !== captured.length;
  // لا تتجاوز العمولة المبلغ المدفوع إلكترونيًا
  const fee = Math.min(policy.feePerOrder, onlineAmount);

  if (channel === 'KIOSK') {
    return policy.kioskElectronic && !mixed ? { amount: fee, reason: 'KIOSK_POLICY' } : { amount: 0, reason: 'KIOSK_POLICY' };
  }
  if (channel === 'TABLE_QR') {
    return policy.tableQrElectronic && !mixed ? { amount: fee, reason: 'TABLE_POLICY' } : { amount: 0, reason: 'TABLE_POLICY' };
  }
  if (mixed) {
    return policy.mixedPayment === 'IF_ANY_ONLINE'
      ? { amount: fee, reason: 'MIXED_POLICY' }
      : { amount: 0, reason: 'MIXED_POLICY' };
  }
  return { amount: fee, reason: 'ONLINE_PAID_ELECTRONICALLY' };
}

/** مفتاح العمولة الفريد — طلب واحد = عمولة واحدة كحد أقصى مهما تكررت الأحداث. */
export function commissionKey(tenantId: string, orderId: string): string {
  return `commission:${tenantId}:${orderId}`;
}
