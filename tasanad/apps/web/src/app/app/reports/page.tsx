'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useI18n, useLabel } from '@/i18n';
import { api } from '@/lib/api';
import { addDays, riyadhDate } from '@/lib/merchant';
import { BranchFilter, DateRange } from '@/components/filters';
import { BarList, ChartCard, ColumnChart, type Datum } from '@/components/charts';
import { cx, Empty, ErrorState, Loading, Money, Num, PageHeader, Stat } from '@/components/ui';

interface Overview {
  range: { from: string; to: string; branchId: string | null };
  totals: { orders: number; gross: number; discount: number; vat: number; sales: number; refunds: number; netSales: number; averageTicket: number };
  profit: { knownCost: number; revenueWithKnownCost: number; grossProfitOnKnown: number; costCoveragePct: number };
  platformCommissions: { amount: number; orders: number };
  byPayment: { method: string; orders: number; amount: number }[];
  byChannel: { channel: string; orders: number; sales: number }[];
  byHour: { hour: number; orders: number; sales: number }[];
  byDay: { day: string; orders: number; sales: number }[];
  byBranch: { branchId: string; branchName: string; orders: number; sales: number }[];
  topProducts: { productId: string; nameAr: string; quantity: number; sales: number; cost: number; costComplete: boolean }[];
}

const PRESETS = [
  { days: 1, ar: 'اليوم', en: 'Today' },
  { days: 7, ar: '٧ أيام', en: '7 days' },
  { days: 30, ar: '٣٠ يوم', en: '30 days' },
  { days: 90, ar: '٩٠ يوم', en: '90 days' },
] as const;

function daysBetween(from: string, to: string) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}

