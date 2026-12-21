/**
 * أنواع واجهة الموردين والمشتريات والمستحقات (القسم ٤١) كما يرجعها الخادم.
 * المبالغ بالهللات، والكميات بوحدة الشراء (العبوة) إلا إذا ذُكر غير ذلك.
 */

'use client';

import { normalizeDigits, parseSarToHalalas, type PurchaseOrderStatus } from '@tasanad/domain';
import { useMe } from './session';

export type { PurchaseOrderStatus };

export type InventoryUnit = 'g' | 'ml' | 'pcs';

export interface Aging {
  current: number;
  d1_30: number;
  d31_60: number;
  d61_90: number;
  d90plus: number;
  overdue: number;
  total: number;
}

export interface SupplierScore {
  receipts: number;
  onTimeBp: number | null;
  onTimeSample: number;
  qualityAvg: number | null;
  qualitySample: number;
  acceptanceBp: number | null;
}

export interface SupplierBase {
  id: string;
  nameAr: string;
  nameEn: string | null;
  contactName: string | null;
  phone: string | null;
  email: string | null;
  vatNumber: string | null;
  vatRegistered: boolean;
  crNumber: string | null;
  city: string | null;
  address: string | null;
  paymentTermsDays: number;
  status: 'ACTIVE' | 'INACTIVE';
  notes: string | null;
  createdAt: string;
}

export interface SupplierRow extends SupplierBase {
  itemCount: number;
  lastReceiptOn: string | null;
  balance: number;
  overdue: number;
}

export interface SupplierItem {
  id: string;
  itemId: string;
  itemNameAr: string;
  itemNameEn: string | null;
  unit: InventoryUnit;
  supplierSku: string | null;
  packLabel: string;
  packSize: number;
  unitPrice: number;
  leadTimeDays: number | null;
  preferred: boolean;
  active: boolean;
  priceUpdatedAt: string;
  priceChanges: number;
  /** هللات لكل وحدة مخزون (جرام/مل/حبة) */
  pricePerUnit: number;
}

export interface SupplierDetail extends SupplierBase {
  items: SupplierItem[];
  score: SupplierScore;
  balance: number;
  aging: Aging;
  totals: { received: number; payableExpenses: number; returned: number; paid: number };
  recentOrders: { id: string; poNo: number; status: PurchaseOrderStatus; total: number; expectedDate: string | null; createdAt: string; branchName: string }[];
}

export interface PriceHistory {
  id: string;
  supplierId: string;
  supplierName: string;
  itemNameAr: string;
  unit: InventoryUnit;
  packLabel: string;
  history: { unitPrice: number; packSize: number; source: 'MANUAL' | 'RECEIPT'; recordedAt: string; recordedBy: string | null; pricePerUnit: number }[];
}

export interface CompareResult {
  item: { id: string; nameAr: string; nameEn: string | null; unit: InventoryUnit; costPerUnit: number | null };
  offers: {
    supplierItemId: string;
    supplierId: string;
    supplierName: string;
    supplierStatus: 'ACTIVE' | 'INACTIVE';
    packLabel: string;
    packSize: number;
    unitPrice: number;
    leadTimeDays: number | null;
    preferred: boolean;
    priceUpdatedAt: string;
    lastPurchase: { unitPrice: number; packSize: number; receivedOn: string } | null;
    pricePerUnit: number;
    rank: number;
    aboveBestBp: number;
    score: SupplierScore;
  }[];
}

export type StatementKind = 'RECEIPT' | 'EXPENSE' | 'RETURN' | 'PAYMENT';

export interface Statement {
  supplier: { id: string; nameAr: string };
  entries: { kind: StatementKind; id: string; no: number; date: string; debit: number; credit: number; ref: string | null; dueDate: string | null; balance: number; outstanding?: number }[];
  balance: number;
  aging: Aging;
}

export interface PoRow {
  id: string;
  poNo: number;
  status: PurchaseOrderStatus;
  subtotal: number;
  vat: number;
  total: number;
  expectedDate: string | null;
  createdAt: string;
  supplierId: string;
  supplierName: string;
  branchId: string;
  branchName: string;
  createdByName: string | null;
  /** نسبة المستلم من قيمة الأمر بنقاط الأساس */
  receivedBp: number;
}

