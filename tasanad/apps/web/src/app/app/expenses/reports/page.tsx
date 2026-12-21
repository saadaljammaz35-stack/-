'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useI18n, useLabel } from '@/i18n';
import { api } from '@/lib/api';
import { riyadhDate } from '@/lib/merchant';
import { categoryLabel, currentMonth, monthName, pctText, shiftMonth, useExpenseAccess, type BreakEvenResult, type ExpenseReport } from '@/lib/expenses';
import { Forbidden } from '@/components/shell';
import { BranchFilter, DateRange } from '@/components/filters';
import { ExpensesTabs } from '@/components/expenses';
import { DetailList } from '@/components/purchasing';
import { Alert, Button, Card, EndHead, Empty, ErrorState, Loading, Money, Num, PageHeader, Stat, Table, Td } from '@/components/ui';

/** «▲ 12.5%» أو «▼ 3%» أو «—» إذا ما فيه شهر سابق للمقارنة */
function ChangeText({ bp }: { bp: number | null }) {
  const { t } = useI18n();
  if (bp === null) return <span className="text-muted">—</span>;
  if (bp === 0) return <span className="text-muted">{t('بدون تغيير', 'No change')}</span>;
  return (
    <Num>
      {bp > 0 ? '▲' : '▼'} {pctText(Math.abs(bp))}
    </Num>
  );
}

function lastMonthRange(): { from: string; to: string } {
  const m = shiftMonth(currentMonth(), -1);
  const [y = 2000, mo = 1] = m.split('-').map(Number);
  const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return { from: `${m}-01`, to: `${m}-${String(last).padStart(2, '0')}` };
}

