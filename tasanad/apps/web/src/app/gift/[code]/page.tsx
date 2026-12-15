'use client';

import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import type { GiftCardDesign } from '@tasanad/domain';
import { useI18n } from '@/i18n';
import { api, ApiError } from '@/lib/api';
import { brandStyle } from '@/lib/brand-color';
import { Prefs } from '@/components/prefs';
import { CopyButton, GiftCardArt } from '@/components/gift-cards';
import { Alert, ButtonLink, Card, ErrorState, Loading, Money, TestBadge } from '@/components/ui';

interface GiftView {
  last4: string;
  initialAmount: number;
  balance: number;
  status: 'ACTIVE' | 'CANCELLED';
  design: GiftCardDesign;
  senderName: string | null;
  recipientName: string | null;
  message: string | null;
  createdAt: string;
  storeNameAr: string;
  storeNameEn: string | null;
  storeSlug: string | null;
  brand: { primary?: string } | null;
  demo: boolean;
  storeOpen: boolean;
  code: string;
}

/**
 * صفحة البطاقة لمستلم الهدية (عامة؛ الرمز نفسه هو المفتاح).
 * الرمز يُرسل للخادم في جسم الطلب لا في رابط الخادم، والصفحة لا تُرسل Referer.
 */
export default function GiftPage() {
  const { code } = useParams<{ code: string }>();
  const { t, locale, date } = useI18n();
  const q = useQuery<GiftView>({
    queryKey: ['gift-view', code],
    queryFn: () => api('/gift/view', { body: { code: decodeURIComponent(code) } }),
    retry: false,
    staleTime: 60_000,
  });
  const notFound = q.error instanceof ApiError && (q.error.code === 'GIFT_CARD_NOT_FOUND' || q.error.code === 'INVALID_GIFT_CODE');
  const g = q.data;
  const storeName = g ? (locale === 'ar' ? g.storeNameAr : g.storeNameEn ?? g.storeNameAr) : '';

  return (
    <div className="min-h-dvh bg-bg" style={brandStyle(g?.brand)}>
      <header className="border-b border-border bg-surface">
        <div className="mx-auto flex max-w-xl items-center justify-between gap-3 px-4 py-3">
          <p className="truncate text-lg font-bold">{storeName || t('بطاقة هدية', 'Gift card')}</p>
          <Prefs compact />
        </div>
      </header>
      <main className="mx-auto max-w-xl space-y-4 px-4 py-6">
        {q.isPending ? (
          <Loading />
        ) : notFound ? (
          <Card>
            <h1 className="text-xl font-bold">{t('ما لقينا البطاقة', 'Gift card not found')}</h1>
            <p className="mt-2 text-sm text-muted">{t('تأكد إنك فتحت الرابط كامل كما وصلك، أو اسأل اللي أهداك البطاقة.', 'Make sure you opened the full link as you received it, or ask the person who sent it.')}</p>
          </Card>
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : g ? (
          <>
            {g.demo && (
              <p>
                <TestBadge>{t('بطاقة من منشأة تجريبية', 'Card from a demo business')}</TestBadge>
              </p>
            )}
            {g.recipientName && (
              <h1 className="text-2xl font-bold">
                {t('هلا ', 'Hello ')}
                {g.recipientName}
              </h1>
            )}
            <p className="text-sm text-muted">
              {g.senderName ? t(`${g.senderName} أهداك بطاقة هدية من ${storeName}`, `${g.senderName} sent you a gift card from ${storeName}`) : t(`وصلتك بطاقة هدية من ${storeName}`, `You received a gift card from ${storeName}`)}
            </p>
            <GiftCardArt design={g.design} storeName={storeName} amount={g.balance} last4={g.last4} recipientName={g.recipientName} cancelled={g.status === 'CANCELLED'} />
            {g.status === 'CANCELLED' && <Alert tone="danger" title={t('هذي البطاقة ملغاة', 'This card has been cancelled')}>{t('ما تقدر تستخدمها. تواصل مع المنشأة إذا عندك سؤال.', 'It can no longer be used. Contact the business if you have questions.')}</Alert>}
            {g.message && (
              <Card>
                <p className="text-lg leading-relaxed whitespace-pre-line" data-testid="gift-message">
                  {g.message}
                </p>
                {g.senderName && <p className="mt-2 text-sm text-muted">— {g.senderName}</p>}
              </Card>
            )}
            <Card>
              <dl className="space-y-2 text-sm">
                <div className="flex justify-between gap-3">
                  <dt className="text-muted">{t('الرصيد المتبقي', 'Remaining balance')}</dt>
                  <dd className="text-lg font-bold" data-testid="gift-public-balance">
                    <Money value={g.balance} />
                  </dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-muted">{t('قيمة البطاقة', 'Card value')}</dt>
                  <dd>
                    <Money value={g.initialAmount} />
                  </dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-muted">{t('تاريخ الإصدار', 'Issued on')}</dt>
                  <dd>{date(g.createdAt)}</dd>
                </div>
              </dl>
              {g.status === 'ACTIVE' && (
                <div className="mt-4 rounded-xl bg-surface-2 p-3 text-center">
                  <p className="text-xs text-muted">{t('رمز البطاقة', 'Card code')}</p>
                  <bdi dir="ltr" className="num mt-1 block font-mono text-lg font-bold tracking-wider break-all">
                    {g.code}
                  </bdi>
                  <div className="mt-2">
                    <CopyButton value={g.code} label={t('انسخ الرمز', 'Copy code')} />
                  </div>
                  <p className="mt-2 text-xs text-muted">
                    {t('اعرض الرمز عند الدفع في أي فرع، أو اكتبه في صفحة الدفع بالمتجر الإلكتروني. الرصيد يُستخدم على أكثر من طلب حتى يخلص.', 'Show the code when paying at any branch, or enter it at online checkout. The balance can be used over several orders.')}
                  </p>
                </div>
              )}
            </Card>
            {g.status === 'ACTIVE' && g.storeOpen && g.storeSlug && (
              <ButtonLink href={`/store/${g.storeSlug}`} className="w-full" size="lg">
                {t('اطلب من المتجر', 'Order from the store')}
              </ButtonLink>
            )}
            <p className="text-center text-xs text-muted">{t('احتفظ بالرابط لنفسك: أي شخص معه الرمز يقدر يستخدم الرصيد.', 'Keep this link private: anyone with the code can use the balance.')}</p>
          </>
        ) : null}
      </main>
    </div>
  );
}
