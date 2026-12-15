'use client';

import { formatSar } from '@tasanad/domain';
import { useI18n } from '@/i18n';
import { usePlans, type Plan } from '@/lib/billing';
import { usePartnerMe, type JoinedPartner } from '@/lib/partners';
import { CopyButton, NotJoined } from '@/components/partners';
import { Card, ErrorState, Loading, PageHeader } from '@/components/ui';

const COLORS = [
  { hex: '#501D2D', ar: 'العنابي (الأساسي)', en: 'Burgundy (primary)' },
  { hex: '#FF692E', ar: 'البرتقالي (للتمييز)', en: 'Orange (accent)' },
  { hex: '#EADCC8', ar: 'البيج', en: 'Beige' },
  { hex: '#FAF8F4', ar: 'العاجي (الخلفية)', en: 'Ivory (background)' },
  { hex: '#211D1B', ar: 'الفحمي (النص)', en: 'Charcoal (text)' },
];

/**
 * المكتبة التسويقية: الشعار الرسمي كما هو، الألوان، ورسائل جاهزة فيها رابط الشريك.
 * الأسعار في الرسائل تُقرأ من الخادم (نفس صفحة الأسعار)، ولا شيء ثابت هنا.
 */
export default function PartnerLibrary() {
  const { t, locale } = useI18n();
  const q = usePartnerMe();
  const plans = usePlans();
  if (q.isPending) return <Loading />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data.partner) return <NotJoined />;
  const { partner } = q.data as JoinedPartner;

  const cheapest = plans.data?.plans.reduce<Plan | null>((min, p) => (!min || p.annualPrice < min.annualPrice ? p : min), null) ?? null;
  const vatMode = plans.data?.vat.mode;
  const vatNoteAr = vatMode === 'EXCLUSIVE' ? ' + الضريبة' : vatMode === 'INCLUSIVE' ? ' شامل الضريبة' : '';
  const vatNoteEn = vatMode === 'EXCLUSIVE' ? ' + VAT' : vatMode === 'INCLUSIVE' ? ' incl. VAT' : '';
  const priceAr = cheapest ? `${formatSar(cheapest.annualPrice, 'ar', { compact: true })} بالسنة${vatNoteAr}` : null;
  const priceEn = cheapest ? `${formatSar(cheapest.annualPrice, 'en', { compact: true })} a year${vatNoteEn}` : null;

  const messages: { id: string; title: string; text: string }[] = [
    {
      id: 'short-ar',
      title: t('رسالة قصيرة (عربي)', 'Short message (Arabic)'),
      text: `تعرف تسنّد؟ نظام سعودي لإدارة نشاطك التجاري: نقطة البيع والطلبات والمخزون والحسابات في مكان واحد.${priceAr ? ` الاشتراك سنوي ويبدأ من ${priceAr}.` : ''}\nسجّل من هنا: ${partner.link}`,
    },
    {
      id: 'code-ar',
      title: t('رسالة بالكود (عربي)', 'Message with code (Arabic)'),
      text: `إذا بتسجّل في تسنّد، اكتب كودي ${partner.code} في خانة «كود الإحالة» وقت التسجيل.\n${partner.link}`,
    },
    {
      id: 'short-en',
      title: t('رسالة قصيرة (إنجليزي)', 'Short message (English)'),
      text: `Do you know Tasanad? A Saudi system to run your business: POS, orders, inventory and accounting in one place.${priceEn ? ` Annual subscription from ${priceEn}.` : ''}\nSign up here: ${partner.link}`,
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader title={t('المكتبة التسويقية', 'Marketing library')} subtitle={t('مواد جاهزة تشاركها مع التجار. رابطك داخل كل رسالة.', 'Ready-made material to share with merchants. Your link is in every message.')} />

      <Card title={t('رسائل جاهزة', 'Ready messages')}>
        {plans.isError && <p className="mb-3 text-xs text-muted">{t('ما قدرنا نجيب الأسعار الحين، فالرسائل بدون سعر.', 'Prices could not be loaded right now, so the messages have no price.')}</p>}
        <div className="grid gap-4 lg:grid-cols-3">
          {messages.map((m) => (
            <div key={m.id} className="flex flex-col gap-3 rounded-xl border border-border p-4" data-testid={`message-${m.id}`}>
              <p className="text-sm font-bold">{m.title}</p>
              <p className="flex-1 whitespace-pre-line text-sm" dir={m.id.endsWith('-en') ? 'ltr' : 'rtl'}>
                {m.text}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <CopyButton text={m.text} />
                <a className="text-sm font-semibold underline" href={`https://wa.me/?text=${encodeURIComponent(m.text)}`} target="_blank" rel="noopener noreferrer">
                  {t('شاركها في واتساب', 'Share on WhatsApp')}
                </a>
              </div>
            </div>
          ))}
        </div>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={t('الشعار', 'Logo')}>
          <div className="flex flex-col items-start gap-4">
            <div className="rounded-xl border border-border bg-[#FAF8F4] p-6">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/brand/tasanad-logo.png" alt={t('شعار تسنّد', 'Tasanad logo')} className="h-16 w-auto" />
            </div>
            <a href="/brand/tasanad-logo.png" download="tasanad-logo.png" className="text-sm font-semibold underline" data-testid="logo-download">
              {t('نزّل الشعار (PNG)', 'Download the logo (PNG)')}
            </a>
            <p className="text-xs text-muted">{t('استخدم الشعار كما هو: بدون تعديل في الشكل أو الألوان أو النسب.', 'Use the logo as is: no changes to its shape, colours or proportions.')}</p>
          </div>
        </Card>
        <Card title={t('ألوان الهوية', 'Brand colours')}>
          <ul className="space-y-2">
            {COLORS.map((c) => (
              <li key={c.hex} className="flex items-center gap-3 text-sm">
                <span className="size-8 shrink-0 rounded-lg border border-border" style={{ backgroundColor: c.hex }} aria-hidden />
                <span className="flex-1">{locale === 'ar' ? c.ar : c.en}</span>
                <code className="num" dir="ltr">
                  {c.hex}
                </code>
                <CopyButton text={c.hex} />
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <Card title={t('قواعد الترويج', 'Promotion rules')}>
        <ul className="list-disc space-y-1.5 ps-5 text-sm">
          <li>{t('لا تَعِد بخصومات أو مزايا غير موجودة في صفحة الأسعار.', 'Do not promise discounts or features that are not on the pricing page.')}</li>
          <li>{t('لا تقول إن تسنّد «معتمد» من أي جهة رسمية.', 'Do not claim Tasanad is “approved” by any official body.')}</li>
          <li>{t('لا ترسل رسائل جماعية لأرقام ما تعرفها أو ما وافقت تستقبل منك.', 'Do not send bulk messages to numbers that did not agree to hear from you.')}</li>
          <li>{t('لا تتكلم باسم فريق تسنّد ولا تشتري إعلانات على اسم «تسنّد».', 'Do not speak on behalf of the Tasanad team or buy ads on the Tasanad name.')}</li>
          <li>{t('الإحالة الذاتية ما تنحسب، والمخالفة توقف الحساب.', 'Self-referrals do not count; violations suspend the account.')}</li>
        </ul>
      </Card>
    </div>
  );
}
