'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { parseSarToHalalas } from '@tasanad/domain';
import { useI18n } from '@/i18n';
import { api, ApiError } from '@/lib/api';
import { riyadhDate } from '@/lib/merchant';
import { useMe } from '@/lib/session';
import { Alert, Button, Card, Empty, ErrorState, Field, Input, Loading, Money, PageHeader, Select, Table, Td } from '@/components/ui';

interface Profitability {
  merchants: { id: string; nameAr: string; revenue: number; commissions: number; costs: number; partnerCommissions: number; profit: number }[];
  sharedCosts: number;
}

const CATEGORIES: [string, string, string][] = [
  ['SERVERS', 'الخوادم', 'Servers'],
  ['DATABASE', 'قاعدة البيانات', 'Database'],
  ['STORAGE', 'التخزين', 'Storage'],
  ['DOMAIN', 'النطاقات', 'Domains'],
  ['MESSAGING', 'الرسائل', 'Messaging'],
  ['PAYMENT_FEES', 'رسوم الدفع', 'Payment fees'],
  ['APP_PUBLISHING', 'نشر التطبيقات', 'App publishing'],
  ['CAMERAS', 'الكاميرات', 'Cameras'],
  ['OTHER', 'أخرى', 'Other'],
];

export default function OsFinance() {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const me = useMe();
  const canManage = !!me.data?.platformPermissions.includes('os.finance.manage');
  const q = useQuery({ queryKey: ['os-profit'], queryFn: () => api<Profitability>('/os/profitability') });
  const [f, setF] = useState({ category: 'SERVERS', amount: '', month: riyadhDate().slice(0, 7), note: '' });
  let amount: number | null = null;
  try {
    amount = f.amount ? parseSarToHalalas(f.amount) : null;
  } catch {
    amount = null;
  }
  const m = useMutation({
    mutationFn: () => api('/os/costs', { body: { category: f.category, amount, periodMonth: `${f.month}-01`, note: f.note || null } }),
    onSuccess: () => {
      setF({ ...f, amount: '', note: '' });
      void qc.invalidateQueries({ queryKey: ['os-profit'] });
      void qc.invalidateQueries({ queryKey: ['os-overview'] });
    },
  });
  return (
    <div className="space-y-6">
      <PageHeader title={t('الربحية والتكاليف', 'Profitability & costs')} />
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <Card title={t('حسب التاجر (بدون التجريبي)', 'Per merchant (demo excluded)')} actions={<span className="text-sm">{t('تكاليف مشتركة: ', 'Shared costs: ')}<Money value={q.data.sharedCosts} /></span>}>
          {q.data.merchants.length === 0 ? (
            <Empty title={t('ما فيه تجار حقيقيين للحين', 'No real merchants yet')} />
          ) : (
            <Table
              head={[
                t('التاجر', 'Merchant'),
                t('الاشتراكات (صافي الاسترداد)', 'Subscriptions (net of refunds)'),
                t('العمولات', 'Commissions'),
                t('التكاليف المباشرة', 'Direct costs'),
                t('عمولة الشريك', 'Partner commission'),
                t('الربح', 'Profit'),
              ]}
            >
              {q.data.merchants.map((r) => (
                <tr key={r.id}>
                  <Td>{r.nameAr}</Td>
                  <Td><Money value={r.revenue} /></Td>
                  <Td><Money value={r.commissions} /></Td>
                  <Td><Money value={r.costs} /></Td>
                  <Td><Money value={r.partnerCommissions} /></Td>
                  <Td><Money value={r.profit} className={r.profit < 0 ? 'text-danger' : ''} /></Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      )}
      {canManage && (
        <Card title={t('تسجيل تكلفة تشغيل', 'Record an operating cost')}>
          <p className="mb-4 text-sm text-muted">
            {t('عمولات الشركاء تُحسب تلقائيًا من دفتر العمولات، فما تُسجَّل هنا.', 'Partner commissions come from the commission ledger automatically, so they are not recorded here.')}
          </p>
          <div className="grid gap-4 sm:grid-cols-4">
            <Field label={t('البند', 'Category')} htmlFor="c-cat">
              <Select id="c-cat" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>
                {CATEGORIES.map(([k, ar, en]) => (
                  <option key={k} value={k}>
                    {t(ar, en)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('المبلغ (ر.س)', 'Amount (SAR)')} htmlFor="c-amt">
              <Input id="c-amt" dir="ltr" inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} />
            </Field>
            <Field label={t('الشهر', 'Month')} htmlFor="c-month">
              <Input id="c-month" dir="ltr" type="month" value={f.month} onChange={(e) => setF({ ...f, month: e.target.value })} />
            </Field>
            <Field label={t('ملاحظة', 'Note')} htmlFor="c-note">
              <Input id="c-note" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
            </Field>
          </div>
          {m.isError && (
            <div className="mt-3">
              <Alert tone="danger">{m.error instanceof ApiError ? m.error.text(locale) : 'Error'}</Alert>
            </div>
          )}
          <Button className="mt-4" loading={m.isPending} disabled={amount === null} onClick={() => m.mutate()}>
            {t('سجّل', 'Record')}
          </Button>
        </Card>
      )}
    </div>
  );
}
