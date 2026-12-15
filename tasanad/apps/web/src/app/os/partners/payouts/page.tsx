'use client';

import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useI18n, useLabel } from '@/i18n';
import { api, ApiError } from '@/lib/api';
import { useMe } from '@/lib/session';
import { PAYOUT_TONE, type Payout } from '@/lib/partners';
import { TextActionModal } from '@/components/partners';
import { Alert, Badge, Button, Empty, ErrorState, Loading, Money, PageHeader, Select, Table, Td } from '@/components/ui';

interface QueueRow extends Payout {
  partner: { id: string; code: string; name: string; phone: string; status: 'ACTIVE' | 'SUSPENDED' };
  /** null للطلبات المغلقة. false: الرصيد نقص بعد الطلب (استرداد) فما يغطيه. */
  covered: boolean | null;
  /** تغيّر الحساب البنكي قبل الطلب بأقل من ٧ أيام. */
  accountRecentlyChanged: boolean | null;
}

const FILTERS = ['OPEN', 'REQUESTED', 'APPROVED', 'PAID', 'REJECTED', ''] as const;

/**
 * طابور طلبات سحب العمولات. التحويل البنكي يدوي: تسنّد ما تحوّل أي مبلغ من النظام،
 * والفريق يسجّل مرجع التحويل بعد ما يحوّل فعلًا من حساب الشركة.
 */