export default function ExpenseReportsPage() {
  const { t, locale, number } = useI18n();
  const label = useLabel();
  const access = useExpenseAccess();
  const thisMonth = currentMonth();
  const [month, setMonth] = useState(thisMonth);
  const [branchId, setBranchId] = useState('');
  const qs = new URLSearchParams({ month });
  if (branchId) qs.set('branchId', branchId);
  const q = useQuery<ExpenseReport>({
    queryKey: ['expense-report', qs.toString()],
    queryFn: () => api(`/expenses/report?${qs.toString()}`),
    placeholderData: keepPreviousData,
    enabled: access.seeAll,
  });

  if (!access.seeAll) return <Forbidden />;
  const r = q.data;
  const maxMonth = r ? Math.max(1, ...r.months.map((m) => m.total)) : 1;

  return (
    <>
      <PageHeader
        title={t('تقارير المصروفات', 'Expense reports')}
        subtitle={t('المعتمد فقط، بدون الضريبة القابلة للاسترداد، ومعه مصروفات الصندوق من نقاط البيع.', 'Approved only, excluding recoverable VAT, plus drawer expenses from the POS.')}
      />
      <ExpensesTabs />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Button variant="secondary" size="sm" onClick={() => setMonth(shiftMonth(month, -1))} aria-label={t('الشهر السابق', 'Previous month')}>
          {locale === 'ar' ? '→' : '←'}
        </Button>
        <span className="min-w-36 text-center font-semibold" data-testid="report-month">
          {monthName(month, locale)}
        </span>
        <Button variant="secondary" size="sm" disabled={month >= thisMonth} onClick={() => setMonth(shiftMonth(month, 1))} aria-label={t('الشهر التالي', 'Next month')}>
          {locale === 'ar' ? '←' : '→'}
        </Button>
        <BranchFilter value={branchId} onChange={setBranchId} />
      </div>

      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        r && (
          <div className="space-y-5">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Stat
                label={t('إجمالي مصروفات الشهر', 'Total this month')}
                value={
                  <span data-testid="report-total">
                    <Money value={r.total} />
                  </span>
                }
                hint={
                  <>
                    {t(`مقابل ${monthName(r.previousMonth, locale)}: `, `vs ${monthName(r.previousMonth, locale)}: `)}
                    <ChangeText bp={r.changeBp} />
                  </>
                }
              />
              <Stat
                label={t('مصروفات الصندوق (نقطة البيع)', 'Drawer expenses (POS)')}
                value={<Money value={r.drawer.amount} />}
                hint={
                  <>
                    {t('مقابل الشهر السابق: ', 'vs previous month: ')}
                    <ChangeText bp={r.drawer.changeBp} />
                  </>
                }
              />
              <Stat label={t('الطارئة', 'Emergency')} value={<Money value={r.emergency.amount} />} hint={t(`${number(r.emergency.count)} مصروف`, `${number(r.emergency.count)} expense(s)`)} />
              <Stat
                label={t('بانتظار الاعتماد', 'Awaiting approval')}
                value={<Money value={r.pending.amount} />}
                hint={t(`${number(r.pending.count)} مصروف (غير محسوب في الإجمالي)`, `${number(r.pending.count)} expense(s), not in the total`)}
              />
            </div>

            <div className="grid gap-5 lg:grid-cols-2">
              <Card title={t('حسب الفئة', 'By category')}>
                {r.byCategory.length === 0 ? (
                  <p className="text-sm text-muted">{t('ما فيه مصروفات معتمدة في الشهر وما قبله.', 'No approved expenses this month or the one before.')}</p>
                ) : (
                  <Table
                    head={[
                      t('الفئة', 'Category'),
                      <EndHead key="a">{t('الشهر', 'Month')}</EndHead>,
                      <EndHead key="p">{t('السابق', 'Previous')}</EndHead>,
                      <EndHead key="c">{t('التغير', 'Change')}</EndHead>,
                    ]}
                  >
                    {r.byCategory.map((c) => (
                      <tr key={c.category} data-testid="report-category">
                        <Td>
                          {categoryLabel(c.category, t)}
                          <span className="block text-xs text-muted">{t(`${number(c.count)} مصروف`, `${number(c.count)} expense(s)`)}</span>
                        </Td>
                        <Td className="text-end">
                          <Money value={c.amount} className="font-semibold" />
                        </Td>
                        <Td className="text-end text-muted">
                          <Money value={c.previous} />
                        </Td>
                        <Td className="text-end text-sm">
                          <ChangeText bp={c.changeBp} />
                        </Td>
                      </tr>
                    ))}
                  </Table>
                )}
              </Card>

              <Card title={t('آخر ٦ أشهر', 'Last 6 months')}>
                <ul className="space-y-3" aria-label={t('إجمالي المصروفات لكل شهر', 'Total expenses per month')}>
                  {r.months.map((m) => (
                    <li key={m.month} className="text-sm">
                      <div className="mb-1 flex justify-between gap-2">
                        <span className={m.month === r.month ? 'font-semibold' : undefined}>{monthName(m.month, locale)}</span>
                        <Money value={m.total} className="font-semibold" />
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-surface-2">
                        <div className="h-full rounded-full bg-primary" style={{ width: `${Math.round((m.total / maxMonth) * 100)}%` }} />
                      </div>
                      {m.drawer > 0 && (
                        <span className="text-xs text-muted">
                          {t('منها الصندوق', 'of which drawer')} <Money value={m.drawer} />
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </Card>

              <Card title={t('حسب طريقة الدفع', 'By payment method')}>
                {r.byMethod.length === 0 ? (
                  <p className="text-sm text-muted">{t('ما فيه مصروفات معتمدة هذا الشهر.', 'No approved expenses this month.')}</p>
                ) : (
                  <DetailList rows={r.byMethod.map((m) => [`${label('expenseMethod', m.method)} (${number(m.count)})`, <Money key={m.method} value={m.amount} className="font-semibold" />])} />
                )}
              </Card>

              <Card title={t('أعلى الجهات صرفًا', 'Top payees')}>
                {r.topPayees.length === 0 ? (
                  <p className="text-sm text-muted">{t('ما فيه جهات مسجلة هذا الشهر.', 'No payees recorded this month.')}</p>
                ) : (
                  <DetailList rows={r.topPayees.map((p) => [`${p.name} (${number(p.count)})`, <Money key={p.name} value={p.amount} className="font-semibold" />])} />
                )}
              </Card>
            </div>

            {access.profit && <BreakEvenCard branchId={branchId} />}
          </div>
        )
      )}
    </>
  );
}

function BreakEvenCard({ branchId }: { branchId: string }) {
  const { t, number, sar } = useI18n();
  const initial = lastMonthRange();
  const [from, setFrom] = useState(initial.from);
  const [to, setTo] = useState(initial.to);
  const today = riyadhDate();
  const qs = new URLSearchParams({ from, to });
  if (branchId) qs.set('branchId', branchId);
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(from) && /^\d{4}-\d{2}-\d{2}$/.test(to) && from <= to;
  const q = useQuery<BreakEvenResult>({ queryKey: ['break-even', qs.toString()], queryFn: () => api(`/expenses/break-even?${qs.toString()}`), enabled: valid, placeholderData: keepPreviousData });
  const b = q.data;

  return (
    <Card title={t('نقطة التعادل', 'Break-even point')}>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <DateRange
          from={from}
          to={to}
          onChange={(f, tt) => {
            setFrom(f);
            setTo(tt > today ? today : tt);
          }}
        />
      </div>
      {!valid ? (
        <p className="text-sm text-muted">{t('اختر فترة صحيحة.', 'Choose a valid period.')}</p>
      ) : q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        b && (
          <div className="space-y-4" data-testid="break-even">
            {b.status === 'NO_SALES' && (
              <Empty title={t('ما فيه مبيعات في هذي الفترة', 'No sales in this period')}>
                {t(`التكاليف الثابتة المسجلة ${sar(b.fixedCosts)}. نقطة التعادل تحتاج مبيعات عشان تنحسب.`, `Recorded fixed costs: ${sar(b.fixedCosts)}. Break-even needs sales to be calculated.`)}
              </Empty>
            )}
            {b.status === 'NEGATIVE_MARGIN' && (
              <Alert tone="danger" title={t('التكاليف المتغيرة أعلى من المبيعات', 'Variable costs exceed sales')}>
                {t(
                  `المبيعات ${sar(b.sales)} والتكاليف المتغيرة ${sar(b.variableCosts)}: كل بيعة تخسر قبل الإيجار والرواتب، فما فيه نقطة تعادل بهذي الأسعار والتكاليف.`,
                  `Sales ${sar(b.sales)} vs variable costs ${sar(b.variableCosts)}: each sale loses money before fixed costs, so there is no break-even at these prices.`,
                )}
              </Alert>
            )}
            {b.status === 'OK' && (
              <>
                <div className="grid gap-3 sm:grid-cols-3">
                  <Stat
                    label={t('مبيعات التعادل للفترة', 'Break-even sales for the period')}
                    value={
                      <span data-testid="break-even-sales">
                        <Money value={b.breakEvenSales} />
                      </span>
                    }
                    hint={t(`تقريبًا ${sar(Math.ceil(b.breakEvenSales / b.days))} باليوم (${number(b.days)} يوم)`, `About ${sar(Math.ceil(b.breakEvenSales / b.days))} a day (${number(b.days)} days)`)}
                  />
                  <Stat
                    label={t('المبيعات الفعلية', 'Actual sales')}
                    value={<Money value={b.sales} />}
                    hint={t(`هامش المساهمة ${pctText(b.marginRatioBp)}`, `Contribution margin ${pctText(b.marginRatioBp)}`)}
                  />
                  <Stat
                    label={b.safetyMargin >= 0 ? t('فوق التعادل بـ', 'Above break-even by') : t('تحت التعادل بـ', 'Below break-even by')}
                    value={<Money value={Math.abs(b.safetyMargin)} className={b.safetyMargin < 0 ? 'text-danger' : undefined} />}
                    hint={b.safetyMargin >= 0 ? t('المبيعات غطت التكاليف الثابتة', 'Sales covered fixed costs') : t('المبيعات ما غطت التكاليف الثابتة', 'Sales did not cover fixed costs')}
                  />
                </div>
                <DetailList
                  rows={[
                    [t('المبيعات الصافية', 'Net sales'), <Money key="s" value={b.sales} />],
                    [t('التكاليف المتغيرة (البضاعة والهدر ورسوم الدفع)', 'Variable costs (goods, waste, payment fees)'), <Money key="v" value={b.variableCosts} />],
                    [t('هامش المساهمة', 'Contribution margin'), <Money key="c" value={b.contributionMargin} />],
                    [t('التكاليف الثابتة', 'Fixed costs'), <Money key="f" value={b.fixedCosts} />],
                  ]}
                />
              </>
            )}
            {b.fixedByAccount.length > 0 && (
              <div>
                <h3 className="mb-2 text-sm font-bold">{t('التكاليف الثابتة حسب الحساب', 'Fixed costs by account')}</h3>
                <DetailList rows={b.fixedByAccount.map((a) => [`${a.code} · ${t(a.nameAr, a.nameEn ?? a.nameAr)}`, <Money key={a.code} value={a.amount} />])} />
              </div>
            )}
            <p className="text-xs text-muted">
              {t(
                'من القيود المحاسبية للفترة: نقطة التعادل = التكاليف الثابتة ÷ نسبة هامش المساهمة. عجز وفائض الصندوق خارج الحساب.',
                'From the period’s journal entries: break-even = fixed costs ÷ contribution margin ratio. Cash over/short is excluded.',
              )}
            </p>
          </div>
        )
      )}
    </Card>
  );
}
