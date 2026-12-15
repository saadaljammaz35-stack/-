'use client';

import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { useI18n, useLabel } from '@/i18n';
import { api } from '@/lib/api';
import { useMe } from '@/lib/session';
import { percentText, REFERRAL_TONE, type LedgerEntry, type PartnerBalances, type PartnerStats, type Payout, type ReferralStatus } from '@/lib/partners';
import { LedgerTable, PartnerBalancesRow, PartnerStatsRow, PayoutsTable, TextActionModal } from '@/components/partners';
import { Alert, Badge, Button, ButtonLink, Card, Empty, ErrorState, Loading, Money, Num, PageHeader, Table, Td } from '@/components/ui';

interface Detail {
  partner: {
    id: string;
    code: string;
    link: string;
    status: 'ACTIVE' | 'SUSPENDED';
    statusReason: string | null;
    name: string;
    phone: string;
    email: string | null;
    joinedAt: string;
    payoutAccount: { iban: string; name: string; updatedAt: string } | null;
  };
  stats: PartnerStats;
  balances: PartnerBalances;
  referrals: {
    id: string;
    no: number | null;
    status: ReferralStatus;
    rejectReason: string | null;
    source: 'LINK' | 'CODE';
    createdAt: string;
    qualifiedAt: string | null;
    windowEndsAt: string | null;
    rateBp: number | null;
    tenantId: string | null;
    tenantName: string | null;
    tenantStatus: string | null;
    merchantName: string;
    verified: boolean;
    earned: number;
  }[];
  ledger: LedgerEntry[];
  payouts: Payout[];
}

