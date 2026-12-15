'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { formatSar, parseSarToHalalas } from '@tasanad/domain';
import { useI18n, useLabel } from '@/i18n';
import { api, ApiError } from '@/lib/api';
import { useMe } from '@/lib/session';
import { Alert, Badge, Button, Card, ErrorState, Field, Input, Loading, Modal, Money, Num, PageHeader, Stat, Table, Td, TestBadge } from '@/components/ui';

interface Invoice {
  id: string;
  invoice_no: string;
  kind: string;
  status: string;
  total: number;
  vat: number;
  issued_at: string;
  paid_at: string | null;
  payment_id: string | null;
  payment_status: string | null;
  payment_amount: number | null;
  refunded_amount: number | null;
  is_test: boolean | null;
  provider: string | null;
}

interface Detail {
  tenant: { id: string; slug: string; name_ar: string; status: string; is_demo: boolean; business_type_code: string; owner_name: string; owner_phone: string; owner_email: string; vat_registered: boolean; vat_number: string | null; created_at: string };
  subscriptions: { id: string; status: string; plan_code: string; version: number; branch_count: number; camera_count: number; paid_at: string | null; starts_at: string | null; ends_at: string | null; grace_ends_at: string | null; retention_ends_at: string | null }[];
  invoices: Invoice[];
  refunds: { id: string; payment_id: string; amount: number; reason: string; is_test: boolean; created_at: string; created_by_name: string }[];
  referral: {
    status: string;
    reject_reason: string | null;
    source: string;
    qualified_at: string | null;
    window_ends_at: string | null;
    rate_bp: number | null;
    partner_id: string;
    partner_code: string;
    commissions: number;
  } | null;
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
  const canRefund = !!me.data?.platformPermissions.includes('os.payments.refund');
  const canSeePartners = !!me.data?.platformPermissions.includes('os.partners.view');
  const [refundOf, setRefundOf] = useState<Invoice | null>(null);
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
          <Table head={[t('الرقم', 'No.'), t('النوع', 'Kind'), t('الحالة', 'Status'), t('الإجمالي', 'Total'), t('المسترد', 'Refunded'), t('الإصدار', 'Issued'), t('الدفع', 'Paid'), '']}>
            {d.invoices.map((i) => {
              const remaining = (i.payment_amount ?? 0) - (i.refunded_amount ?? 0);
              const refundable = canRefund && !!i.payment_id && (i.payment_status === 'PAID' || i.payment_status === 'PARTIALLY_REFUNDED') && remaining > 0;
              return (
                <tr key={i.id}>
                  <Td>
                    <Num>{i.invoice_no}</Num> {i.is_test && <TestBadge>{t('تجريبية', 'Test')}</TestBadge>}
                  </Td>
                  <Td>{i.kind}</Td>
                  <Td>{label('invoiceStatus', i.status)}</Td>
                  <Td><Money value={i.total} /></Td>
                  <Td>{i.refunded_amount ? <Money value={i.refunded_amount} /> : '—'}</Td>
                  <Td>{date(i.issued_at)}</Td>
                  <Td>{date(i.paid_at)}</Td>
                  <Td>
                    {refundable && (
                      <Button size="sm" variant="secondary" onClick={() => setRefundOf(i)} data-testid={`refund-${i.invoice_no}`}>
                        {t('استرداد', 'Refund')}
                      </Button>
                    )}
                  </Td>
                </tr>
              );
            })}
          </Table>
        )}
      </Card>
      {d.refunds.length > 0 && (
        <Card title={t('المبالغ المستردة', 'Refunds')}>
          <Table head={[t('المبلغ', 'Amount'), t('السبب', 'Reason'), t('بواسطة', 'By'), t('التاريخ', 'Date')]}>
            {d.refunds.map((r) => (
              <tr key={r.id}>
                <Td>
                  <Money value={r.amount} /> {r.is_test && <TestBadge>{t('تجريبي', 'Test')}</TestBadge>}
                </Td>
                <Td>{r.reason}</Td>
                <Td>{r.created_by_name}</Td>
                <Td>{date(r.created_at, true)}</Td>
              </tr>
            ))}
          </Table>
        </Card>
      )}
      {d.referral && (
        <Card title={t('الإحالة', 'Referral')}>
          <p className="text-sm">
            {t('أحاله الشريك ', 'Referred by partner ')}
            {canSeePartners ? (
              <Link href={`/os/partners/${d.referral.partner_id}`} className="num font-bold underline">
                {d.referral.partner_code}
              </Link>
            ) : (
              <span className="num font-bold">{d.referral.partner_code}</span>
            )}
            {' — '}
            {label('referralStatus', d.referral.status)}
            {d.referral.reject_reason && <> ({label('referralReject', d.referral.reject_reason)})</>}
          </p>
          {d.referral.window_ends_at && (
            <p className="mt-1 text-sm text-muted">
              {t('العمولة على دفعاته حتى ', 'Commission on payments until ')}
              {date(d.referral.window_ends_at)} · {t('مجموع عمولة الشريك: ', 'Partner commission total: ')}
              <Money value={d.referral.commissions} />
            </p>
          )}
        </Card>
      )}
      {refundOf && <RefundModal invoice={refundOf} hasPartner={d.referral?.status === 'QUALIFIED'} onClose={() => setRefundOf(null)} tenantId={id} />}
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

