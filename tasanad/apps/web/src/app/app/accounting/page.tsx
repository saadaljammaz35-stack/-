'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useI18n } from '@/i18n';
import { api } from '@/lib/api';
import { addDays, riyadhDate } from '@/lib/merchant';
import { DateRange, Pager } from '@/components/filters';
import { Alert, Badge, cx, Empty, ErrorState, Loading, Money, PageHeader, EndHead, Table, Td } from '@/components/ui';

interface TrialBalance {
  accounts: { code: string; nameAr: string; nameEn: string | null; type: string; debit: number; credit: number }[];
  totalDebit: number;
  totalCredit: number;
  balanced: boolean;
}
interface IncomeStatement {
  lines: { code: string; nameAr: string; type: string; net: number }[];
  revenue: number;
  returns: number;
  netRevenue: number;
  cogs: number;
  grossProfit: number;
  operatingExpenses: number;
  netProfit: number;
}
interface Journal {
  items: {
    id: string;
    entryNo: number;
    entryDate: string;
    sourceType: string;
    purpose: string;
    memo: string | null;
    lines: { code: string; nameAr: string; debit: number; credit: number }[];
  }[];
  page: number;
  pageSize: number;
  total?: number;
}

type Tab = 'income' | 'trial' | 'journal';

export default function AccountingPage() {
  const { t } = useI18n();
  const today = riyadhDate();
  const [from, setFrom] = useState(`${today.slice(0, 8)}01`);
  const [to, setTo] = useState(today);
  const [tab, setTab] = useState<Tab>('income');
  const range = `from=${from}&to=${to}`;
  const ok = !!from && !!to && from <= to;

  const tabs: [Tab, string][] = [
    ['income', t('قائمة الدخل', 'Income statement')],
    ['trial', t('ميزان المراجعة', 'Trial balance')],
    ['journal', t('دفتر القيود', 'Journal')],
  ];

  return (
    <>
      <PageHeader
        title={t('المحاسبة', 'Accounting')}
        subtitle={t('قيود مزدوجة تُنشأ تلقائيًا من البيع والمرتجعات والمخزون والمصاريف. القيود لا تُعدّل؛ التصحيح بقيد عكسي.', 'Double-entry postings created automatically from sales, refunds, stock and expenses. Entries are never edited; corrections are reversing entries.')}
      />
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <div className="flex rounded-xl border border-border bg-surface p-0.5" role="tablist">
          {tabs.map(([k, l]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={cx('h-9 rounded-lg px-3 text-sm font-semibold', tab === k ? 'bg-primary text-on-primary' : 'hover:bg-surface-2')}>
              {l}
            </button>
          ))}
        </div>
        <DateRange
          from={from}
          to={to}
          onChange={(f, tt) => {
            setFrom(f);
            setTo(tt);
          }}
        />
        <button type="button" className="text-sm font-semibold underline" onClick={() => { setFrom(addDays(today, -29)); setTo(today); }}>
          {t('آخر ٣٠ يوم', 'Last 30 days')}
        </button>
      </div>
      {!ok ? <Alert tone="warning">{t('تاريخ البداية لازم يكون قبل النهاية', 'Start date must be before end date')}</Alert> : tab === 'income' ? <Income range={range} /> : tab === 'trial' ? <Trial range={range} /> : <JournalView range={range} />}
    </>
  );
}

function Row({ label, value, strong, negative }: { label: string; value: number; strong?: boolean; negative?: boolean }) {
  return (
    <div className={cx('flex items-center justify-between gap-3 py-2', strong && 'border-t border-border pt-3 text-base font-bold')}>
      <span>{label}</span>
      <span className={cx(value < 0 && 'text-danger')}>
        {negative && value > 0 ? '− ' : ''}
        <Money value={Math.abs(value)} />
      </span>
    </div>
  );
}

function Income({ range }: { range: string }) {
  const { t } = useI18n();
  const q = useQuery<IncomeStatement>({ queryKey: ['income', range], queryFn: () => api(`/accounting/income-statement?${range}`), placeholderData: keepPreviousData });
  if (q.isPending) return <Loading />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const s = q.data;
  return (
    <section className={cx('max-w-2xl rounded-2xl border border-border bg-surface p-5 text-sm transition-opacity', q.isFetching && 'opacity-60')} data-testid="income-statement">
      <Row label={t('إيرادات المبيعات (بدون الضريبة)', 'Sales revenue (excl. VAT)')} value={s.revenue} />
      <Row label={t('مردودات المبيعات', 'Sales returns')} value={s.returns} negative />
      <Row label={t('صافي الإيرادات', 'Net revenue')} value={s.netRevenue} strong />
      <Row label={t('تكلفة البضاعة المباعة', 'Cost of goods sold')} value={s.cogs} negative />
      <Row label={t('مجمل الربح', 'Gross profit')} value={s.grossProfit} strong />
      <Row label={t('المصاريف التشغيلية', 'Operating expenses')} value={s.operatingExpenses} negative />
      <div className={cx('mt-2 flex items-center justify-between rounded-xl px-3 py-3 text-lg font-bold', s.netProfit >= 0 ? 'bg-success-bg text-success' : 'bg-danger-bg text-danger')}>
        <span>{s.netProfit >= 0 ? t('صافي الربح', 'Net profit') : t('صافي الخسارة', 'Net loss')}</span>
        <Money value={Math.abs(s.netProfit)} />
      </div>
      <p className="mt-4 text-xs text-muted">{t('تكلفة البضاعة تُحسب من الوصفات وتكلفة المواد؛ المنتجات بدون تكلفة لا تدخل فيها.', 'COGS comes from recipes and item costs; products without a cost are not included.')}</p>
    </section>
  );
}