export interface PoLine {
  id: string;
  itemId: string;
  itemNameAr: string;
  itemNameEn: string | null;
  unit: InventoryUnit;
  packLabel: string;
  packSize: number;
  quantity: number;
  unitPrice: number;
  lineSubtotal: number;
  lineVat: number;
  receivedQuantity: number;
  remainingQuantity: number;
}

export type RejectReason = 'DAMAGED' | 'WRONG_ITEM' | 'EXPIRED' | 'OTHER';

export interface ReceiptLine {
  id: string;
  poLineId: string;
  itemId: string;
  itemNameAr: string;
  unit: InventoryUnit;
  packSize: number;
  quantity: number;
  rejectedQuantity: number;
  rejectReason: RejectReason | null;
  baseQuantity: number;
  unitPrice: number;
  orderedUnitPrice: number;
  lineSubtotal: number;
  lineVat: number;
  inventoryValue: number;
  unitCost: number | null;
  note: string | null;
  returnedQuantity: number;
}

export interface SupplierReturnDoc {
  id: string;
  returnNo: number;
  receiptId: string;
  returnedOn: string;
  reason: string;
  subtotal: number;
  vat: number;
  total: number;
  createdByName: string | null;
  createdAt: string;
  lines: { receiptLineId: string; itemId: string; itemNameAr: string; unit: InventoryUnit; quantity: number; baseQuantity: number; unitPrice: number; lineSubtotal: number; lineVat: number }[];
}

export interface Receipt {
  id: string;
  receiptNo: number;
  poId: string;
  receivedOn: string;
  deliveryRef: string | null;
  qualityRating: number | null;
  onTime: boolean | null;
  subtotal: number;
  vat: number;
  total: number;
  inventoryValue: number;
  recoverableVat: number;
  dueDate: string | null;
  invoiceId: string | null;
  invoiceNo: string | null;
  note: string | null;
  receivedByName: string | null;
  createdAt: string;
  lines: ReceiptLine[];
  returns: SupplierReturnDoc[];
}

export type SendVia = 'PRINT' | 'WHATSAPP' | 'EMAIL' | 'PHONE' | 'OTHER';
export type ApprovalMode = 'APPROVER' | 'OWNER_SELF' | 'AUTO_LIMIT';

export interface PoDetail {
  id: string;
  poNo: number;
  status: PurchaseOrderStatus;
  expectedDate: string | null;
  vatRateBp: number;
  subtotal: number;
  vat: number;
  total: number;
  notes: string | null;
  branchId: string;
  branchName: string;
  supplierId: string;
  supplier: Pick<SupplierBase, 'id' | 'nameAr' | 'nameEn' | 'phone' | 'email' | 'contactName' | 'vatNumber' | 'crNumber' | 'address' | 'city' | 'paymentTermsDays'>;
  createdBy: string;
  createdByName: string | null;
  createdAt: string;
  submittedAt: string | null;
  approvedBy: string | null;
  approvedByName: string | null;
  approvedAt: string | null;
  approvalMode: ApprovalMode | null;
  rejectionNote: string | null;
  sentAt: string | null;
  sentVia: SendVia | null;
  closedAt: string | null;
  closeReason: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  tenantNameAr: string;
  tenantNameEn: string | null;
  tenantVatNumber: string | null;
  isDemo: boolean;
  lines: PoLine[];
  receipts: Receipt[];
  timeline: { action: string; after: Record<string, unknown> | null; at: string; actorName: string | null }[];
}

export interface InvoiceRow {
  id: string;
  invoiceNo: string;
  invoiceDate: string;
  dueDate: string;
  receiptsTotal: number;
  supplierTotal: number;
  variance: number;
  hasFile: boolean;
  note: string | null;
  supplierId: string;
  supplierName: string;
  createdAt: string;
  receipts: number;
  outstanding: number;
  status: 'OPEN' | 'OVERDUE' | 'PAID';
}

export interface InvoiceDetail extends Omit<InvoiceRow, 'receipts' | 'hasFile'> {
  fileId: string | null;
  createdByName: string | null;
  receipts: { id: string; receiptNo: number; receivedOn: string; total: number; poId: string; poNo: number; branchName: string; returned: number; outstanding: number }[];
}

export interface PaymentRow {
  id: string;
  paymentNo: number;
  amount: number;
  method: 'CASH' | 'BANK_TRANSFER';
  paidOn: string;
  reference: string | null;
  note: string | null;
  supplierId: string;
  supplierName: string;
  branchId: string;
  branchName: string;
  shiftNo: number | null;
  createdByName: string | null;
  createdAt: string;
}