/** استرداد دفعة اشتراك: المبلغ والسبب إلزاميان، ويُعكس من عمولة الشريك بنفس النسبة. */
function RefundModal({ invoice, hasPartner, tenantId, onClose }: { invoice: Invoice; hasPartner: boolean; tenantId: string; onClose: () => void }) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const remaining = (invoice.payment_amount ?? 0) - (invoice.refunded_amount ?? 0);
  const [amountText, setAmountText] = useState((remaining / 100).toFixed(2));
  const [reason, setReason] = useState('');
  let amount: number | null = null;
  try {
    amount = amountText ? parseSarToHalalas(amountText) : null;
  } catch {
    amount = null;
  }
  const valid = amount !== null && amount > 0 && amount <= remaining && reason.trim().length >= 3;
  const m = useMutation({
    mutationFn: () =>
      api<{ status: string; amount: number; partnerCommissionReversed: number; isTest: boolean }>(`/os/payments/${invoice.payment_id}/refund`, {
        body: { amount, reason: reason.trim() },
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['os-merchant', tenantId] });
      void qc.invalidateQueries({ queryKey: ['os-overview'] });
      void qc.invalidateQueries({ queryKey: ['os-profit'] });
    },
  });
  return (
    <Modal open onClose={onClose} title={t(`استرداد من الفاتورة ${invoice.invoice_no}`, `Refund from invoice ${invoice.invoice_no}`)}>
      {m.isSuccess ? (
        <div className="space-y-3">
          <Alert tone="success" title={m.data.isTest ? t('سُجّل الاسترداد التجريبي', 'Test refund recorded') : t('سُجّل الاسترداد', 'Refund recorded')}>
            {t('المبلغ المسترد: ', 'Refunded: ')}
            <Money value={m.data.amount} />
            {m.data.partnerCommissionReversed < 0 && (
              <>
                {' · '}
                {t('عُكس من عمولة الشريك: ', 'Reversed from partner commission: ')}
                <Money value={-m.data.partnerCommissionReversed} />
              </>
            )}
          </Alert>
          <Button onClick={onClose}>{t('تم', 'Done')}</Button>
        </div>
      ) : (
        <div className="space-y-4">
          {invoice.is_test && (
            <Alert tone="warning">
              {t('دفعة تجريبية من محاكي الدفع: الاسترداد يُسجَّل فقط، وما يتحرك أي مبلغ حقيقي.', 'A test payment from the payment simulator: the refund is recorded only, no real money moves.')}
            </Alert>
          )}
          <p className="text-sm">
            {t('المتاح للاسترداد: ', 'Refundable: ')}
            <Money value={remaining} />
          </p>
          <Field label={t('المبلغ (ر.س)', 'Amount (SAR)')} htmlFor="refund-amount" error={amountText && (amount === null || amount <= 0 || amount > remaining) ? t(`مبلغ بين ٠٫٠١ و ${formatSar(remaining, 'ar')}`, `Between 0.01 and ${formatSar(remaining, 'en')}`) : undefined}>
            <Input id="refund-amount" dir="ltr" inputMode="decimal" value={amountText} onChange={(e) => setAmountText(e.target.value)} />
          </Field>
          <Field label={t('السبب (يُسجل في السجل)', 'Reason (audited)')} htmlFor="refund-reason">
            <Input id="refund-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />
          </Field>
          {hasPartner && (
            <p className="text-sm text-muted">
              {t('هذا التاجر جاء عن طريق شريك: يُعكس من عمولته بنفس نسبة الاسترداد.', 'This merchant was referred by a partner: their commission is reversed in the same proportion.')}
            </p>
          )}
          {m.isError && <Alert tone="danger">{m.error instanceof ApiError ? m.error.text(locale) : 'Error'}</Alert>}
          <div className="flex gap-2">
            <Button variant="danger" disabled={!valid} loading={m.isPending} onClick={() => m.mutate()} data-testid="refund-confirm">
              {t('استرد المبلغ', 'Refund')}
            </Button>
            <Button variant="ghost" onClick={onClose}>
              {t('إلغاء', 'Cancel')}
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
