import { assertNonNegativeHalalas, type Halalas } from './money.js';
import { ACCOUNTS, validateJournal, type JournalLineDraft } from './accounting.js';
import { addDaysToDate } from './bookings.js';

/**
 * المشتريات والموردون والذمم الدائنة (القسم ٤١).
 *
 * - الكميات بوحدة الشراء (عبوة) بثلاث خانات عشرية، وكل عبوة تساوي عددًا من وحدة المخزون (جرام/مل/حبة).
 * - المبالغ بالهللات. ضريبة السطر تُحسب لكل سطر وتُقرّب نصف للأعلى، ومجموع المستند = مجموع السطور.
 * - إذا المنشأة غير مسجلة في الضريبة، الضريبة جزء من تكلفة المخزون (ما تُسترد).
 * - كل الحسابات بالأعداد الصحيحة الكبيرة (BigInt) عشان ما يدخلها خطأ الكسور العشرية.
 */

export class PurchasingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PurchasingError';
  }
}

const MILLI = 1000n;

/** يحوّل كمية (حتى ٣ خانات عشرية) إلى أجزاء من الألف كعدد صحيح كبير. */
export function toMilli(quantity: number, label = 'quantity'): bigint {
  if (!Number.isFinite(quantity) || quantity < 0) throw new PurchasingError(`${label} must be a non-negative number`);
  const scaled = Math.round(quantity * 1000);
  if (Math.abs(quantity * 1000 - scaled) > 1e-6) throw new PurchasingError(`${label} has more than 3 decimals`);
  if (!Number.isSafeInteger(scaled)) throw new PurchasingError(`${label} is too large`);
  return BigInt(scaled);
}

function fromMilli(v: bigint): number {
  return Number(v) / 1000;
}

/** قسمة أعداد صحيحة موجبة مع تقريب نصف للأعلى. */
function divRound(a: bigint, b: bigint): bigint {
  if (b <= 0n) throw new PurchasingError('division by non-positive');
  return (a * 2n + b) / (2n * b);
}

function safeNumber(v: bigint, label: string): number {
  const n = Number(v);
  if (!Number.isSafeInteger(n)) throw new PurchasingError(`${label} is out of the safe range`);
  return n;
}

export interface LineAmountsInput {
  /** الكمية بوحدة الشراء */
  quantity: number;
  /** كم وحدة مخزون في العبوة الواحدة */
  packSize: number;
  /** سعر العبوة قبل الضريبة بالهللات */
  unitPrice: Halalas;
  vatRateBp: number;
  /** هل المنشأة تسترد ضريبة المدخلات (مسجلة في الضريبة)؟ */
  vatRecoverable: boolean;
}

export interface LineAmounts {
  subtotal: Halalas;
  vat: Halalas;
  /** ما يدخل حساب المخزون */
  inventoryValue: Halalas;
  recoverableVat: Halalas;
  /** الكمية بوحدة المخزون */
  baseQuantity: number;
  /** تكلفة وحدة المخزون بالهللات (٦ خانات) — فارغة إذا الكمية صفر */
  unitCost: number | null;
}

export function lineAmounts(input: LineAmountsInput): LineAmounts {
  assertNonNegativeHalalas(input.unitPrice, 'unitPrice');
  if (!Number.isInteger(input.vatRateBp) || input.vatRateBp < 0 || input.vatRateBp > 10_000) throw new PurchasingError('invalid VAT rate');
  const q = toMilli(input.quantity);
  const pack = toMilli(input.packSize, 'packSize');
  if (pack === 0n) throw new PurchasingError('packSize must be positive');
  const subtotal = divRound(q * BigInt(input.unitPrice), MILLI);
  const vat = divRound(subtotal * BigInt(input.vatRateBp), 10_000n);
  const baseMilli = divRound(q * pack, MILLI);
  const inventoryValue = input.vatRecoverable ? subtotal : subtotal + vat;
  const recoverableVat = input.vatRecoverable ? vat : 0n;
  const baseQuantity = fromMilli(baseMilli);
  const inv = safeNumber(inventoryValue, 'inventoryValue');
  return {
    subtotal: safeNumber(subtotal, 'subtotal'),
    vat: safeNumber(vat, 'vat'),
    inventoryValue: inv,
    recoverableVat: safeNumber(recoverableVat, 'recoverableVat'),
    baseQuantity,
    unitCost: baseMilli > 0n ? Math.round((inv / baseQuantity) * 1e6) / 1e6 : null,
  };
}