export default function ReportsPage() {
  const { t, locale, sar, number } = useI18n();
  const label = useLabel();
  const today = riyadhDate();
  const [from, setFrom] = useState(addDays(today, -6));
  const [to, setTo] = useState(today);
  const [branchId, setBranchId] = useState('');

  const qs = new URLSearchParams({ from, to });
  if (branchId) qs.set('branchId', branchId);
  const q = useQuery<Overview>({
    queryKey: ['reports-overview', qs.toString()],
    queryFn: () => api(`/reports/overview?${qs.toString()}`),
    placeholderData: keepPreviousData,
    enabled: !!from && !!to && from <= to,
  });

  const intl = locale === 'ar' ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB';
  const compact = useMemo(() => new Intl.NumberFormat(locale === 'ar' ? 'ar-SA-u-nu-latn' : 'en-US', { notation: 'compact', maximumFractionDigits: 1 }), [locale]);
  const axis = (h: number) => compact.format(h / 100);
  const money = (h: number) => sar(h);
  const ordersText = (n: number) => `${number(n)} ${t('طلب', n === 1 ? 'order' : 'orders')}`;

  // حتى 92 يومًا نعرض كل يوم (رقم اليوم على المحور والشهر في العنوان الفرعي)، وما زاد يُجمع شهريًا
  const byMonth = !!q.data && daysBetween(q.data.range.from, q.data.range.to) > 92;
  const days = useMemo<Datum[]>(() => {
    if (!q.data) return [];
    const utc = (day: string) => new Date(`${day}T00:00:00Z`);
    if (byMonth) {
      const sums = new Map<string, { sales: number; orders: number }>();
      for (const d of q.data.byDay) {
        const m = d.day.slice(0, 7);
        const cur = sums.get(m) ?? { sales: 0, orders: 0 };
        sums.set(m, { sales: cur.sales + d.sales, orders: cur.orders + d.orders });
      }
      const label = new Intl.DateTimeFormat(intl, { month: 'long', year: 'numeric', timeZone: 'UTC' });
      const short = new Intl.DateTimeFormat(intl, { month: 'short', timeZone: 'UTC' });
      const months: string[] = [];
      for (let m = q.data.range.from.slice(0, 7); m <= q.data.range.to.slice(0, 7); ) {
        months.push(m);
        const [y, mo] = m.split('-').map(Number) as [number, number];
        m = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`;
      }
      // الشهر بلا طلبات قيمته صفر فعلًا (وليس بيانات مختلقة)
      return months.map((m) => {
        const d = sums.get(m);
        return { key: m, label: label.format(utc(`${m}-01`)), axisLabel: short.format(utc(`${m}-01`)), value: d?.sales ?? 0, detail: ordersText(d?.orders ?? 0) };
      });
    }
    const map = new Map(q.data.byDay.map((d) => [d.day.slice(0, 10), d]));
    const n = daysBetween(q.data.range.from, q.data.range.to);
    const fmt = new Intl.DateTimeFormat(intl, { day: 'numeric', month: 'long', timeZone: 'UTC' });
    const dayNum = new Intl.DateTimeFormat(intl, { day: 'numeric', timeZone: 'UTC' });
    // نعرض كل أيام الفترة؛ اليوم بلا طلبات قيمته صفر فعلًا (وليس بيانات مختلقة)
    return Array.from({ length: n }, (_, i) => addDays(q.data!.range.from, i)).map((day) => {
      const d = map.get(day);
      return { key: day, label: fmt.format(utc(day)), axisLabel: dayNum.format(utc(day)), value: d?.sales ?? 0, detail: ordersText(d?.orders ?? 0) };
    });
  }, [q.data, intl, locale, byMonth]);

  const periodCaption = useMemo(() => {
    if (!q.data) return '';
    const f = new Intl.DateTimeFormat(intl, { month: 'long', year: 'numeric', timeZone: 'UTC' });
    const a = f.format(new Date(`${q.data.range.from}T00:00:00Z`));
    const b = f.format(new Date(`${q.data.range.to}T00:00:00Z`));
    return a === b ? a : `${a} – ${b}`;
  }, [q.data, intl]);

  const hours = useMemo<Datum[]>(() => {
    if (!q.data || q.data.byHour.length === 0) return [];
    const map = new Map(q.data.byHour.map((h) => [h.hour, h]));
    let lo = Math.min(...map.keys());
    let hi = Math.max(...map.keys());
    // نافذة 12 ساعة على الأقل حتى لا يصير رسمًا بعمود واحد؛ الساعات المضافة صفر فعلي (لا مبيعات فيها)
    while (hi - lo < 11) {
      if (lo > 0) lo--;
      if (hi - lo < 11 && hi < 23) hi++;
    }
    return Array.from({ length: hi - lo + 1 }, (_, i) => {
      const h = lo + i;
      const d = map.get(h);
      return { key: String(h), label: `${String(h).padStart(2, '0')}:00`, value: d?.sales ?? 0, detail: ordersText(d?.orders ?? 0) };
    });
  }, [q.data, locale]);

  const preset = PRESETS.find((p) => to === today && from === addDays(today, -(p.days - 1)));

  return (
    <>
      <PageHeader title={t('التقارير', 'Reports')} subtitle={t('الأرقام من الطلبات المسجلة فعلًا، بتوقيت الرياض.', 'Figures from recorded orders, Riyadh time.')} />

      {/* الفلاتر: صف واحد فوق كل المحتوى */}
      <div className="mb-5 flex flex-wrap items-center gap-2">
        <div className="flex rounded-xl border border-border bg-surface p-0.5" role="group" aria-label={t('الفترة', 'Period')}>
          {PRESETS.map((p) => (
            <button
              key={p.days}
              type="button"
              aria-pressed={preset?.days === p.days}
              onClick={() => {
                setFrom(addDays(today, -(p.days - 1)));
                setTo(today);
              }}
              className={cx('h-9 rounded-lg px-3 text-sm font-semibold', preset?.days === p.days ? 'bg-primary text-on-primary' : 'hover:bg-surface-2')}
            >
              {t(p.ar, p.en)}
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
        <BranchFilter value={branchId} onChange={setBranchId} />
      </div>

      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <div className={cx('space-y-5 transition-opacity', q.isFetching && 'opacity-60')} data-testid="reports">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="min-w-0 rounded-2xl border border-border bg-surface p-4 sm:col-span-2">
              <p className="text-xs font-semibold text-muted">{t('صافي المبيعات', 'Net sales')}</p>
              <p className="stat-figure mt-2 text-5xl font-bold break-words" data-testid="net-sales">
                <Money value={q.data.totals.netSales} />
              </p>
              <p className="mt-2 text-xs text-muted">{t('بعد المرتجعات، شامل الضريبة', 'After refunds, VAT inclusive')}</p>
            </div>
            <Stat label={t('الطلبات', 'Orders')} value={<Num>{number(q.data.totals.orders)}</Num>} />
            <Stat label={t('متوسط الفاتورة', 'Average ticket')} value={<Money value={q.data.totals.averageTicket} />} />
            <Stat label={t('المرتجعات', 'Refunds')} value={<Money value={q.data.totals.refunds} />} />
            <Stat label={t('ضريبة القيمة المضافة', 'VAT')} value={<Money value={q.data.totals.vat} />} />
            <Stat label={t('الخصومات', 'Discounts')} value={<Money value={q.data.totals.discount} />} />
            <Stat
              label={t('الربح الإجمالي (حيث التكلفة معروفة)', 'Gross profit (where cost is known)')}
              value={<Money value={q.data.profit.grossProfitOnKnown} />}
              hint={
                q.data.profit.costCoveragePct < 100
                  ? t(`التكلفة معروفة لـ ${number(q.data.profit.costCoveragePct)}٪ من المبيعات فقط — أكمل الوصفات وتكاليف المواد`, `Cost known for ${number(q.data.profit.costCoveragePct)}% of sales only — complete recipes and item costs`)
                  : t('التكلفة معروفة لكل المبيعات', 'Cost known for all sales')
              }
            />
          </div>

          {q.data.totals.orders === 0 ? (
            <Empty title={t('ما فيه مبيعات في هذي الفترة', 'No sales in this period')} />
          ) : (
            <>
              <div className={cx('grid gap-5', days.length > 1 && 'lg:grid-cols-2')}>
                {days.length > 1 && (
                <ChartCard
                  title={byMonth ? t('المبيعات حسب الشهر', 'Sales by month') : t('المبيعات حسب اليوم', 'Sales by day')}
                  subtitle={periodCaption}
                  fetching={q.isFetching}
                  table={{
                    head: [byMonth ? t('الشهر', 'Month') : t('اليوم', 'Day'), t('المبيعات', 'Sales'), t('الطلبات', 'Orders')],
                    rows: days.map((d) => [d.label, <Money key="m" value={d.value} />, d.detail]),
                  }}
                  testId="chart-days"
                >
                  <ColumnChart data={days} format={money} axisFormat={axis} ariaLabel={byMonth ? t('المبيعات حسب الشهر', 'Sales by month') : t('المبيعات حسب اليوم', 'Sales by day')} />
                </ChartCard>
                )}
                <ChartCard
                  title={t('المبيعات حسب الساعة', 'Sales by hour')}
                  subtitle={t('مجموع الفترة لكل ساعة', 'Period total per hour')}
                  fetching={q.isFetching}
                  table={{ head: [t('الساعة', 'Hour'), t('المبيعات', 'Sales'), t('الطلبات', 'Orders')], rows: hours.map((d) => [<bdi key="h" className="num">{d.label}</bdi>, <Money key="m" value={d.value} />, d.detail]) }}
                >
                  <ColumnChart data={hours} format={money} axisFormat={axis} ariaLabel={t('المبيعات حسب الساعة', 'Sales by hour')} />
                </ChartCard>
              </div>

              <div className="grid gap-5 lg:grid-cols-2">
                <ChartCard
                  title={t('حسب طريقة الدفع', 'By payment method')}
                  fetching={q.isFetching}
                  table={{
                    head: [t('الطريقة', 'Method'), t('المبلغ', 'Amount'), t('الطلبات', 'Orders')],
                    rows: q.data.byPayment.map((p) => [label('paymentMethod', p.method), <Money key="m" value={p.amount} />, number(p.orders)]),
                  }}
                >
                  <BarList
                    ariaLabel={t('حسب طريقة الدفع', 'By payment method')}
                    format={money}
                    data={q.data.byPayment.map((p) => ({ key: p.method, label: label('paymentMethod', p.method), value: p.amount, detail: ordersText(p.orders) }))}
                  />
                </ChartCard>
                <ChartCard
                  title={t('حسب القناة', 'By channel')}
                  fetching={q.isFetching}
                  table={{
                    head: [t('القناة', 'Channel'), t('المبيعات', 'Sales'), t('الطلبات', 'Orders')],
                    rows: q.data.byChannel.map((c) => [label('channel', c.channel), <Money key="m" value={c.sales} />, number(c.orders)]),
                  }}
                >
                  <BarList
                    ariaLabel={t('حسب القناة', 'By channel')}
                    format={money}
                    data={q.data.byChannel.map((c) => ({ key: c.channel, label: label('channel', c.channel), value: c.sales, detail: ordersText(c.orders) }))}
                  />
                  <p className="mt-4 text-xs text-muted">
                    {t('عمولة تسنّد على الطلبات الأونلاين المدفوعة إلكترونيًا: ', 'TASANAD commission on electronically paid online orders: ')}
                    <Money value={q.data.platformCommissions.amount} className="font-semibold text-text" /> ({ordersText(q.data.platformCommissions.orders)})
                  </p>
                </ChartCard>
              </div>

              {q.data.byBranch.length > 1 && (
                <ChartCard
                  title={t('حسب الفرع', 'By branch')}
                  fetching={q.isFetching}
                  table={{
                    head: [t('الفرع', 'Branch'), t('المبيعات', 'Sales'), t('الطلبات', 'Orders')],
                    rows: q.data.byBranch.map((b) => [b.branchName, <Money key="m" value={b.sales} />, number(b.orders)]),
                  }}
                >
                  <BarList
                    ariaLabel={t('حسب الفرع', 'By branch')}
                    format={money}
                    data={q.data.byBranch.map((b) => ({ key: b.branchId, label: b.branchName, value: b.sales, detail: ordersText(b.orders) }))}
                  />
                </ChartCard>
              )}

              <section className="rounded-2xl border border-border bg-surface p-5">
                <h2 className="mb-4 text-base font-bold">{t('الأصناف الأكثر مبيعًا', 'Top products')}</h2>
                <div className="overflow-x-auto rounded-xl border border-border">
                  <table className="w-full min-w-max text-sm">
                    <thead className="bg-surface-2 text-xs text-muted">
                      <tr>
                        <th className="px-3 py-2.5 text-start font-semibold">{t('الصنف', 'Product')}</th>
                        <th className="px-3 py-2.5 text-end font-semibold">{t('الكمية', 'Qty')}</th>
                        <th className="px-3 py-2.5 text-end font-semibold">{t('المبيعات', 'Sales')}</th>
                        <th className="px-3 py-2.5 text-end font-semibold">{t('التكلفة', 'Cost')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {q.data.topProducts.map((p) => (
                        <tr key={p.productId} className="border-t border-border">
                          <td className="px-3 py-2.5">{p.nameAr}</td>
                          <td className="px-3 py-2.5 text-end">
                            <Num>{number(p.quantity)}</Num>
                          </td>
                          <td className="px-3 py-2.5 text-end">
                            <Money value={p.sales} />
                          </td>
                          <td className="px-3 py-2.5 text-end text-muted">{p.costComplete ? <Money value={p.cost} /> : t('غير مكتملة', 'Incomplete')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          )}
        </div>
      )}
    </>
  );
}