export interface PayablesSummary {
  today: string;
  totals: { balance: number; overdue: number; dueThisWeek: number; supplierCredit: number; suppliersWithBalance: number };
  aging: Aging;
  suppliers: { supplierId: string; nameAr: string; status: 'ACTIVE' | 'INACTIVE'; balance: number; overdue: number; oldestDueDate: string | null; openDocuments: number }[];
  uninvoiced: { count: number; total: number };
  reconciliation: { ledgerBalance: number; suppliersBalance: number; manualStockPurchases: number; difference: number };
}

export interface ReceiptListRow {
  id: string;
  receiptNo: number;
  receivedOn: string;
  subtotal: number;
  vat: number;
  total: number;
  dueDate: string | null;
  deliveryRef: string | null;
  invoiceId: string | null;
  invoiceNo: string | null;
  poId: string;
  poNo: number;
  branchName: string;
  returned: number;
}

export interface OpenShift {
  id: string;
  shiftNo: number;
  branchId: string;
  branchName: string;
  openedBy: string;
  openedAt: string;
  expectedCash: number;
}

export interface InventoryOption {
  id: string;
  nameAr: string;
  nameEn: string | null;
  unit: InventoryUnit;
  costPerUnit: number | null;
  active: boolean;
  onHand: number;
}

export const PURCHASING_PERMS = ['purchasing.view', 'purchasing.manage', 'purchasing.approve', 'purchasing.receive', 'purchasing.pay'] as const;

/** صلاحيات المستخدم في المشتريات (للإظهار والإخفاء فقط؛ الخادم يتحقق من كل طلب). */
export function usePurchasingAccess() {
  const me = useMe();
  const perms = new Set(me.data?.active?.permissions ?? []);
  return {
    userId: me.data?.user.id ?? null,
    role: me.data?.active?.role ?? null,
    view: PURCHASING_PERMS.some((p) => perms.has(p)),
    manage: perms.has('purchasing.manage'),
    approve: perms.has('purchasing.approve'),
    receive: perms.has('purchasing.receive'),
    pay: perms.has('purchasing.pay'),
  };
}

/** مبلغ بالريال من حقل نصي (يقبل الأرقام العربية) ← هللات، أو null إذا غير صحيح. */
export function parseSar(v: string): number | null {
  if (!v.trim()) return null;
  try {
    const h = parseSarToHalalas(v);
    return h >= 0 ? h : null;
  } catch {
    return null;
  }
}

/** كمية موجبة بثلاث خانات عشرية بحد أقصى. */
export function parseQty(v: string, allowZero = false): number | null {
  const s = normalizeDigits(v);
  if (!/^\d{1,7}(\.\d{1,3})?$/.test(s)) return null;
  const n = Number(s);
  if (!Number.isFinite(n) || n > 1_000_000 || (!allowZero && n <= 0)) return null;
  return n;
}

/** هللات ← نص ريال للحقول («90» أو «90.5»). */
export function sarInput(h: number | null | undefined): string {
  if (h == null) return '';
  const whole = Math.floor(h / 100);
  const frac = h % 100;
  return frac ? `${whole}.${String(frac).padStart(2, '0').replace(/0$/, '')}` : String(whole);
}

export function unitLabel(u: string, t: (ar: string, en: string) => string): string {
  return u === 'g' ? t('غ', 'g') : u === 'ml' ? t('مل', 'ml') : t('حبة', 'pcs');
}

/** سعر وحدة المخزون مقروءًا: الجرام والمل يُعرضان لكل كيلو/لتر لأن الهللة لكل جرام رقم صغير. */
export function perUnitText(pricePerUnit: number, unit: InventoryUnit, sar: (h: number) => string, t: (ar: string, en: string) => string): string {
  if (unit === 'pcs') return `${sar(Math.round(pricePerUnit))} / ${t('حبة', 'pc')}`;
  return `${sar(Math.round(pricePerUnit * 1000))} / ${unit === 'g' ? t('كجم', 'kg') : t('لتر', 'L')}`;
}

/** كمية بدون أصفار زائدة (١٫٢٥٠ ← ١٫٢٥). */
export function qtyText(n: number, number: (n: number) => string): string {
  return number(Math.round(n * 1000) / 1000);
}