export interface DocumentTotals {
  subtotal: Halalas;
  vat: Halalas;
  total: Halalas;
  inventoryValue: Halalas;
  recoverableVat: Halalas;
}

/** مجموع مستند (أمر شراء، استلام، مرتجع) من سطوره. */
export function documentTotals(lines: readonly Pick<LineAmounts, 'subtotal' | 'vat' | 'inventoryValue' | 'recoverableVat'>[]): DocumentTotals {
  const t = { subtotal: 0, vat: 0, inventoryValue: 0, recoverableVat: 0 };
  for (const l of lines) {
    t.subtotal += l.subtotal;
    t.vat += l.vat;
    t.inventoryValue += l.inventoryValue;
    t.recoverableVat += l.recoverableVat;
  }
  return { ...t, total: t.subtotal + t.vat };
}

/** سعر وحدة المخزون (هللة لكل جرام/مل/حبة) من سعر العبوة. */
export function pricePerBaseUnit(unitPrice: Halalas, packSize: number): number {
  if (!(packSize > 0)) throw new PurchasingError('packSize must be positive');
  return Math.round((unitPrice / packSize) * 1e6) / 1e6;
}

// ─────────────── أوامر الشراء ───────────────

export type PurchaseOrderStatus = 'DRAFT' | 'PENDING_APPROVAL' | 'APPROVED' | 'SENT' | 'PARTIALLY_RECEIVED' | 'RECEIVED' | 'CLOSED' | 'CANCELLED';

