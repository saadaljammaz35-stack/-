'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useI18n, useLabel } from '@/i18n';
import { api } from '@/lib/api';
import { conversionText } from '@/lib/partners';
import { Badge, ButtonLink, Empty, ErrorState, Input, Loading, Money, Num, PageHeader, Select, Stat, Table, Td } from '@/components/ui';

interface Row {
  id: string;
  code: string;
  status: 'ACTIVE' | 'SUSPENDED';
  createdAt: string;
  name: string;
  phone: string;
  email: string | null;
  visits: number;
  signups: number;
  subscribers: number;
  conversionRate: number | null;
  pending: number;
  available: number;
  inProgress: number;
  paid: number;
}

interface ListResponse {
  partners: Row[];
  totals: { pending: number; available: number; inProgress: number; paid: number; openPayouts: number };
}

export default function OsPartners() {
  const { t, date, locale, number } = useI18n();
  const label = useLabel();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const qs = new URLSearchParams();
  if (search.trim()) qs.set('search', search.trim());
  if (status) qs.set('status', status);
  const q = useQuery({ queryKey: ['os-partners', search.trim(), status], queryFn: () => api<ListResponse>(`/os/partners${qs.size ? `?${qs}` : ''}`) });

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('الشركاء', 'Partners')}
        subtitle={t('من سجّل في برنامج الشركاء، وإحالاتهم وعمولاتهم. الأرقام من العمولات المسجلة فعليًا.', 'Everyone in the partner programme, their referrals and commissions, from recorded commissions only.')}
        actions={
          <ButtonLink href="/os/partners/payouts" variant="secondary" data-testid="open-payouts-link">
            {t('طلبات السحب', 'Payout requests')}
            {q.data && q.data.totals.openPayouts > 0 && <Badge tone="warning">{number(q.data.totals.openPayouts)}</Badge>}
          </ButtonLink>
        }
      />
      {q.data && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label={t('عمولات معلّقة', 'Pending commissions')} value={<Money value={q.data.totals.pending} />} hint={t('في فترة الانتظار', 'In the holding period')} />
          <Stat label={t('متاح للشركاء', 'Available to partners')} value={<Money value={q.data.totals.available} />} hint={t('التزام على تسنّد', 'Owed by Tasanad')} />
          <Stat label={t('قيد الصرف', 'In progress')} value={<Money value={q.data.totals.inProgress} />} hint={t(`${number(q.data.totals.openPayouts)} طلب مفتوح`, `${number(q.data.totals.openPayouts)} open requests`)} />
          <Stat label={t('المصروف', 'Paid out')} value={<Money value={q.data.totals.paid} />} />
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Input placeholder={t('ابحث بالاسم أو الكود أو الجوال', 'Search name, code or phone')} value={search} onChange={(e) => setSearch(e.target.value)} maxLength={60} className="w-64" aria-label={t('بحث', 'Search')} />
        <Select value={status} onChange={(e) => setStatus(e.target.value)} aria-label={t('الحالة', 'Status')} className="w-44">
          <option value="">{t('كل الحالات', 'All statuses')}</option>
          <option value="ACTIVE">{label('partnerStatus', 'ACTIVE')}</option>
          <option value="SUSPENDED">{label('partnerStatus', 'SUSPENDED')}</option>
        </Select>
      </div>
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : q.data.partners.length === 0 ? (
        <Empty title={search || status ? t('ما فيه نتائج', 'No results') : t('ما فيه شركاء للحين', 'No partners yet')}>
          {!search && !status && t('أي مستخدم موثّق يقدر ينضم من صفحة «شركاء تسنّد».', 'Any verified user can join from the Tasanad Partners page.')}
        </Empty>
      ) : (
        <Table
          head={[
            t('الشريك', 'Partner'),
            t('الحالة', 'Status'),
            t('الزيارات', 'Visits'),
            t('التسجيلات', 'Sign-ups'),
            t('المشتركون', 'Subscribers'),
            t('التحويل', 'Conversion'),
            t('معلّقة', 'Pending'),
            t('متاح', 'Available'),
            t('مصروف', 'Paid'),
            '',
          ]}
        >
          {q.data.partners.map((p) => (
            <tr key={p.id} data-testid="partner-row">
              <Td>
                <span className="font-semibold">{p.name}</span>
                <span className="num block text-xs text-muted" dir="ltr">
                  {p.code} · {p.phone}
                </span>
                <span className="block text-xs text-muted">{date(p.createdAt)}</span>
              </Td>
              <Td>
                <Badge tone={p.status === 'ACTIVE' ? 'success' : 'danger'}>{label('partnerStatus', p.status)}</Badge>
              </Td>
              <Td>
                <Num>{number(p.visits)}</Num>
              </Td>
              <Td>
                <Num>{number(p.signups)}</Num>
              </Td>
              <Td>
                <Num>{number(p.subscribers)}</Num>
              </Td>
              <Td>
                <Num>{conversionText(p.conversionRate, locale)}</Num>
              </Td>
              <Td>
                <Money value={p.pending} />
              </Td>
              <Td>
                <Money value={p.available} className={p.available < 0 ? 'text-danger' : undefined} />
              </Td>
              <Td>
                <Money value={p.paid} />
              </Td>
              <Td>
                <Link className="font-semibold underline" href={`/os/partners/${p.id}`}>
                  {t('التفاصيل', 'Details')}
                </Link>
              </Td>
            </tr>
          ))}
        </Table>
      )}
    </div>
  );
}
