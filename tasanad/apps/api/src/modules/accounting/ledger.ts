import { compactLines, validateJournal, type JournalLineDraft } from '@tasanad/domain';
import { many, maybe, one, type Db } from '../../db/db.service.js';
import { Errors } from '../../common/errors.js';

export interface PostJournalInput {
  tenantId: string;
  branchId?: string | null;
  entryDate: string;
  sourceType: string;
  sourceId: string;
  purpose: string;
  memo?: string | null;
  lines: readonly JournalLineDraft[];
  userId?: string | null;
  reversalOf?: string | null;
}

async function accountIds(db: Db, tenantId: string): Promise<Map<string, string>> {
  const rows = await many<{ id: string; code: string }>(db, `SELECT id, code FROM accounts WHERE tenant_id=$1 AND active`, [tenantId]);
  return new Map(rows.map((r) => [r.code, r.id]));
}

/**
 * يسجل قيدًا محاسبيًا مزدوجًا. القيد فريد لكل (مصدر، غرض): تكرار الاستدعاء لا يكرر القيد.
 * القاعدة نفسها ترفض أي قيد غير متوازن عند نهاية المعاملة (قيد مؤجل).
 * يرجع معرف القيد أو null إذا كانت الأسطر صفرية.
 */
export async function postJournal(db: Db, input: PostJournalInput): Promise<{ id: string; created: boolean } | null> {
  const lines = compactLines(input.lines);
  if (lines.length === 0) return null;
  validateJournal(lines);
  const ids = await accountIds(db, input.tenantId);
  for (const l of lines) {
    if (!ids.has(l.accountCode)) {
      throw Errors.conflict('ACCOUNTS_NOT_PROVISIONED', 'دليل الحسابات غير مهيأ لهذي المنشأة', `Account ${l.accountCode} is missing`);
    }
  }
  const existing = await maybe<{ id: string }>(
    db,
    `SELECT id FROM journal_entries WHERE tenant_id=$1 AND source_type=$2 AND source_id=$3 AND purpose=$4`,
    [input.tenantId, input.sourceType, input.sourceId, input.purpose],
  );
  if (existing) return { id: existing.id, created: false };
  const entry = await one<{ id: string }>(
    db,
    `INSERT INTO journal_entries (tenant_id, entry_no, entry_date, branch_id, source_type, source_id, purpose, memo, reversal_of, created_by)
     VALUES ($1, next_tenant_counter($1,'journal'), $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
    [
      input.tenantId,
      input.entryDate,
      input.branchId ?? null,
      input.sourceType,
      input.sourceId,
      input.purpose,
      input.memo ?? null,
      input.reversalOf ?? null,
      input.userId ?? null,
    ],
  );
  for (const l of lines) {
    await db.query(
      `INSERT INTO journal_lines (tenant_id, entry_id, account_id, branch_id, debit, credit, memo) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [input.tenantId, entry.id, ids.get(l.accountCode), input.branchId ?? null, l.debit, l.credit, l.memo ?? null],
    );
  }
  return { id: entry.id, created: true };
}

/** تاريخ اليوم التشغيلي بتوقيت الرياض (YYYY-MM-DD). */
export function riyadhDate(d: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