export default function OsPartnerPayouts() {
  const { t, date, locale } = useI18n();
  const label = useLabel();
  const qc = useQueryClient();
  const me = useMe();
  const canManage = !!me.data?.platformPermissions.includes('os.partners.manage');
  const [status, setStatus] = useState<(typeof FILTERS)[number]>('OPEN');
  const [action, setAction] = useState<{ kind: 'reject' | 'paid'; row: QueueRow } | null>(null);
  const q = useQuery({ queryKey: ['os-partner-payouts', status], queryFn: () => api<QueueRow[]>(`/os/partner-payouts${status ? `?status=${status}` : ''}`) });

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['os-partner-payouts'] });
    void qc.invalidateQueries({ queryKey: ['os-partners'] });
    void qc.invalidateQueries({ queryKey: ['os-partner'] });
    void qc.invalidateQueries({ queryKey: ['os-overview'] });
  };
  const approve = useMutation({ mutationFn: (id: string) => api(`/os/partner-payouts/${id}/approve`, { method: 'POST' }), onSuccess: refresh });

  const filterLabel = (f: (typeof FILTERS)[number]) => (f === 'OPEN' ? t('المفتوحة', 'Open') : f === '' ? t('الكل', 'All') : label('payoutStatus', f));

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('طلبات سحب العمولات', 'Partner payout requests')}
        subtitle={t(
          'كل طلب يمر بالاعتماد ثم التحويل. التحويل البنكي يدوي من حساب تسنّد، وبعده تسجّل مرجع التحويل هنا ويوصل الشريك إشعار.',
          'Each request is approved, then transferred. The bank transfer is manual from the Tasanad account; record its reference here afterwards and the partner is notified.',
        )}
        actions={
          <Select value={status} onChange={(e) => setStatus(e.target.value as (typeof FILTERS)[number])} aria-label={t('الحالة', 'Status')} className="w-48" data-testid="payout-filter">
            {FILTERS.map((f) => (
              <option key={f || 'ALL'} value={f}>
                {filterLabel(f)}
              </option>
            ))}
          </Select>
        }
      />
      {!canManage && <Alert tone="info">{t('عندك صلاحية العرض فقط. الاعتماد والتحويل للمؤسس والمدير المالي.', 'View only. Approval and transfer are for the founder and finance manager.')}</Alert>}
      {approve.isError && <Alert tone="danger">{approve.error instanceof ApiError ? approve.error.text(locale) : t('صار خطأ غير متوقع', 'Something went wrong')}</Alert>}
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : q.data.length === 0 ? (
        <Empty title={status === 'OPEN' ? t('ما فيه طلبات مفتوحة', 'No open requests') : t('ما فيه طلبات', 'No requests')} />
      ) : (
        <Table head={[t('الشريك', 'Partner'), t('المبلغ', 'Amount'), t('الحساب البنكي', 'Bank account'), t('الطلب', 'Requested'), t('الحالة', 'Status'), t('تنبيهات', 'Checks'), '']}>
          {q.data.map((r) => {
            const open = r.status === 'REQUESTED' || r.status === 'APPROVED';
            return (
              <tr key={r.id} data-testid="payout-queue-row">
                <Td>
                  <Link className="font-semibold underline" href={`/os/partners/${r.partner.id}`}>
                    {r.partner.name}
                  </Link>
                  <span className="num block text-xs text-muted" dir="ltr">
                    {r.partner.code} · {r.partner.phone}
                  </span>
                  {r.partner.status === 'SUSPENDED' && <Badge tone="danger">{label('partnerStatus', 'SUSPENDED')}</Badge>}
                </Td>
                <Td>
                  <Money value={r.amount} className="font-bold" />
                </Td>
                <Td>
                  <span className="num block select-all text-xs" dir="ltr" data-testid="payout-iban">
                    {r.iban}
                  </span>
                  <span className="text-xs text-muted">{r.beneficiaryName}</span>
                </Td>
                <Td>{date(r.requestedAt, true)}</Td>
                <Td>
                  <Badge tone={PAYOUT_TONE[r.status]}>{label('payoutStatus', r.status)}</Badge>
                  {r.status === 'PAID' && r.transferRef && (
                    <span className="num block text-xs text-muted" dir="ltr">
                      {r.transferRef}
                    </span>
                  )}
                  {r.status === 'REJECTED' && r.rejectReason && <span className="block max-w-56 text-xs text-muted">{r.rejectReason}</span>}
                </Td>
                <Td className="max-w-72 space-y-1 text-xs">
                  {r.covered === false && (
                    <p className="font-semibold text-danger" data-testid="payout-not-covered">
                      {t('الرصيد نقص بعد الطلب (استرداد): ارفضه ليطلب الشريك المبلغ الصحيح', 'Balance dropped after the request (refund): reject so the partner can request the right amount')}
                    </p>
                  )}
                  {r.accountRecentlyChanged && (
                    <p className="font-semibold text-warning" data-testid="payout-account-changed">
                      {t('الحساب البنكي تغيّر قبل الطلب بأقل من ٧ أيام: أكّد مع الشريك قبل التحويل', 'Bank account changed under 7 days before the request: confirm with the partner before transferring')}
                    </p>
                  )}
                  {open && r.covered !== false && !r.accountRecentlyChanged && <span className="text-muted">{t('لا شيء', 'None')}</span>}
                  {!open && '—'}
                </Td>
                <Td>
                  {canManage && open && (
                    <div className="flex flex-wrap gap-2">
                      {r.status === 'REQUESTED' && (
                        <Button size="sm" loading={approve.isPending && approve.variables === r.id} disabled={r.covered === false} onClick={() => approve.mutate(r.id)} data-testid="payout-approve">
                          {t('اعتماد', 'Approve')}
                        </Button>
                      )}
                      {r.status === 'APPROVED' && (
                        <Button size="sm" variant="accent" disabled={r.covered === false} onClick={() => setAction({ kind: 'paid', row: r })} data-testid="payout-paid">
                          {t('سجّل التحويل', 'Record transfer')}
                        </Button>
                      )}
                      <Button size="sm" variant="ghost" onClick={() => setAction({ kind: 'reject', row: r })} data-testid="payout-reject">
                        {t('رفض', 'Reject')}
                      </Button>
                    </div>
                  )}
                </Td>
              </tr>
            );
          })}
        </Table>
      )}

      {action?.kind === 'reject' && (
        <TextActionModal
          title={t('رفض طلب السحب', 'Reject payout request')}
          label={t('سبب الرفض (يوصل للشريك)', 'Reason (sent to the partner)')}
          confirmLabel={t('ارفض الطلب', 'Reject request')}
          danger
          testId="payout-reject"
          onSubmit={(reason) => api(`/os/partner-payouts/${action.row.id}/reject`, { body: { reason } })}
          onDone={() => {
            setAction(null);
            refresh();
          }}
          onClose={() => setAction(null)}
        >
          <p className="text-sm">
            {action.row.partner.name} · <Money value={action.row.amount} />
          </p>
          <p className="text-sm text-muted">{t('المبلغ يرجع لرصيده المتاح ويقدر يطلب من جديد.', 'The amount returns to their available balance and they can request again.')}</p>
        </TextActionModal>
      )}
      {action?.kind === 'paid' && (
        <TextActionModal
          title={t('تسجيل التحويل البنكي', 'Record bank transfer')}
          label={t('مرجع التحويل من البنك', 'Bank transfer reference')}
          hint={t('الرقم المرجعي كما يظهر في كشف حساب تسنّد', 'The reference as shown on the Tasanad bank statement')}
          maxLength={80}
          inputDir="ltr"
          confirmLabel={t('تم التحويل', 'Mark as transferred')}
          testId="payout-paid"
          onSubmit={(transferRef) => api(`/os/partner-payouts/${action.row.id}/paid`, { body: { transferRef } })}
          onDone={() => {
            setAction(null);
            refresh();
          }}
          onClose={() => setAction(null)}
        >
          <Alert tone="warning">
            {t(
              'سجّل هذا بعد ما يتم التحويل فعلًا من حساب تسنّد البنكي. النظام ما يحوّل أي مبلغ بنفسه.',
              'Record this only after the transfer has actually left the Tasanad bank account. The system does not move any money itself.',
            )}
          </Alert>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted">{t('المستفيد', 'Beneficiary')}</dt>
            <dd>{action.row.beneficiaryName}</dd>
            <dt className="text-muted">{t('الآيبان', 'IBAN')}</dt>
            <dd className="num select-all" dir="ltr">
              {action.row.iban}
            </dd>
            <dt className="text-muted">{t('المبلغ', 'Amount')}</dt>
            <dd>
              <Money value={action.row.amount} className="font-bold" />
            </dd>
          </dl>
        </TextActionModal>
      )}
    </div>
  );
}
