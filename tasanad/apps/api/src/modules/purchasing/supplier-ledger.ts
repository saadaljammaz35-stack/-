import { agingBuckets, allocateCredits, type AgingBuckets, type AllocatedDocument, type PayableDocument } from '@tasanad/domain';
import { many, type Db } from '../../db/db.service.js';

/**
 * دفتر المورد (الذمم الدائنة الفرعية):
 *   المستندات (تزيد المستحق): الاستلامات + المصروفات الآجلة المعتمدة
 *   الدائن (ينقصه): المرتجعات + الدفعات
 * الرصيد = المستندات − الدائن. الدائن يوزَّع على الأقدم استحقاقًا لحساب المتأخر والأعمار.
 * مجموع أرصدة الموردين يطابق حساب الذمم الدائنة (٢٠٠٠) في دفتر الأستاذ لما يدخلها من المشتريات والمصروفات الآجلة.
 */
export interface SupplierLedger {
  docs: (PayableDocument & { kind: 'RECEIPT' | 'EXPENSE' })[];
  received: number;
  payableExpenses: number;
  returned: number;
  paid: number;
  balance: number;
}

export interface SupplierPosition {
  balance: number;
  allocated: AllocatedDocument[];
  aging: AgingBuckets;
}

export async function supplierLedgers(db: Db, tenantId: string, supplierIds: string[] | null): Promise<Map<string, SupplierLedger>> {
  const docs = await many<{ supplier_id: string; kind: 'RECEIPT' | 'EXPENSE'; id: string; amount: number; date: string; due_date: string }>(
    db,
    `SELECT supplier_id, 'RECEIPT' AS kind, id, total AS amount, received_on AS date, due_date FROM purchase_receipts
      WHERE tenant_id=$1 AND total > 0 AND ($2::uuid[] IS NULL OR supplier_id = ANY($2::uuid[]))
     UNION ALL
     SELECT supplier_id, 'EXPENSE' AS kind, id, amount, expense_date AS date, due_date FROM expenses
      WHERE tenant_id=$1 AND payment_method='PAYABLE' AND status='APPROVED' AND ($2::uuid[] IS NULL OR supplier_id = ANY($2::uuid[]))`,
    [tenantId, supplierIds],
  );
  const credits = await many<{ supplier_id: string; returned: number; paid: number }>(
    db,
    `SELECT supplier_id, sum(returned)::bigint AS returned, sum(paid)::bigint AS paid FROM (
       SELECT supplier_id, total AS returned, 0 AS paid FROM supplier_returns WHERE tenant_id=$1 AND ($2::uuid[] IS NULL OR supplier_id = ANY($2::uuid[]))
       UNION ALL
       SELECT supplier_id, 0, amount FROM supplier_payments WHERE tenant_id=$1 AND ($2::uuid[] IS NULL OR supplier_id = ANY($2::uuid[]))
     ) c GROUP BY supplier_id`,
    [tenantId, supplierIds],
  );
  const out = new Map<string, SupplierLedger>();
  const get = (id: string) => {
    let l = out.get(id);
    if (!l) {
      l = { docs: [], received: 0, payableExpenses: 0, returned: 0, paid: 0, balance: 0 };
      out.set(id, l);
    }
    return l;
  };
  for (const d of docs) {
    const l = get(d.supplier_id);
    l.docs.push({ kind: d.kind, id: d.id, amount: d.amount, date: d.date, dueDate: d.due_date });
    if (d.kind === 'RECEIPT') l.received += d.amount;
    else l.payableExpenses += d.amount;
  }
  for (const c of credits) {
    const l = get(c.supplier_id);
    l.returned = c.returned;
    l.paid = c.paid;
  }
  for (const l of out.values()) l.balance = l.received + l.payableExpenses - l.returned - l.paid;
  return out;
}

/** الرصيد والمتبقي على كل مستند وأعمار المستحقات (الرصيد السالب = للمنشأة عند المورد). */
export function supplierPosition(l: SupplierLedger | undefined, today: string): SupplierPosition {
  if (!l) return { balance: 0, allocated: [], aging: agingBuckets([], today) };
  const credits = Math.max(0, l.returned + l.paid);
  const allocated = allocateCredits(l.docs, credits);
  return { balance: l.balance, allocated, aging: agingBuckets(allocated, today) };
}
