'use client';

import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useI18n, useLabel } from '@/i18n';
import { api } from '@/lib/api';
import { categoryLabel, EXPENSE_CATEGORY_KEYS, useExpenseAccess, type AdvanceRow, type ExpenseCategory, type ExpenseDetail, type ExpenseRow, type ExpenseStatus } from '@/lib/expenses';
import { Forbidden } from '@/components/shell';
import { BranchFilter, DateRange, Pager } from '@/components/filters';
import { ExpenseModal, ExpensesTabs, ExpenseStatusBadge, NewExpenseModal } from '@/components/expenses';
import { Alert, Badge, Button, EndHead, Empty, ErrorState, Input, Loading, Money, Num, PageHeader, Select, Table, Td } from '@/components/ui';

const PAGE_SIZE = 50;
const STATUSES: ExpenseStatus[] = ['PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'CANCELLED'];

export default function ExpensesPage() {
  const { t, date, number } = useI18n();
  const label = useLabel();
  const access = useExpenseAccess();
  const qc = useQueryClient();
  const advances = useQuery<AdvanceRow[]>({ queryKey: ['advances'], queryFn: () => api('/expenses/advances') });
  const [status, setStatus] = useState<'' | ExpenseStatus>('');
  const [branchId, setBranchId] = useState('');
  const [category, setCategory] = useState<'' | ExpenseCategory>('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [saved, setSaved] = useState<ExpenseDetail | null>(null);

  // صاحب العهدة يدخل الصفحة ويسجل مصروفات عهدته حتى لو ما عنده صلاحيات المصروفات
  const holder = (advances.data ?? []).some((a) => a.holderId === access.userId);
  const myOpenAdvances = (advances.data ?? []).filter((a) => a.status === 'OPEN' && a.holderId === access.userId);
  const allowed = access.any || holder;
  const canRecord = access.create || myOpenAdvances.length > 0;

  const qs = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
  if (status) qs.set('status', status);
  if (branchId) qs.set('branchId', branchId);
  if (category) qs.set('category', category);
  if (from) qs.set('from', from);
  if (to) qs.set('to', to);
  if (search.trim()) qs.set('search', search.trim());
  const q = useQuery<{ total: number; items: ExpenseRow[] }>({
    queryKey: ['expenses', qs.toString()],
    queryFn: () => api(`/expenses?${qs.toString()}`),
    placeholderData: keepPreviousData,
    enabled: allowed,
  });
  const pending = useQuery<{ total: number; items: ExpenseRow[] }>({
    queryKey: ['expenses', 'pending'],
    queryFn: () => api('/expenses?status=PENDING_APPROVAL&pageSize=200'),
    enabled: access.approve,
  });
  // ما يعتمد المعتمد مصروفًا سجله بنفسه، فالتنبيه يعد مصروفات غيره فقط
  const awaitingMe = (pending.data?.items ?? []).filter((e) => e.createdBy !== access.userId);

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['expenses'] });
    qc.invalidateQueries({ queryKey: ['advances'] });
    qc.invalidateQueries({ queryKey: ['expense-budgets'] });
  };
  const reset = (fn: () => void) => {
    fn();
    setPage(1);
  };

  if (!access.any && advances.isPending) return <Loading />;
  if (!allowed) return <Forbidden />;
  const filtered = !!(status || branchId || category || from || to || search.trim());

  return (
    <>
      <PageHeader
        title={t('المصروفات', 'Expenses')}
        subtitle={t(
          'كل مصروف بفاتورته وطريقة دفعه، يعتمده شخص ثاني حسب حدود الاعتماد، ويدخل القيود والميزانية تلقائيًا.',
          'Every expense with its receipt and payment method, approved by someone else within approval limits, posted to the books and budgets automatically.',
        )}
        actions={
          canRecord && (
            <Button onClick={() => setCreating(true)} data-testid="ex-new">
              {t('مصروف جديد', 'New expense')}
            </Button>
          )
        }
      />
      <ExpensesTabs />

      {saved && (
        <div className="mb-4" data-testid="ex-saved">
          {saved.status === 'APPROVED' ? (
            <Alert tone="success" title={t(`سُجل المصروف #${saved.expenseNo} واعتُمد`, `Expense #${saved.expenseNo} recorded and approved`)}>
              {saved.approvalMode && label('approvalMode', saved.approvalMode)}
            </Alert>
          ) : (
            <Alert tone="info" title={t(`سُجل المصروف #${saved.expenseNo} وينتظر الاعتماد`, `Expense #${saved.expenseNo} recorded, awaiting approval`)}>
              {t('ما يدخل القيود والميزانية إلا بعد اعتماده من شخص ثاني عنده الصلاحية.', 'It is posted to the books and budgets only after someone with approval rights approves it.')}
            </Alert>
          )}
        </div>
      )}

      {access.approve && awaitingMe.length > 0 && status !== 'PENDING_APPROVAL' && (
        <div className="mb-4">
          <Alert tone="warning" title={t(`${number(awaitingMe.length)} مصروف بانتظار اعتمادك`, `${number(awaitingMe.length)} expense(s) awaiting your approval`)}>
            {awaitingMe.some((e) => e.emergency) && <span className="me-2 font-semibold">{t('منها طارئ.', 'Some are urgent.')}</span>}
            <button type="button" className="font-bold underline" onClick={() => reset(() => setStatus('PENDING_APPROVAL'))} data-testid="ex-show-pending">
              {t('اعرضها', 'Show them')}
            </button>
          </Alert>
        </div>
      )}

      {myOpenAdvances.length > 0 && (
        <div className="mb-4">
          <Alert tone="info" title={t('عندك عهدة مفتوحة', 'You hold an open cash advance')}>
            {myOpenAdvances.map((a) => (
              <span key={a.id} className="me-3 inline-block">
                #{a.advanceNo} · {a.purpose}: {t('المتبقي', 'left')} <Money value={a.amount - a.approved - a.pending} className="font-semibold" />
              </span>
            ))}
            <span className="block text-xs">{t('سجّل كل صرفة من العهدة بفاتورتها من زر «مصروف جديد».', 'Record each spend from the advance with its receipt using “New expense”.')}</span>
          </Alert>
        </div>
      )}

      {!access.seeAll && <p className="mb-3 text-sm text-muted">{t('تشوف هنا المصروفات اللي سجلتها أنت فقط.', 'You see only the expenses you recorded.')}</p>}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Select aria-label={t('الحالة', 'Status')} className="h-10 w-44" value={status} onChange={(e) => reset(() => setStatus(e.target.value as typeof status))} data-testid="ex-status-filter">
          <option value="">{t('كل الحالات', 'All statuses')}</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {label('expenseStatus', s)}
            </option>
          ))}
        </Select>
        <Select aria-label={t('الفئة', 'Category')} className="h-10 w-44" value={category} onChange={(e) => reset(() => setCategory(e.target.value as typeof category))}>
          <option value="">{t('كل الفئات', 'All categories')}</option>
          {EXPENSE_CATEGORY_KEYS.map((c) => (
            <option key={c} value={c}>
              {categoryLabel(c, t)}
            </option>
          ))}
        </Select>
        {access.seeAll && <BranchFilter value={branchId} onChange={(v) => reset(() => setBranchId(v))} />}
        <DateRange
          from={from}
          to={to}
          onChange={(f, tt) =>
            reset(() => {
              setFrom(f);
              setTo(tt);
            })
          }
        />
        <Input
          className="h-10 w-56"
          placeholder={t('الوصف أو الجهة أو الرقم', 'Description, payee or number')}
          aria-label={t('بحث', 'Search')}
          value={search}
          onChange={(e) => reset(() => setSearch(e.target.value))}
        />
      </div>

      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : q.data.items.length === 0 ? (
        <Empty title={filtered ? t('ما فيه مصروفات بهذي الفلاتر', 'No expenses match these filters') : t('ما فيه مصروفات للحين', 'No expenses yet')}>
          {canRecord && !filtered && t('سجّل أول مصروف مع صورة فاتورته.', 'Record the first expense with a photo of its receipt.')}
        </Empty>
      ) : (
        <>
          <Table
            head={[
              t('الرقم', 'No.'),
              t('المصروف', 'Expense'),
              ...(access.seeAll ? [t('الفرع', 'Branch')] : []),
              t('الدفع', 'Paid by'),
              t('الحالة', 'Status'),
              <EndHead key="a">{t('المبلغ', 'Amount')}</EndHead>,
            ]}
          >
            {q.data.items.map((e) => (
              <tr key={e.id} className="cursor-pointer hover:bg-surface-2/60" onClick={() => setOpenId(e.id)} data-testid="ex-row">
                <Td>
                  <button type="button" className="font-semibold underline-offset-4 hover:underline" onClick={() => setOpenId(e.id)}>
                    <Num>#{e.expenseNo}</Num>
                  </button>
                  <span className="block text-xs text-muted">{date(e.expenseDate)}</span>
                </Td>
                <Td>
                  <span className="font-semibold">{categoryLabel(e.category, t)}</span>
                  <span className="block max-w-xs truncate text-sm text-muted">{e.description}</span>
                  <span className="mt-1 flex flex-wrap gap-1">
                    {e.emergency && <Badge tone="warning">{t('طارئ', 'Urgent')}</Badge>}
                    {e.recurring && <Badge tone="info">{t('متكرر', 'Recurring')}</Badge>}
                    {e.flaggedDuplicate && <Badge tone="warning">{t('أُكد إنه مو مكرر', 'Confirmed not duplicate')}</Badge>}
                    {e.hasFile && (
                      <span className="text-xs text-muted" title={t('فيه صورة فاتورة', 'Has a receipt')}>
                        📎
                      </span>
                    )}
                  </span>
                </Td>
                {access.seeAll && (
                  <Td>
                    {e.branchName}
                    <span className="block text-xs text-muted">{e.createdByName}</span>
                  </Td>
                )}
                <Td className="text-sm">
                  {label('expenseMethod', e.paymentMethod)}
                  {(e.supplierName || e.payee) && <span className="block text-xs text-muted">{e.supplierName ?? e.payee}</span>}
                </Td>
                <Td>
                  <ExpenseStatusBadge status={e.status} />
                </Td>
                <Td className="text-end">
                  <Money value={e.amount} className="font-semibold" />
                  {e.vat > 0 && (
                    <span className="block text-xs text-muted">
                      {t('ضريبة', 'VAT')} <Money value={e.vat} />
                    </span>
                  )}
                </Td>
              </tr>
            ))}
          </Table>
          <Pager page={page} pageSize={PAGE_SIZE} total={q.data.total} onPage={setPage} />
        </>
      )}

      {creating && (
        <NewExpenseModal
          onClose={() => setCreating(false)}
          onSaved={(e) => {
            setCreating(false);
            setSaved(e);
            refresh();
          }}
        />
      )}
      {openId && <ExpenseModal expenseId={openId} onClose={() => setOpenId(null)} onChanged={refresh} />}
    </>
  );
}
