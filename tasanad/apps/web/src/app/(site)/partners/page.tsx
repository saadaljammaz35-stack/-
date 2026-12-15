'use client';

import { applyVat, percentOf } from '@tasanad/domain';
import { useI18n } from '@/i18n';
import { usePlans } from '@/lib/billing';
import { percentText, usePartnerProgram } from '@/lib/partners';
import { useMe } from '@/lib/session';
import { ProgramTerms } from '@/components/partners';
import { ButtonLink, Card, ErrorState, Loading, Money } from '@/components/ui';

/**
 * صفحة برنامج شركاء تسنّد العامة. الشروط والأمثلة تُقرأ من الخادم (إعدادات المؤسس وصفحة الأسعار)،
 * فأي تغيير في النسبة أو الأسعار يظهر هنا مباشرة بدون أرقام ثابتة في الواجهة.
 */
export default function PartnersPage() {
  const { t, number } = useI18n();
  const me = useMe();
  const program = usePartnerProgram();
  const plans = usePlans();

  if (program.isPending) return <div className="mx-auto max-w-6xl px-4 py-12"><Loading /></div>;
  if (program.isError) return <div className="mx-auto max-w-6xl px-4 py-12"><ErrorState error={program.error} onRetry={() => program.refetch()} /></div>;
  const p = program.data;
  const loggedIn = !!me.data;
  const staff = !!me.data?.user.platformRole;

  const vat = plans.data?.vat;
  // العمولة على المبلغ قبل الضريبة: في وضع «شامل الضريبة» نستبعد حصة الضريبة من السعر المعلن
  const net = (price: number) => (vat?.mode === 'INCLUSIVE' ? price - applyVat(price, vat).vat : price);

  return (
    <div className="mx-auto max-w-6xl px-4 py-12">
      <section className="max-w-3xl">
        <p className="text-sm font-bold text-accent-text">{t('شركاء تسنّد', 'Tasanad Partners')}</p>
        <h1 className="mt-2 text-3xl font-bold sm:text-4xl">
          {t(`عرّف التجار على تسنّد، ولك ${percentText(p.rateBp, 'ar')} من اشتراكاتهم لمدة ${number(p.durationMonths)} شهر`, `Introduce merchants to Tasanad and earn ${percentText(p.rateBp, 'en')} of their subscriptions for ${number(p.durationMonths)} months`)}
        </h1>
        <p className="mt-4 text-muted">
          {t(
            'برنامج للمحاسبين والمستشارين وأصحاب الخبرة في المطاعم والمتاجر: تشارك رابطك أو كودك، وكل تاجر يشترك عن طريقك تاخذ عمولة على اللي يدفعه فعليًا.',
            'For accountants, consultants and anyone who knows restaurants and shops: share your link or code, and earn commission on what every merchant you refer actually pays.',
          )}
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          {staff ? (
            <p className="text-sm text-muted">{t('فريق تسنّد ما ينضم للبرنامج (تعارض مصالح).', 'Tasanad team members cannot join (conflict of interest).')}</p>
          ) : loggedIn ? (
            <ButtonLink href="/partner" size="lg" data-testid="partners-cta">
              {t('ادخل بوابة الشركاء', 'Open the partner portal')}
            </ButtonLink>
          ) : (
            <>
              <ButtonLink href={`/signup?next=${encodeURIComponent('/partner')}`} size="lg" data-testid="partners-cta">
                {t('سجّل وانضم', 'Sign up and join')}
              </ButtonLink>
              <ButtonLink href={`/login?next=${encodeURIComponent('/partner')}`} size="lg" variant="secondary">
                {t('عندي حساب', 'I have an account')}
              </ButtonLink>
            </>
          )}
        </div>
      </section>

      <section className="mt-14 grid gap-4 md:grid-cols-3" aria-label={t('كيف يشتغل', 'How it works')}>
        {[
          [t('١. انضم', '1. Join'), t('سجّل حسابك ووثّق جوالك، وخذ رابطك وكودك الخاص من بوابة الشركاء.', 'Create an account, verify your phone and get your link and code from the partner portal.')],
          [t('٢. شارك', '2. Share'), t('أرسل رابطك للتاجر، أو خلّه يكتب كودك وقت التسجيل. المكتبة التسويقية فيها رسائل جاهزة.', 'Send your link to the merchant or have them type your code at sign-up. The marketing library has ready messages.')],
          [t('٣. اربح', '3. Earn'), t('لما يدفع التاجر اشتراكه تنحسب عمولتك، وبعد فترة الانتظار تطلب سحبها لحسابك البنكي.', 'When the merchant pays, your commission is recorded; after the holding period you request it to your bank account.')],
        ].map(([title, body]) => (
          <Card key={title}>
            <h2 className="text-lg font-bold">{title}</h2>
            <p className="mt-2 text-sm text-muted">{body}</p>
          </Card>
        ))}
      </section>

      <section className="mt-14">
        <h2 className="text-2xl font-bold">{t('كم تربح؟', 'How much can you earn?')}</h2>
        <p className="mt-2 text-sm text-muted">
          {t(
            `مثال لتاجر واحد بفرع واحد في السنة الأولى، بأسعار اليوم. العمولة ${percentText(p.rateBp, 'ar')} على المبلغ قبل الضريبة${p.includeOneTimeFees ? '' : '، بدون الرسوم لمرة وحدة'}.`,
            `Example for one merchant with one branch in the first year, at today's prices. Commission is ${percentText(p.rateBp, 'en')} of the amount before VAT${p.includeOneTimeFees ? '' : ', excluding one-time fees'}.`,
          )}
        </p>
        {plans.isPending ? (
          <Loading />
        ) : plans.isError ? (
          <ErrorState error={plans.error} onRetry={() => plans.refetch()} />
        ) : (
          <div className="mt-6 grid gap-4 md:grid-cols-3" data-testid="partner-examples">
            {plans.data.plans.map((plan) => (
              <Card key={plan.code}>
                <p className="text-sm font-semibold text-muted">{t(`باقة ${plan.nameAr}`, `${plan.nameEn} plan`)}</p>
                <p className="mt-1 text-sm">
                  <Money value={plan.annualPrice} compact /> {t('بالسنة', 'a year')}
                </p>
                <p className="mt-4 text-xs text-muted">{t('عمولتك', 'Your commission')}</p>
                <p className="text-2xl font-bold" data-testid={`partner-example-${plan.code}`}>
                  <Money value={percentOf(net(plan.annualPrice), p.rateBp)} />
                </p>
              </Card>
            ))}
          </div>
        )}
      </section>

      <section id="terms" className="mt-14 scroll-mt-20">
        <h2 className="text-2xl font-bold">{t('شروط البرنامج', 'Programme terms')}</h2>
        <Card className="mt-4">
          <ProgramTerms program={p} />
          <ul className="mt-3 list-disc space-y-1.5 ps-5 text-sm">
            <li>{t('تسنّد تقدر تعدّل النسبة أو المدة للإحالات الجديدة، والإحالة المؤهلة تحتفظ بشروطها وقت تأهلها.', 'Tasanad may change the rate or duration for new referrals; a qualified referral keeps the terms it qualified with.')}</li>
            <li>{t('ممنوع الرسائل المزعجة والادعاءات غير الصحيحة، والمخالفة توقف الحساب.', 'Spam and false claims are not allowed; violations suspend the account.')}</li>
            <li>{t('فريق تسنّد وموظفوها ما ينضمون للبرنامج.', 'Tasanad staff cannot join the programme.')}</li>
          </ul>
        </Card>
      </section>
    </div>
  );
}