function Trial({ range }: { range: string }) {
  const { t, locale } = useI18n();
  const q = useQuery<TrialBalance>({ queryKey: ['trial', range], queryFn: () => api(`/accounting/trial-balance?${range}`), placeholderData: keepPreviousData });
  if (q.isPending) return <Loading />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const b = q.data;
  if (b.accounts.length === 0) return <Empty title={t('ما فيه قيود في هذي الفترة', 'No entries in this period')} />;
  return (
    <div className={cx('transition-opacity', q.isFetching && 'opacity-60')} data-testid="trial-balance">
      <div className="mb-3">
        {b.balanced ? <Badge tone="success">{t('متوازن: المدين = الدائن', 'Balanced: debit = credit')}</Badge> : <Badge tone="danger">{t('غير متوازن — راجع الدعم', 'Not balanced — contact support')}</Badge>}
      </div>
      <Table head={[t('الرمز', 'Code'), t('الحساب', 'Account'), <EndHead key="d">{t('مدين', 'Debit')}</EndHead>, <EndHead key="c">{t('دائن', 'Credit')}</EndHead>]}>
        {b.accounts.map((a) => (
          <tr key={a.code} className="border-t border-border">
            <Td className="num text-muted">{a.code}</Td>
            <Td>{locale === 'ar' ? a.nameAr : a.nameEn ?? a.nameAr}</Td>
            <Td className="text-end">{a.debit ? <Money value={a.debit} /> : '—'}</Td>
            <Td className="text-end">{a.credit ? <Money value={a.credit} /> : '—'}</Td>
          </tr>
        ))}
        <tr className="border-t-2 border-border font-bold">
          <Td />
          <Td>{t('المجموع', 'Total')}</Td>
          <Td className="text-end">
            <Money value={b.totalDebit} />
          </Td>
          <Td className="text-end">
            <Money value={b.totalCredit} />
          </Td>
        </tr>
      </Table>
    </div>
  );
}

function JournalView({ range }: { range: string }) {
  const { t, date, number } = useI18n();
  const [page, setPage] = useState(1);
  const q = useQuery<Journal>({ queryKey: ['journal', range, page], queryFn: () => api(`/accounting/journal?${range}&page=${page}&pageSize=50`), placeholderData: keepPreviousData });
  if (q.isPending) return <Loading />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (q.data.items.length === 0) return <Empty title={t('ما فيه قيود في هذي الفترة', 'No entries in this period')} />;
  const purpose: Record<string, [string, string]> = {
    SALE: ['بيع', 'Sale'],
    COGS: ['تكلفة مبيعات', 'Cost of sales'],
    REFUND: ['مرتجع', 'Refund'],
    RESTOCK: ['إرجاع للمخزون', 'Restock'],
    OVER_SHORT: ['فرق صندوق', 'Cash over/short'],
    PLATFORM_COMMISSION: ['عمولة المنصة', 'Platform commission'],
    OPENING: ['رصيد افتتاحي', 'Opening balance'],
    PURCHASE: ['شراء مخزون', 'Stock purchase'],
    ADJUSTMENT: ['تعديل مخزون', 'Stock adjustment'],
    COUNT: ['جرد', 'Stock count'],
    WASTE: ['هدر', 'Waste'],
    PAY_IN: ['إيداع نقدي', 'Cash in'],
    PAY_OUT: ['سحب نقدي', 'Cash out'],
    EXPENSE: ['مصروف', 'Expense'],
  };
  return (
    <div className={cx('space-y-3 transition-opacity', q.isFetching && 'opacity-60')} data-testid="journal">
      {q.data.items.map((e) => {
        const p = purpose[e.purpose];
        return (
          <article key={e.id} className="rounded-2xl border border-border bg-surface p-4 text-sm">
            <header className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold">
                {t('قيد', 'Entry')} <bdi className="num">#{number(e.entryNo)}</bdi> · {p ? t(p[0], p[1]) : e.purpose}
              </span>
              <span className="text-xs text-muted">{date(e.entryDate)}</span>
            </header>
            {e.memo && <p className="mb-2 text-xs text-muted">{e.memo}</p>}
            <table className="w-full">
              <tbody>
                {e.lines.map((l, i) => (
                  <tr key={i} className="border-t border-border/60">
                    <td className={cx('py-1.5', l.credit > 0 && 'ps-6')}>
                      <span className="num me-2 text-xs text-muted">{l.code}</span>
                      {l.nameAr}
                    </td>
                    <td className="w-32 py-1.5 text-end">{l.debit ? <Money value={l.debit} /> : ''}</td>
                    <td className="w-32 py-1.5 text-end">{l.credit ? <Money value={l.credit} /> : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </article>
        );
      })}
      {q.data.total != null ? (
        <Pager page={q.data.page} pageSize={q.data.pageSize} total={q.data.total} onPage={setPage} />
      ) : (
        <div className="flex justify-between text-sm">
          <button type="button" className="rounded-lg border border-border px-3 py-1.5 disabled:opacity-40" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            {t('السابق', 'Previous')}
          </button>
          <button type="button" className="rounded-lg border border-border px-3 py-1.5 disabled:opacity-40" disabled={q.data.items.length < q.data.pageSize} onClick={() => setPage(page + 1)}>
            {t('التالي', 'Next')}
          </button>
        </div>
      )}
    </div>
  );
}
