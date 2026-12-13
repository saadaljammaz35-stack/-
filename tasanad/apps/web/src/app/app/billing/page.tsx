'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { uuidv7 } from '@tasanad/domain';
import { useI18n, useLabel } from '@/i18n';
import { api, ApiError } from '@/lib/api';
import { useMe } from '@/lib/session';
import { Alert, Badge, Button, Card, EndHead, Empty, ErrorState, Loading, Money, Num, PageHeader, Table, TestBadge, Td } from '@/components/ui';

interface Subscription {
  id: string;
  status: string;
  planCode: string;
  planNameAr: string;
  planNameEn: string;
  branchCount: number;
  cameraCount: number;
  withApplication: boolean;
  startsAt: string | null;
  endsAt: string | null;
  graceEndsAt: string | null;
  retentionEndsAt: string | null;
  paidAt: string | null;
}
interface BillingData {
  subscription: Subscription | null;
  invoices: { id: string; invoiceNo: string; kind: string; status: string; total: number; issuedAt: string; paidAt: string | null }[];
}

const DAY = 86_400_000;

export default function BillingPage() {
  const { t, locale, date, number } = useI18n();
  const label = useLabel();
  const me = useMe();
  const q = useQuery<BillingData>({ queryKey: ['billing'], queryFn: () => api('/billing/subscription') });
  const [idem] = useState(() => uuidv7());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function renew() {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ checkoutId: string; redirectUrl: string }>('/billing/renewals', { method: 'POST', idempotencyKey: idem });
      const url = new URL(r.redirectUrl, window.location.origin);
      if (url.origin === window.location.origin) url.searchParams.set('return', `/checkout/status?id=${r.checkoutId}`);
      window.location.assign(url.toString());
    } catch (e) {
      setError(e instanceof ApiError ? e.text(locale) : t('صار خطأ', 'Error'));
      setBusy(false);
    }
  }

  if (q.isPending) return <Loading />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const s = q.data.subscription;
  const tenantStatus = me.data?.active?.tenantStatus;
  const ends = s?.endsAt ? Date.parse(s.endsAt) : null;
  const daysLeft = ends ? Math.ceil((ends - Date.now()) / DAY) : null;
  const opensAt = ends ? new Date(ends - 60 * DAY) : null;
  const canRenew = !!ends && (daysLeft! <= 60 || tenantStatus === 'GRACE' || tenantStatus === 'SUSPENDED');

  return (
    <>
      <PageHeader title={t('الاشتراك والفواتير', 'Subscription & invoices')} />
      {!s ? (
        <Empty title={t('ما فيه اشتراك', 'No subscription')} />
      ) : (
        <div className="grid gap-4 lg:grid-cols-3">
          <Card className="lg:col-span-2" title={t('اشتراكك', 'Your subscription')}>
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-2xl font-bold">{locale === 'ar' ? s.planNameAr : s.planNameEn}</p>
              {tenantStatus && <Badge tone={tenantStatus === 'ACTIVE' ? 'success' : tenantStatus === 'GRACE' ? 'warning' : 'danger'}>{label('tenantStatus', tenantStatus)}</Badge>}
            </div>
            <dl className="mt-4 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
              <div className="flex justify-between gap-3">
                <dt className="text-muted">{t('الفروع', 'Branches')}</dt>
                <dd>
                  <Num>{number(s.branchCount)}</Num>
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted">{t('الكاميرات', 'Cameras')}</dt>
                <dd>
                  <Num>{number(s.cameraCount)}</Num>
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted">{t('تطبيق باسمك', 'Branded app')}</dt>
                <dd>{s.withApplication ? t('نعم', 'Yes') : t('لا', 'No')}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted">{t('بداية السنة', 'Year starts')}</dt>
                <dd>{s.startsAt ? date(s.startsAt) : t('عند التسليم', 'On delivery')}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted">{t('نهاية السنة', 'Year ends')}</dt>
                <dd>{s.endsAt ? date(s.endsAt) : '—'}</dd>
              </div>
              {daysLeft != null && (
                <div className="flex justify-between gap-3">
                  <dt className="text-muted">{t('المتبقي', 'Remaining')}</dt>
                  <dd>
                    {daysLeft > 0 ? (
                      <>
                        <Num>{number(daysLeft)}</Num> {t('يوم', 'days')}
                      </>
                    ) : (
                      t('انتهت', 'Ended')
                    )}
                  </dd>
                </div>
              )}
            </dl>
            <div className="mt-5 border-t border-border pt-4">
              {canRenew ? (
                <div className="flex flex-wrap items-center gap-3">
                  <Button loading={busy} onClick={renew} data-testid="renew">
                    {t('جدّد سنة', 'Renew for a year')}
                  </Button>
                  <TestBadge>{t('الدفع حاليًا عبر بوابة تجريبية', 'Payments currently use a test gateway')}</TestBadge>
                </div>
              ) : (
                opensAt && (
                  <p className="text-sm text-muted">
                    {t('يفتح التجديد قبل نهاية الاشتراك بـ٦٠ يوم، أي من ', 'Renewal opens 60 days before the end date, from ')}
                    {date(opensAt)}.
                  </p>
                )
              )}
              {error && (
                <div className="mt-3">
                  <Alert tone="danger">{error}</Alert>
                </div>
              )}
            </div>
          </Card>
          <Card title={t('إذا انتهى الاشتراك', 'If the subscription ends')}>
            <ol className="list-decimal space-y-2 ps-5 text-sm">
              <li>
                {t('مهلة سماح ١٥ يوم يستمر فيها كل شي — حتى ', '15-day grace period, everything keeps working — until ')}
                {s.graceEndsAt ? date(s.graceEndsAt) : '—'}.
              </li>
              <li>{t('بعدها يوقف النظام البيع ويبقى التجديد وتصدير البيانات متاحين.', 'Then selling stops; renewal and data export stay available.')}</li>
              <li>
                {t('نحتفظ ببياناتك ٩٠ يوم بعد الإيقاف — حتى ', 'Your data is kept for 90 days after suspension — until ')}
                {s.retentionEndsAt ? date(s.retentionEndsAt) : '—'}.
              </li>
              <li>{t('قبل أي حذف نرسل لك تنبيهات، والحذف يتم فقط بعد التحقق من السياسات والالتزامات النظامية.', 'Before any deletion we send notices; deletion happens only after policy and legal checks.')}</li>
            </ol>
          </Card>
        </div>
      )}

      <h2 className="mt-8 mb-3 text-lg font-bold">{t('فواتير تسنّد', 'TASANAD invoices')}</h2>
      {q.data.invoices.length === 0 ? (
        <Empty title={t('ما فيه فواتير', 'No invoices')} />
      ) : (
        <Table head={[t('الرقم', 'Number'), t('النوع', 'Type'), t('التاريخ', 'Date'), t('الحالة', 'Status'), <EndHead key="a">{t('المبلغ', 'Amount')}</EndHead>]}>
          {q.data.invoices.map((i) => (
            <tr key={i.id} className="border-t border-border">
              <Td>
                <bdi className="num">{i.invoiceNo}</bdi>
              </Td>
              <Td>{i.kind === 'RENEWAL' ? t('تجديد', 'Renewal') : i.kind === 'INITIAL' ? t('اشتراك جديد', 'New subscription') : t('إضافة', 'Add-on')}</Td>
              <Td className="text-muted">{date(i.issuedAt)}</Td>
              <Td>
                <Badge tone={i.status === 'PAID' ? 'success' : i.status === 'ISSUED' ? 'warning' : 'neutral'}>
                  {i.status === 'PAID' ? t('مدفوعة', 'Paid') : i.status === 'ISSUED' ? t('بانتظار الدفع', 'Awaiting payment') : i.status === 'VOID' ? t('ملغاة', 'Void') : i.status === 'REFUNDED' ? t('مستردة', 'Refunded') : t('مستردة جزئيًا', 'Partially refunded')}
                </Badge>
              </Td>
              <Td className="text-end">
                <Money value={i.total} />
              </Td>
            </tr>
          ))}
        </Table>
      )}
    </>
  );
}
