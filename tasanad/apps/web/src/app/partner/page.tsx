'use client';

import Link from 'next/link';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useI18n } from '@/i18n';
import { api, ApiError } from '@/lib/api';
import { useMe } from '@/lib/session';
import { percentText, usePartnerMe, type JoinedPartner, type PartnerMe } from '@/lib/partners';
import { CopyButton, PartnerBalancesRow, PartnerReferralsTable, PartnerStatsRow, ProgramTerms } from '@/components/partners';
import { Alert, Button, ButtonLink, Card, ErrorState, Loading, Money, PageHeader } from '@/components/ui';

export default function PartnerHome() {
  const q = usePartnerMe();
  if (q.isPending) return <Loading />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data.partner) return <JoinCard data={q.data} />;
  return <Dashboard data={q.data as JoinedPartner} />;
}

function JoinCard({ data }: { data: Extract<PartnerMe, { partner: null }> }) {
  const { t, locale } = useI18n();
  const me = useMe();
  const qc = useQueryClient();
  const [accept, setAccept] = useState(false);
  const join = useMutation({
    mutationFn: () => api<{ code: string; link: string; created: boolean }>('/partners/join', { body: { acceptTerms: true } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['partner-me'] }),
  });
  const phone = me.data?.user.phone ?? '';
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <PageHeader title={t('انضم لشركاء تسنّد', 'Join Tasanad Partners')} subtitle={t('عرّف التجار على تسنّد واحصل عمولة على اشتراكاتهم.', 'Introduce merchants to Tasanad and earn commission on their subscriptions.')} />
      <Card title={t('شروط البرنامج', 'Programme terms')}>
        <ProgramTerms program={data.program} />
        <p className="mt-3 text-sm">
          <Link href="/partners#terms" className="font-semibold underline" target="_blank">
            {t('الشروط كاملة', 'Full terms')}
          </Link>
        </p>
      </Card>
      {data.blockedReason === 'STAFF' ? (
        <Alert tone="info">{t('حسابك من فريق تسنّد، وفريق تسنّد ما ينضم لبرنامج الشركاء (تعارض مصالح).', 'Your account belongs to the Tasanad team, and team members cannot join the partner programme (conflict of interest).')}</Alert>
      ) : data.blockedReason === 'PHONE_NOT_VERIFIED' ? (
        <Alert tone="warning" title={t('وثّق جوالك أول', 'Verify your phone first')}>
          <p>{t('نحتاج جوال موثّق لأن تنبيهات العمولات والسحب توصلك عليه.', 'We need a verified phone because commission and payout alerts go to it.')}</p>
          <ButtonLink href={`/verify?phone=${encodeURIComponent(phone)}&next=${encodeURIComponent('/partner')}`} size="sm" className="mt-2">
            {t('وثّق الجوال', 'Verify phone')}
          </ButtonLink>
        </Alert>
      ) : (
        <Card>
          <label className="flex items-start gap-3 text-sm">
            <input type="checkbox" className="mt-0.5 size-5 accent-[var(--primary)]" checked={accept} onChange={(e) => setAccept(e.target.checked)} data-testid="partner-accept" />
            <span>{t('قريت شروط برنامج الشركاء وأوافق عليها.', 'I have read and accept the partner programme terms.')}</span>
          </label>
          {join.isError && (
            <div className="mt-3">
              <Alert tone="danger">{join.error instanceof ApiError ? join.error.text(locale) : t('صار خطأ غير متوقع', 'Something went wrong')}</Alert>
            </div>
          )}
          <Button className="mt-4" size="lg" disabled={!accept} loading={join.isPending} onClick={() => join.mutate()} data-testid="partner-join">
            {t('انضم الحين', 'Join now')}
          </Button>
        </Card>
      )}
    </div>
  );
}

function Dashboard({ data }: { data: JoinedPartner }) {
  const { t, number } = useI18n();
  const { partner, program, stats, balances, referrals } = data;
  const share = t(`تعرف تسنّد؟ نظام سعودي لإدارة نشاطك التجاري: نقطة البيع والطلبات والمخزون والحسابات في مكان واحد. سجّل من رابطي: ${partner.link}`, `Do you know Tasanad? A Saudi system to run your business: POS, orders, inventory and accounting in one place. Sign up with my link: ${partner.link}`);
  return (
    <div className="space-y-6">
      <PageHeader
        title={t('شركاء تسنّد', 'Tasanad Partners')}
        subtitle={t(
          `عمولتك الحالية ${percentText(program.rateBp, 'ar')} لمدة ${number(program.durationMonths)} شهر من أول دفعة لكل تاجر.`,
          `Your current rate is ${percentText(program.rateBp, 'en')} for ${number(program.durationMonths)} months from each merchant's first payment.`,
        )}
      />
      {partner.status === 'SUSPENDED' && (
        <Alert tone="danger" title={t('حسابك في البرنامج موقوف', 'Your partner account is suspended')}>
          {partner.statusReason}
          <p className="mt-1">{t('رابطك وكودك ما ينحسبون خلال الإيقاف. تواصل مع فريق تسنّد.', 'Your link and code do not count while suspended. Contact the Tasanad team.')}</p>
        </Alert>
      )}
      <Card title={t('رابطك وكودك', 'Your link and code')}>
        <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
          <div className="space-y-2">
            <p className="text-sm font-semibold text-muted">{t('رابط الإحالة', 'Referral link')}</p>
            <div className="flex flex-wrap items-center gap-2">
              <code className="num select-all break-all rounded-lg bg-surface-2 px-3 py-2 text-sm" dir="ltr" data-testid="partner-link">
                {partner.link}
              </code>
              <CopyButton text={partner.link} testId="copy-link" />
              <a className="text-sm font-semibold underline" href={`https://wa.me/?text=${encodeURIComponent(share)}`} target="_blank" rel="noopener noreferrer">
                {t('شاركه في واتساب', 'Share on WhatsApp')}
              </a>
            </div>
          </div>
          <div className="space-y-2">
            <p className="text-sm font-semibold text-muted">{t('الكود', 'Code')}</p>
            <div className="flex items-center gap-2">
              <code className="num select-all rounded-lg bg-surface-2 px-3 py-2 text-lg font-bold tracking-widest" dir="ltr" data-testid="partner-code">
                {partner.code}
              </code>
              <CopyButton text={partner.code} testId="copy-code" />
            </div>
          </div>
        </div>
        <p className="mt-3 text-xs text-muted">
          {t('التاجر يقدر يضغط رابطك، أو يكتب كودك في خانة «كود الإحالة» وقت التسجيل.', 'Merchants can click your link, or type your code in the “Referral code” field when signing up.')}
        </p>
      </Card>

      <PartnerStatsRow stats={stats} />
      <PartnerBalancesRow balances={balances} holdDays={program.holdDays} />
      {data.canRequestPayout && (
        <Alert tone="success" title={t('عندك رصيد متاح للسحب', 'You have a withdrawable balance')}>
          <ButtonLink href="/partner/payouts" size="sm" className="mt-1">
            {t('اطلب السحب', 'Request a payout')}
          </ButtonLink>
        </Alert>
      )}

      <Card
        title={t('آخر الإحالات', 'Latest referrals')}
        actions={
          referrals.length > 5 && (
            <Link href="/partner/referrals" className="text-sm font-semibold underline">
              {t('كل الإحالات', 'All referrals')}
            </Link>
          )
        }
      >
        <PartnerReferralsTable referrals={referrals.slice(0, 5)} />
      </Card>
      <Card title={t('شروطك', 'Your terms')}>
        <ProgramTerms program={program} />
      </Card>
    </div>
  );
}