export default function OsPartnerDetail() {
  const { id } = useParams<{ id: string }>();
  const { t, date, locale } = useI18n();
  const label = useLabel();
  const qc = useQueryClient();
  const me = useMe();
  const canManage = !!me.data?.platformPermissions.includes('os.partners.manage');
  const canSeeMerchants = !!me.data?.platformPermissions.includes('os.merchants.view');
  const [statusModal, setStatusModal] = useState(false);
  const q = useQuery({ queryKey: ['os-partner', id], queryFn: () => api<Detail>(`/os/partners/${id}`) });

  if (q.isPending) return <Loading />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const { partner: p, stats, balances, referrals, ledger, payouts } = q.data;
  const suspending = p.status === 'ACTIVE';
  const hasOpenPayout = payouts.some((x) => x.status === 'REQUESTED' || x.status === 'APPROVED');

  return (
    <div className="space-y-6">
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            {p.name}
            <Badge tone={p.status === 'ACTIVE' ? 'success' : 'danger'}>{label('partnerStatus', p.status)}</Badge>
          </span>
        }
        subtitle={
          <span className="num" dir="ltr">
            {p.code}
          </span>
        }
        actions={
          canManage && (
            <Button variant={suspending ? 'danger' : 'primary'} onClick={() => setStatusModal(true)} data-testid="partner-status-toggle">
              {suspending ? t('إيقاف الشريك', 'Suspend partner') : t('إعادة التفعيل', 'Reactivate')}
            </Button>
          )
        }
      />

      {p.status === 'SUSPENDED' && p.statusReason && (
        <Alert tone="danger" title={t('الشريك موقوف', 'Partner suspended')}>
          {p.statusReason}
        </Alert>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={t('بيانات الشريك', 'Partner details')}>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
            <dt className="text-muted">{t('الجوال', 'Phone')}</dt>
            <dd className="num" dir="ltr">
              {p.phone}
            </dd>
            <dt className="text-muted">{t('البريد', 'Email')}</dt>
            <dd className="num" dir="ltr">
              {p.email ?? '—'}
            </dd>
            <dt className="text-muted">{t('انضم في', 'Joined')}</dt>
            <dd>{date(p.joinedAt)}</dd>
            <dt className="text-muted">{t('رابط الإحالة', 'Referral link')}</dt>
            <dd className="num break-all" dir="ltr">
              {p.link}
            </dd>
          </dl>
        </Card>
        <Card title={t('حساب استلام العمولات', 'Payout account')}>
          {p.payoutAccount ? (
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
              <dt className="text-muted">{t('المستفيد', 'Beneficiary')}</dt>
              <dd>{p.payoutAccount.name}</dd>
              <dt className="text-muted">{t('الآيبان', 'IBAN')}</dt>
              <dd className="num select-all" dir="ltr" data-testid="partner-iban">
                {p.payoutAccount.iban}
              </dd>
              <dt className="text-muted">{t('آخر تحديث', 'Last changed')}</dt>
              <dd>{date(p.payoutAccount.updatedAt, true)}</dd>
            </dl>
          ) : (
            <p className="text-sm text-muted">{t('ما أضاف حسابه البنكي للحين.', 'No bank account added yet.')}</p>
          )}
        </Card>
      </div>

      <PartnerStatsRow stats={stats} />
      <PartnerBalancesRow balances={balances} />

      <Card title={t('الإحالات', 'Referrals')}>
        {referrals.length === 0 ? (
          <Empty title={t('ما فيه إحالات', 'No referrals')} />
        ) : (
          <Table head={[t('الرقم', 'No.'), t('التاجر', 'Merchant'), t('المنشأة', 'Business'), t('المصدر', 'Source'), t('الحالة', 'Status'), t('نافذة العمولة', 'Commission window'), t('العمولة', 'Commission')]}>
            {referrals.map((r) => (
              <tr key={r.id} data-testid="os-referral-row">
                <Td>{r.no ? <Num>#{r.no}</Num> : '—'}</Td>
                <Td>
                  {r.merchantName}
                  {!r.verified && <span className="block text-xs text-muted">{t('ما وثّق جواله', 'Phone not verified')}</span>}
                </Td>
                <Td>
                  {r.tenantId ? (
                    canSeeMerchants ? (
                      <Link className="underline" href={`/os/merchants/${r.tenantId}`}>
                        {r.tenantName}
                      </Link>
                    ) : (
                      r.tenantName
                    )
                  ) : (
                    '—'
                  )}
                  {r.tenantStatus && <span className="block text-xs text-muted">{label('tenantStatus', r.tenantStatus)}</span>}
                </Td>
                <Td>{label('referralSource', r.source)}</Td>
                <Td>
                  <Badge tone={REFERRAL_TONE[r.status]}>{label('referralStatus', r.status)}</Badge>
                  {r.rejectReason && <span className="block text-xs text-muted">{label('referralReject', r.rejectReason)}</span>}
                </Td>
                <Td className="text-xs">
                  {r.qualifiedAt && r.windowEndsAt ? (
                    <>
                      {date(r.qualifiedAt)} – {date(r.windowEndsAt)}
                      {r.rateBp !== null && <span className="block text-muted">{percentText(r.rateBp, locale)}</span>}
                    </>
                  ) : (
                    '—'
                  )}
                </Td>
                <Td>
                  <Money value={r.earned} />
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <Card
        title={t('طلبات السحب', 'Payout requests')}
        actions={
          hasOpenPayout && (
            <ButtonLink href="/os/partners/payouts" size="sm" variant="secondary">
              {t('إلى طابور الاعتماد', 'Go to the approval queue')}
            </ButtonLink>
          )
        }
      >
        <PayoutsTable payouts={payouts} />
      </Card>

      <Card title={t('سجل العمليات', 'Activity log')}>
        <LedgerTable ledger={ledger} />
      </Card>

      {statusModal && (
        <TextActionModal
          title={suspending ? t('إيقاف الشريك', 'Suspend partner') : t('إعادة تفعيل الشريك', 'Reactivate partner')}
          label={t('السبب (يُسجل في السجل)', 'Reason (audited)')}
          confirmLabel={suspending ? t('أوقفه', 'Suspend') : t('فعّله', 'Reactivate')}
          danger={suspending}
          testId="partner-status"
          onSubmit={(reason) => api(`/os/partners/${p.id}/status`, { body: { status: suspending ? 'SUSPENDED' : 'ACTIVE', reason } })}
          onDone={() => {
            setStatusModal(false);
            void qc.invalidateQueries({ queryKey: ['os-partner', id] });
            void qc.invalidateQueries({ queryKey: ['os-partners'] });
          }}
          onClose={() => setStatusModal(false)}
        >
          <p className="text-sm text-muted">
            {suspending
              ? t(
                  'الموقوف ما يُحتسب له رابط أو كود جديد، وما تُحسب له عمولات على المدفوعات خلال الإيقاف، وما يقدر يطلب سحب. عمولاته السابقة تبقى كما هي.',
                  'While suspended, their link and code stop working, payments during the suspension earn no commission, and they cannot request payouts. Earlier commissions stay as they are.',
                )
              : t('يرجع الرابط والكود يشتغلون، والعمولات تُحتسب على المدفوعات من الآن.', 'Their link and code work again and commissions accrue on payments from now on.')}
          </p>
        </TextActionModal>
      )}
    </div>
  );
}
