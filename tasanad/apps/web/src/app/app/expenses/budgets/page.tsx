'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useI18n, useLabel } from '@/i18n';
import { api } from '@/lib/api';
import { categoryLabel, currentMonth, EXPENSE_CATEGORY_KEYS, monthName, pctText, shiftMonth, useExpenseAccess, type BudgetLevel, type BudgetsResult, type ExpenseCategory } from '@/lib/expenses';
import { parseSar, sarInput } from '@/lib/purchasing';
import { Forbidden } from '@/components/shell';
import { useAllowedBranches } from '@/components/filters';
import { ExpensesTabs } from '@/components/expenses';
import { apiErrorText } from '@/components/purchasing';
import { Alert, Badge, Button, EndHead, Empty, ErrorState, Field, Input, Loading, Modal, Money, Num, PageHeader, Progress, Select, Table, Td } from '@/components/ui';

type BudgetItem = BudgetsResult['items'][number];
const LEVEL_TONE: Record<BudgetLevel, 'success' | 'warning' | 'danger'> = { OK: 'success', WARN: 'warning', OVER: 'danger' };
const BAR_TONE: Record<BudgetLevel, 'primary' | 'warning' | 'danger'> = { OK: 'primary', WARN: 'warning', OVER: 'danger' };

export default function BudgetsPage() {
  const { t, locale } = useI18n();
  const label = useLabel();
  const access = useExpenseAccess();
  const qc = useQueryClient();
  const thisMonth = currentMonth();
  const [month, setMonth] = useState(thisMonth);
  const q = useQuery<BudgetsResult>({ queryKey: ['expense-budgets', month], queryFn: () => api(`/expenses/budgets?month=${month}`), enabled: access.seeAll });
  const [editing, setEditing] = useState<BudgetItem | 'new' | null>(null);
  const [deleting, setDeleting] = useState<BudgetItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!access.seeAll) return <Forbidden />;

  async function remove(b: BudgetItem) {
    setBusy(true);
    setError(null);
    try {
      await api(`/expenses/budgets/${b.id}`, { method: 'DELETE' });
      setDeleting(null);
      await qc.invalidateQueries({ queryKey: ['expense-budgets'] });
    } catch (e) {
      setError(apiErrorText(e, locale, t));
    } finally {
      setBusy(false);
    }
  }

  const over = q.data?.items.filter((i) => i.level === 'OVER') ?? [];
  const warn = q.data?.items.filter((i) => i.level === 'WARN') ?? [];

  return (
    <>
      <PageHeader
        title={t('الميزانيات', 'Budgets')}
        subtitle={t(
          'ميزانية شهرية لكل فرع: إجمالية أو لفئة. يوصل تنبيه لصاحب المنشأة عند الاقتراب من الحد وعند تجاوزه.',
          'A monthly budget per branch, in total or per category. The owner is alerted when spending nears or passes it.',
        )}
        actions={
          access.manage && (
            <Button onClick={() => setEditing('new')} data-testid="budget-new">
              {t('ميزانية جديدة', 'New budget')}
            </Button>
          )
        }
      />
      <ExpensesTabs />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Button variant="secondary" size="sm" onClick={() => setMonth(shiftMonth(month, -1))} aria-label={t('الشهر السابق', 'Previous month')}>
          {locale === 'ar' ? '→' : '←'}
        </Button>
        <span className="min-w-36 text-center font-semibold" data-testid="budget-month">
          {monthName(month, locale)}
        </span>
        <Button variant="secondary" size="sm" disabled={month >= thisMonth} onClick={() => setMonth(shiftMonth(month, 1))} aria-label={t('الشهر التالي', 'Next month')}>
          {locale === 'ar' ? '←' : '→'}
        </Button>
        {q.data && <span className="text-sm text-muted">{t(`التنبيه عند ${pctText(q.data.warnBp)} من الميزانية`, `Alert at ${pctText(q.data.warnBp)} of the budget`)}</span>}
      </div>

      {error && (
        <div className="mb-4">
          <Alert tone="danger">{error}</Alert>
        </div>
      )}
      {(over.length > 0 || warn.length > 0) && (
        <div className="mb-4 space-y-2">
          {over.length > 0 && (
            <Alert tone="danger" title={t('تجاوز الميزانية', 'Over budget')}>
              {over.map((i) => `${i.branchName} · ${categoryLabel(i.category, t)}`).join('، ')}
            </Alert>
          )}
          {warn.length > 0 && (
            <Alert tone="warning" title={t('قرّب يتجاوز', 'Close to the limit')}>
              {warn.map((i) => `${i.branchName} · ${categoryLabel(i.category, t)}`).join('، ')}
            </Alert>
          )}
        </div>
      )}

      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : q.data.items.length === 0 ? (
        <Empty title={t('ما فيه ميزانيات', 'No budgets')}>
          {access.manage && t('حدد سقفًا شهريًا لمصروفات كل فرع أو لفئة مثل الصيانة.', 'Set a monthly cap for each branch’s spending or for a category such as maintenance.')}
        </Empty>
      ) : (
        <Table
          head={[
            t('الفرع', 'Branch'),
            t('الميزانية', 'Budget'),
            t('المستخدم', 'Used'),
            <EndHead key="b">{t('الشهرية', 'Monthly')}</EndHead>,
            <EndHead key="s">{t('المصروف', 'Spent')}</EndHead>,
            <EndHead key="r">{t('المتبقي', 'Left')}</EndHead>,
            ...(access.manage ? [<EndHead key="x">{t('إجراءات', 'Actions')}</EndHead>] : []),
          ]}
        >
          {q.data.items.map((i) => (
            <tr key={i.id} data-testid="budget-row">
              <Td>{i.branchName}</Td>
              <Td className={i.category ? undefined : 'font-semibold'}>{categoryLabel(i.category, t)}</Td>
              <Td className="w-48">
                <div className="flex items-center gap-2">
                  <div className="w-20">
                    <Progress value={i.usedBp / 100} tone={BAR_TONE[i.level]} label={t('نسبة المصروف من الميزانية', 'Share of budget spent')} />
                  </div>
                  <Num className="text-xs">{pctText(i.usedBp)}</Num>
                </div>
                <Badge tone={LEVEL_TONE[i.level]} className="mt-1">
                  {label('budgetLevel', i.level)}
                </Badge>
              </Td>
              <Td className="text-end">
                <Money value={i.monthlyAmount} />
              </Td>
              <Td className="text-end">
                <Money value={i.spent} className="font-semibold" />
              </Td>
              <Td className="text-end">
                <Money value={i.remaining} className={i.remaining < 0 ? 'font-semibold text-danger' : undefined} />
              </Td>
              {access.manage && (
                <Td className="text-end">
                  <div className="flex justify-end gap-2">
                    <Button size="sm" variant="secondary" onClick={() => setEditing(i)} data-testid="budget-edit">
                      {t('عدّل', 'Edit')}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setDeleting(i)}>
                      {t('احذف', 'Delete')}
                    </Button>
                  </div>
                </Td>
              )}
            </tr>
          ))}
        </Table>
      )}
      <p className="mt-3 text-xs text-muted">
        {t(
          'المصروف = المعتمد من المصروفات (بدون الضريبة المستردة) + مصروفات الصندوق المسجلة من نقطة البيع (تُحسب في «أخرى» والإجمالي).',
          'Spent = approved expenses (excluding recoverable VAT) + drawer expenses recorded at the POS (counted under “Other” and the total).',
        )}
      </p>

      {editing && (
        <BudgetModal
          initial={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            qc.invalidateQueries({ queryKey: ['expense-budgets'] });
          }}
        />
      )}
      <Modal open={!!deleting} onClose={busy ? () => undefined : () => setDeleting(null)} title={t('حذف الميزانية', 'Delete budget')}>
        {deleting && (
          <div className="space-y-4">
            <p>
              {t(
                `تحذف ميزانية «${categoryLabel(deleting.category, t)}» لفرع ${deleting.branchName}؟ المصروفات نفسها ما تتأثر.`,
                `Delete the “${categoryLabel(deleting.category, t)}” budget for ${deleting.branchName}? Expenses are not affected.`,
              )}
            </p>
            <div className="flex gap-2">
              <Button variant="danger" loading={busy} onClick={() => remove(deleting)} data-testid="budget-delete-confirm">
                {t('احذف', 'Delete')}
              </Button>
              <Button variant="ghost" onClick={() => setDeleting(null)} disabled={busy}>
                {t('تراجع', 'Back')}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}

function BudgetModal({ initial, onClose, onSaved }: { initial?: BudgetItem; onClose: () => void; onSaved: () => void }) {
  const { t, locale } = useI18n();
  const branches = useAllowedBranches();
  const [branchId, setBranchId] = useState(initial?.branchId ?? '');
  const [category, setCategory] = useState<'' | ExpenseCategory>(initial?.category ?? '');
  const [amount, setAmount] = useState(initial ? sarInput(initial.monthlyAmount) : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const effectiveBranch = branchId || branches[0]?.id || '';
  const value = parseSar(amount);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await api('/expenses/budgets', { method: 'PUT', body: { branchId: effectiveBranch, category: category || null, monthlyAmount: value } });
      onSaved();
    } catch (e) {
      setError(apiErrorText(e, locale, t));
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={busy ? () => undefined : onClose} title={initial ? t('تعديل الميزانية', 'Edit budget') : t('ميزانية جديدة', 'New budget')}>
      <div className="space-y-4">
        <Field label={t('الفرع', 'Branch')} htmlFor="budget-branch">
          <Select id="budget-branch" data-testid="budget-branch" value={effectiveBranch} disabled={!!initial} onChange={(e) => setBranchId(e.target.value)}>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.nameAr}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label={t('تشمل', 'Covers')}
          htmlFor="budget-cat"
          hint={t('ميزانية وحدة لكل فئة في الفرع؛ الحفظ على فئة موجودة يعدّل مبلغها.', 'One budget per category per branch; saving an existing one updates its amount.')}
        >
          <Select id="budget-cat" value={category} disabled={!!initial} onChange={(e) => setCategory(e.target.value as typeof category)} data-testid="budget-category">
            <option value="">{t('إجمالي مصروفات الفرع', 'All branch expenses')}</option>
            {EXPENSE_CATEGORY_KEYS.map((c) => (
              <option key={c} value={c}>
                {categoryLabel(c, t)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('المبلغ الشهري (ريال)', 'Monthly amount (SAR)')} htmlFor="budget-amount" error={amount && (value === null || value <= 0) ? t('مبلغ غير صحيح', 'Invalid amount') : undefined}>
          <Input id="budget-amount" dir="ltr" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="budget-amount" />
        </Field>
        {error && <Alert tone="danger">{error}</Alert>}
        <Button className="w-full" loading={busy} disabled={!effectiveBranch || value === null || value <= 0} onClick={save} data-testid="budget-save">
          {t('احفظ الميزانية', 'Save budget')}
        </Button>
      </div>
    </Modal>
  );
}
