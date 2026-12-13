import { allocateProportionally, assertHalalas, assertNonNegativeHalalas, type Halalas, percentOf, roundDiv } from './money.js';

/**
 * حساب إجماليات الطلب بأعداد صحيحة فقط.
 * الإعداد الضريبي للمنشأة لا يُفترض: يحدده التاجر (مسجل في ضريبة القيمة المضافة أم لا، والأسعار شاملة أم لا).
 */
export interface MerchantTaxProfile {
  vatRegistered: boolean;
  pricesIncludeVat: boolean;
  /** 1500 = 15% */
  rateBp: number;
}

export const NO_VAT: MerchantTaxProfile = { vatRegistered: false, pricesIncludeVat: true, rateBp: 0 };

export interface LineModifierInput {
  optionId: string;
  nameAr: string;
  nameEn?: string;
  priceDelta: Halalas;
}

export interface OrderLineInput {
  lineId: string;
  productId: string;
  variantId?: string | null;
  nameAr: string;
  nameEn?: string;
  unitPrice: Halalas;
  /** الكمية: عدد صحيح للقطع، أو كسر بثلاث خانات للبيع بالوزن (كجم). */
  quantity: number;
  modifiers?: LineModifierInput[];
  /** خصم على مستوى السطر (مبلغ ثابت) */
  lineDiscount?: Halalas;
}

export interface OrderDiscountInput {
  kind: 'PERCENT' | 'AMOUNT';
  /** للنسبة: نقاط أساس (1000 = 10%). للمبلغ: هللات. */
  value: number;
  reason?: string;
}

export interface ComputedLine {
  lineId: string;
  unitPrice: Halalas;
  modifiersTotal: Halalas;
  quantity: number;
  /** (السعر + الإضافات) × الكمية قبل الخصم */
  gross: Halalas;
  discount: Halalas;
  /** المبلغ بعد الخصم (يشمل الضريبة إن كانت الأسعار شاملة) */
  net: Halalas;
  vat: Halalas;
  /** المبلغ الذي يدفعه العميل لهذا السطر */
  total: Halalas;
  /** الإيراد بدون الضريبة */
  revenue: Halalas;
}

export interface ComputedTotals {
  lines: ComputedLine[];
  gross: Halalas;
  discount: Halalas;
  vat: Halalas;
  total: Halalas;
  revenue: Halalas;
}

export class OrderTotalsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OrderTotalsError';
  }
}

function validateQuantity(q: number): void {
  if (!(q > 0) || !Number.isFinite(q)) throw new OrderTotalsError('quantity must be positive');
  if (Math.round(q * 1000) !== q * 1000 && Math.abs(Math.round(q * 1000) - q * 1000) > 1e-6) {
    throw new OrderTotalsError('quantity supports up to 3 decimals');
  }
}

/** سعر × كمية مع دعم كسور الوزن (تقريب نصف للأعلى إلى أقرب هللة). */
export function lineGross(unitPrice: Halalas, quantity: number): Halalas {
  const milli = Math.round(quantity * 1000);
  return roundDiv(unitPrice * milli, 1000);
}

export function vatOf(amount: Halalas, tax: MerchantTaxProfile): { vat: Halalas; total: Halalas; revenue: Halalas } {
  if (!tax.vatRegistered || tax.rateBp === 0) return { vat: 0, total: amount, revenue: amount };
  if (tax.pricesIncludeVat) {
    const revenue = roundDiv(amount * 10000, 10000 + tax.rateBp);
    return { vat: amount - revenue, total: amount, revenue };
  }
  const vat = percentOf(amount, tax.rateBp);
  return { vat, total: amount + vat, revenue: amount };
}

export function computeOrderTotals(
  inputLines: readonly OrderLineInput[],
  tax: MerchantTaxProfile,
  orderDiscount?: OrderDiscountInput | null,
): ComputedTotals {
  const prelim = inputLines.map((l) => {
    assertNonNegativeHalalas(l.unitPrice, 'unitPrice');
    validateQuantity(l.quantity);
    const modifiersTotal = (l.modifiers ?? []).reduce((s, m) => s + assertHalalas(m.priceDelta, 'modifier'), 0);
    const gross = lineGross(l.unitPrice + modifiersTotal, l.quantity);
    if (gross < 0) throw new OrderTotalsError('line gross cannot be negative');
    const lineDiscount = Math.min(assertNonNegativeHalalas(l.lineDiscount ?? 0, 'lineDiscount'), gross);
    return { l, modifiersTotal, gross, lineDiscount };
  });

  const afterLineDiscounts = prelim.map((p) => p.gross - p.lineDiscount);
  const base = afterLineDiscounts.reduce((a, b) => a + b, 0);
  let orderLevel = 0;
  if (orderDiscount) {
    if (orderDiscount.kind === 'PERCENT') {
      if (!Number.isInteger(orderDiscount.value) || orderDiscount.value < 0 || orderDiscount.value > 10000) {
        throw new OrderTotalsError('percent discount must be 0..10000 basis points');
      }
      orderLevel = percentOf(base, orderDiscount.value);
    } else {
      orderLevel = Math.min(assertNonNegativeHalalas(orderDiscount.value, 'discount'), base);
    }
  }
  const allocated = allocateProportionally(orderLevel, afterLineDiscounts);
  const nets = prelim.map((p, i) => p.gross - p.lineDiscount - (allocated[i] ?? 0));
  // الضريبة تُحسب على مستوى المستند ثم توزع على الأسطر (يمنع فروقات التقريب بين الأسطر والإجمالي)
  const docTax = vatOf(nets.reduce((a, b) => a + b, 0), tax);
  const lineVat = allocateProportionally(docTax.vat, nets);

  const lines: ComputedLine[] = prelim.map((p, i) => {
    const discount = p.lineDiscount + (allocated[i] ?? 0);
    const net = nets[i]!;
    const vat = lineVat[i] ?? 0;
    const inclusive = !tax.vatRegistered || tax.rateBp === 0 || tax.pricesIncludeVat;
    const total = inclusive ? net : net + vat;
    return {
      lineId: p.l.lineId,
      unitPrice: p.l.unitPrice,
      modifiersTotal: p.modifiersTotal,
      quantity: p.l.quantity,
      gross: p.gross,
      discount,
      net,
      vat,
      total,
      revenue: total - vat,
    };
  });
  const s = (k: keyof ComputedLine) => lines.reduce((a, l) => a + (l[k] as number), 0);
  return { lines, gross: s('gross'), discount: s('discount'), vat: s('vat'), total: s('total'), revenue: s('revenue') };
}

/** يحسب نسبة الخصم الفعلية بنقاط الأساس (للتحقق من حد الخصم المسموح للموظف). */
export function effectiveDiscountBp(totals: Pick<ComputedTotals, 'gross' | 'discount'>): number {
  if (totals.gross === 0) return 0;
  return Math.ceil((totals.discount * 10000) / totals.gross);
}
