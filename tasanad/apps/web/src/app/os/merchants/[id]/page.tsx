'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { useI18n, useLabel } from '@/i18n';
import { api, ApiError } from '@/lib/api';
import { useMe } from '@/lib/session';
import { Alert, Badge, Button, Card, ErrorState, Field, Input, Loading, Money, Num, PageHeader, Stat, Table, Td, TestBadge } from '@/components/ui';

interface Detail {
  tenant: { id: string; slug: string; name_ar: string; status: string; is_demo: boolean; business_type_code: string; owner_name: string; owner_phone: string; owner_email: string; vat_registered: boolean; vat_number: string | null; created_at: string };
  subscriptions: { id: string; status: string; plan_code: string; version: number; branch_count: number; camera_count: number; paid_at: string | null; starts_at: string | null; ends_at: string | null; grace_ends_at: string | null; retention_ends_at: string | null }[];
  invoices: { id: string; invoice_no: string; kind: string; status: string; total: number; vat: number; issued_at: string; paid_at: string | null }[];
  usage: { branches: number; products: number; devices: number; orders: number; commissions: number };
  audit: { action: string; actor_type: string; entity_type: string; created_at: string }[];
}

export default function OsMerchantDetail() {
  const { id } = useParams<{ id: string }>();
  const { t, locale, date } = useI18n();
  const label = useLabel();
  const qc = useQueryClient();
  const me = useMe();
  const canManage = !!me.data?.platformPermissions.includes('os.merchants.manage');
  const q = useQuery({ queryKey: ['os-merchant', id], queryFn: () => api<Detail>(`/os/merchants/${id}`) });
  const [reason, setReason] = useState('');
  const status = useMutation({
    mutationFn: (s: 'ACTIVE' | 'SUSPENDED') => api(`/os/merchants/${id}/status`, { body: { status: s, reason } }),
    onSuccess: () => {
      setReason('');
      void qc.invalidateQueries({ queryKey: ['os-merchant', id] });
    },
  });
  if (q.isPending) return <Loading />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data;
  return (
    <div className="space-y-6">
      <PageHeader
        title={
          <span className="flex items-center gap-2">
            {d.tenant.name_ar} {d.tenant.is_demo && <TestBadge>{t('تجريبي', 'Demo')}</TestBadge>}
          </span>
        }
        subtitle={<span className="num">{d.tenant.slug}</span>}
        actions={<Badge tone={d.tenant.status === 'ACTIVE' ? 'success' : 'warning'}>{label('tenantStatus', d.tenant.status)}</Badge>}
      />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label={t('الفروع', 'Branches')} value={<Num>{d.usage.branches}</Num>} />
        <Stat label={t('المنتجات', 'Products')} value={<Num>{d.usage.products}</Num>} />
        <Stat label={t('الأجهزة', 'Devices')} value={<Num>{d.usage.devices}</Num>} />
        <Stat label={t('الطلبات', 'Orders')} value={<Num>{d.usage.orders}</Num>} />
        <Stat label={t('العمولات', 'Commissions')} value={<Money value={d.usage.commissions} />} />
      </div>
      <Card title={t('المالك', 'Owner')}>
        <p className="font-semibold">{d.tenant.owner_name}</p>
        <p className="num text-sm">{d.tenant.owner_phone}</p>
        <p className="num text-sm">{d.tenant.owner_email}</p>
      </Card>
      <Card title={t('الاشتراكات', 'Subscriptions')}>
        <Table head={[t('الباقة', 'Plan'), t('الحالة', 'Status'), t('الفروع', 'Branches'), t('البداية', 'Starts'), t('النهاية', 'Ends'), t('نهاية السماح', 'Grace ends'), t('نهاية الحفظ', 'Retention ends')]}>
          {d.subscriptions.map((s) => (
            <tr key={s.id}>
              <Td>{s.plan_code} <span className="text-xs text-muted">v<Num>{s.version}</Num></span></Td>
              <Td>{s.status}</Td>
              <Td><Num>{s.branch_count}</Num></Td>
              <Td>{date(s.starts_at)}</Td>
              <Td>{date(s.ends_at)}</Td>
              <Td>{date(s.grace_ends_at)}</Td>
              <Td>{date(s.retention_ends_at)}</Td>
            </tr>
          ))}
        </Table>
      </Card>
      <Card title={t('فواتير الاشتراك', 'Subscription invoices')}>
        {d.invoices.length === 0 ? (
          <p className="text-sm text-muted">{t('ما فيه فواتير.', 'No invoices.')}</p>
        ) : (
          <Table head={[t('الرقم', 'No.'), t('النوع', 'Kind'), t('الحالة', 'Status'), t('الإجمالي', 'Total'), t('الإصدار', 'Issued'), t('الدفع', 'Paid')]}>
            {d.invoices.map((i) => (
              <tr key={i.id}>
                <Td><Num>{i.invoice_no}</Num></Td>
                <Td>{i.kind}</Td>
                <Td>{i.status}</Td>
                <Td><Money value={i.total} /></Td>
                <Td>{date(i.issued_at)}</Td>
                <Td>{date(i.paid_at)}</Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      {canManage && (
        <Card title={t('إيقاف أو تفعيل يدوي', 'Manual suspend / activate')}>
          <Field label={t('السبب (يُسجل في السجل)', 'Reason (audited)')} htmlFor="reason">
            <Input id="reason" value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          {status.isError && (
            <div className="mt-3">
              <Alert tone="danger">{status.error instanceof ApiError ? status.error.text(locale) : 'Error'}</Alert>
            </div>
          )}
          <div className="mt-3 flex gap-2">
            {d.tenant.status !== 'SUSPENDED' ? (
              <Button variant="danger" disabled={reason.trim().length < 3} loading={status.isPending} onClick={() => status.mutate('SUSPENDED')}>
                {t('إيقاف', 'Suspend')}
              </Button>
            ) : (
              <Button disabled={reason.trim().length < 3} loading={status.isPending} onClick={() => status.mutate('ACTIVE')}>
                {t('تفعيل', 'Activate')}
              </Button>
            )}
          </div>
        </Card>
      )}
      <Card title={t('آخر العمليات', 'Recent activity')}>
        {d.audit.length === 0 ? (
          <p className="text-sm text-muted">{t('ما فيه عمليات.', 'No activity.')}</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {d.audit.map((a, i) => (
              <li key={i} className="flex justify-between gap-2">
                <span className="num">{a.action}</span>
                <span className="text-xs text-muted">{date(a.created_at, true)}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