const PO_TRANSITIONS: Record<PurchaseOrderStatus, readonly PurchaseOrderStatus[]> = {
  // الاعتماد التلقائي عند الإرسال للاعتماد ينقل المسودة مباشرة إلى «معتمد»
  DRAFT: ['PENDING_APPROVAL', 'APPROVED', 'CANCELLED'],
  // الرفض يرجعه مسودة بملاحظة المعتمد
  PENDING_APPROVAL: ['APPROVED', 'DRAFT', 'CANCELLED'],
  APPROVED: ['SENT', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED'],
  SENT: ['PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED'],
  PARTIALLY_RECEIVED: ['PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED'],
  RECEIVED: [],
  CLOSED: [],
  CANCELLED: [],
};

export function canTransitionPurchaseOrder(from: PurchaseOrderStatus, to: PurchaseOrderStatus): boolean {
  return PO_TRANSITIONS[from].includes(to);
}

/** الحالات التي يُقبل فيها الاستلام (الإرسال للمورد ليس شرطًا: قد يُطلب بالهاتف). */
export const PO_RECEIVABLE_STATUSES: readonly PurchaseOrderStatus[] = ['APPROVED', 'SENT', 'PARTIALLY_RECEIVED'];

/** حالة الأمر بعد استلام: مكتمل إذا كل سطر استُلم كاملًا. */
export function statusAfterReceipt(lines: readonly { quantity: number; receivedQuantity: number }[]): 'RECEIVED' | 'PARTIALLY_RECEIVED' {
  if (lines.length === 0) throw new PurchasingError('purchase order has no lines');
  return lines.every((l) => toMilli(l.receivedQuantity) >= toMilli(l.quantity)) ? 'RECEIVED' : 'PARTIALLY_RECEIVED';
}

/** المتبقي للاستلام في سطر. */
export function remainingQuantity(quantity: number, receivedQuantity: number): number {
  const r = toMilli(quantity) - toMilli(receivedQuantity);
  return r > 0n ? fromMilli(r) : 0;
}

// ─────────────── تكلفة المخزون (متوسط مرجّح) ───────────────

/** متوسط التكلفة المرجح بعد إضافة كمية بتكلفة معينة. الرصيد السالب يُعامل صفرًا. */
export function weightedAverageCost(input: { onHand: number; currentCost: number | null; quantity: number; unitCost: number }): number {
  if (!(input.quantity > 0)) throw new PurchasingError('quantity must be positive');
  const onHand = Math.max(0, input.onHand);
  const current = input.currentCost ?? input.unitCost;
  const cost = (onHand * current + input.quantity * input.unitCost) / (onHand + input.quantity);
  return Math.round(cost * 1e6) / 1e6;
}

/**
 * متوسط التكلفة بعد إرجاع كمية للمورد بتكلفة شرائها (عكس الشراء).
 * إذا ما بقى رصيد بعد الإرجاع تبقى التكلفة كما هي.
 */
export function costAfterReturn(input: { onHand: number; currentCost: number | null; quantity: number; unitCost: number }): number {
  const current = input.currentCost ?? input.unitCost;
  const remaining = input.onHand - input.quantity;
  if (remaining <= 0) return current;
  const value = Math.max(0, input.onHand * current - input.quantity * input.unitCost);
  return Math.round((value / remaining) * 1e6) / 1e6;
}

// ─────────────── القيود المحاسبية ───────────────

/** قيد الاستلام: مدين المخزون (+ ضريبة المدخلات) — دائن الذمم الدائنة. */
export function receiptPosting(t: Pick<DocumentTotals, 'inventoryValue' | 'recoverableVat' | 'total'>): JournalLineDraft[] {
  if (t.inventoryValue + t.recoverableVat !== t.total) throw new PurchasingError('receipt totals do not add up');
  if (t.total === 0) return [];
  const lines: JournalLineDraft[] = [{ accountCode: ACCOUNTS.INVENTORY, debit: t.inventoryValue, credit: 0 }];
  if (t.recoverableVat > 0) lines.push({ accountCode: ACCOUNTS.VAT_INPUT, debit: t.recoverableVat, credit: 0 });
  lines.push({ accountCode: ACCOUNTS.PAYABLE, debit: 0, credit: t.total });
  validateJournal(lines);
  return lines;
}

/** قيد المرتجع للمورد: عكس الاستلام بنفس تكلفة الشراء. */
export function supplierReturnPosting(t: Pick<DocumentTotals, 'inventoryValue' | 'recoverableVat' | 'total'>): JournalLineDraft[] {
  if (t.inventoryValue + t.recoverableVat !== t.total) throw new PurchasingError('return totals do not add up');
  if (t.total === 0) return [];
  const lines: JournalLineDraft[] = [{ accountCode: ACCOUNTS.PAYABLE, debit: t.total, credit: 0 }];
  if (t.inventoryValue > 0) lines.push({ accountCode: ACCOUNTS.INVENTORY, debit: 0, credit: t.inventoryValue });
  if (t.recoverableVat > 0) lines.push({ accountCode: ACCOUNTS.VAT_INPUT, debit: 0, credit: t.recoverableVat });
  validateJournal(lines);
  return lines;
}

export type SupplierPaymentMethod = 'CASH' | 'BANK_TRANSFER';

/** قيد دفعة المورد: مدين الذمم الدائنة — دائن الصندوق أو البنك. */
export function supplierPaymentPosting(input: { amount: Halalas; method: SupplierPaymentMethod }): JournalLineDraft[] {
  assertNonNegativeHalalas(input.amount, 'amount');
  const lines = [
    { accountCode: ACCOUNTS.PAYABLE, debit: input.amount, credit: 0 },
    { accountCode: input.method === 'CASH' ? ACCOUNTS.CASH : ACCOUNTS.BANK, debit: 0, credit: input.amount },
  ];
  validateJournal(lines);
  return lines;
}

// ─────────────── الذمم: الاستحقاق والأعمار ───────────────

export interface PayableDocument {
  id: string;
  amount: Halalas;
  /** YYYY-MM-DD */
  date: string;
  dueDate: string;
}

export interface AllocatedDocument extends PayableDocument {
  settled: Halalas;
  outstanding: Halalas;
}

/**
 * يوزّع الدفعات والمرتجعات (مجموع الدائن) على مستندات المورد من الأقدم استحقاقًا للأحدث.
 * النتيجة: المتبقي على كل مستند، ومنه تُحسب المستحقات المتأخرة.
 */
export function allocateCredits(docs: readonly PayableDocument[], credits: Halalas): AllocatedDocument[] {
  assertNonNegativeHalalas(credits, 'credits');
  const sorted = [...docs].sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  let left = credits;
  return sorted.map((d) => {
    const settled = Math.min(d.amount, left);
    left -= settled;
    return { ...d, settled, outstanding: d.amount - settled };
  });
}

/** عدد الأيام بين تاريخين بصيغة YYYY-MM-DD (b − a). */
export function dateDiffDays(a: string, b: string): number {
  const pa = Date.parse(`${a}T00:00:00Z`);
  const pb = Date.parse(`${b}T00:00:00Z`);
  if (Number.isNaN(pa) || Number.isNaN(pb)) throw new PurchasingError('invalid date');
  return Math.round((pb - pa) / 86_400_000);
}

/** تاريخ الاستحقاق: التاريخ + مدة السداد بالأيام. */
export function dueDateFrom(date: string, termsDays: number): string {
  return addDaysToDate(date, termsDays);
}

export interface AgingBuckets {
  /** لم يحن موعده */
  current: Halalas;
  d1_30: Halalas;
  d31_60: Halalas;
  d61_90: Halalas;
  d90plus: Halalas;
  overdue: Halalas;
  total: Halalas;
}

/** أعمار المستحقات حسب أيام التأخير عن تاريخ الاستحقاق. */
export function agingBuckets(docs: readonly Pick<AllocatedDocument, 'outstanding' | 'dueDate'>[], today: string): AgingBuckets {
  const b: AgingBuckets = { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90plus: 0, overdue: 0, total: 0 };
  for (const d of docs) {
    if (d.outstanding <= 0) continue;
    const late = dateDiffDays(d.dueDate, today);
    if (late <= 0) b.current += d.outstanding;
    else if (late <= 30) b.d1_30 += d.outstanding;
    else if (late <= 60) b.d31_60 += d.outstanding;
    else if (late <= 90) b.d61_90 += d.outstanding;
    else b.d90plus += d.outstanding;
    if (late > 0) b.overdue += d.outstanding;
    b.total += d.outstanding;
  }
  return b;
}

// ─────────────── تقييم المورد ومقارنة الموردين ───────────────

export interface ReceiptQuality {
  /** فارغ إذا الأمر بدون موعد متوقع */
  onTime: boolean | null;
  /** ١–٥ أو فارغ إذا ما قُيّمت الشحنة */
  qualityRating: number | null;
  /** قيمة المقبول والمرفوض (قبل الضريبة) */
  acceptedValue: Halalas;
  rejectedValue: Halalas;
}

export interface SupplierScore {
  receipts: number;
  /** نسبة الوصول في الموعد بنقاط الأساس، فارغة بدون بيانات */
  onTimeBp: number | null;
  onTimeSample: number;
  /** متوسط تقييم الجودة (خانة عشرية واحدة) */
  qualityAvg: number | null;
  qualitySample: number;
  /** نسبة المقبول من قيمة المورَّد */
  acceptanceBp: number | null;
}

/** تقييم المورد من الاستلامات الفعلية فقط: بدون بيانات = فارغ، لا رقم مفترض. */
export function supplierScore(receipts: readonly ReceiptQuality[]): SupplierScore {
  const timed = receipts.filter((r) => r.onTime !== null);
  const rated = receipts.filter((r) => r.qualityRating !== null);
  const accepted = receipts.reduce((s, r) => s + r.acceptedValue, 0);
  const rejected = receipts.reduce((s, r) => s + r.rejectedValue, 0);
  return {
    receipts: receipts.length,
    onTimeBp: timed.length ? Math.round((timed.filter((r) => r.onTime).length * 10_000) / timed.length) : null,
    onTimeSample: timed.length,
    qualityAvg: rated.length ? Math.round((rated.reduce((s, r) => s + (r.qualityRating ?? 0), 0) / rated.length) * 10) / 10 : null,
    qualitySample: rated.length,
    acceptanceBp: accepted + rejected > 0 ? Math.round((accepted * 10_000) / (accepted + rejected)) : null,
  };
}

export interface SupplierOffer {
  supplierItemId: string;
  unitPrice: Halalas;
  packSize: number;
}

/** يرتب عروض الموردين لصنف حسب سعر وحدة المخزون، مع فرق كل عرض عن الأرخص. */
export function compareOffers<T extends SupplierOffer>(offers: readonly T[]): (T & { pricePerUnit: number; rank: number; aboveBestBp: number })[] {
  const priced = offers.map((o) => ({ ...o, pricePerUnit: pricePerBaseUnit(o.unitPrice, o.packSize) }));
  priced.sort((a, b) => a.pricePerUnit - b.pricePerUnit || a.supplierItemId.localeCompare(b.supplierItemId));
  const best = priced[0]?.pricePerUnit ?? 0;
  return priced.map((o, i) => ({ ...o, rank: i + 1, aboveBestBp: best > 0 ? Math.round(((o.pricePerUnit - best) / best) * 10_000) : 0 }));
}

/** يوحّد رقم فاتورة المورد للمقارنة (مسافات وحروف لاتينية كبيرة وأرقام لاتينية). */
export function normalizeInvoiceNo(input: string): string {
  const arabic = '٠١٢٣٤٥٦٧٨٩';
  let out = '';
  for (const ch of input.trim()) {
    const i = arabic.indexOf(ch);
    out += i >= 0 ? String(i) : ch;
  }
  return out.replace(/\s+/g, ' ').toUpperCase();
}
