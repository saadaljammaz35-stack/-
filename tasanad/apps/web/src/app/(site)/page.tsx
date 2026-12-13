'use client';

import { motion } from 'motion/react';
import { useI18n } from '@/i18n';
import { Badge, ButtonLink, Card } from '@/components/ui';

/**
 * الصفحة الرئيسية. لا أرقام ولا آراء عملاء ولا شعارات جهات: كل ميزة معروضة إما مبنية فعلًا
 * أو موسومة بوضوح «قريبًا» بدون أي زر.
 */
const AVAILABLE: [string, string, string, string][] = [
  ['نقطة بيع تشتغل حتى لو انقطع النت', 'POS that keeps selling offline', 'تبيع وتسجل الطلبات، وإذا رجع الاتصال تتزامن بدون تكرار ولا ضياع.', 'Sales queue on the device and sync once back online, without duplicates or loss.'],
  ['طلبات المتجر والاستلام بالسيارة', 'Online orders & car pickup', 'متجر إلكتروني باسمك، والعميل يتابع طلبه ويبلغك إذا وصل.', 'A storefront under your name; customers track their order and tell you when they arrive.'],
  ['شاشة المطبخ وشاشة الاستلام', 'Kitchen & pickup displays', 'الطلب يوصل المطبخ لحظيًا، وينادى العميل برقم طلبه.', 'Orders reach the kitchen instantly and customers are called by number.'],
  ['المخزون والوصفات', 'Inventory & recipes', 'كل بيع يخصم مكوناته مرة وحدة، وتشوف كم كوب تقدر تسوي من المخزون الحالي.', 'Each sale deducts its ingredients exactly once; see how many you can still make.'],
  ['محاسبة بقيد مزدوج', 'Double-entry accounting', 'قيود تلقائية لكل بيع ومرتجع، ميزان مراجعة وقائمة دخل.', 'Automatic journal entries, trial balance and income statement.'],
  ['ورديات الكاشير', 'Cashier shifts', 'فتح وإغلاق الصندوق ومعرفة الفرق بين المتوقع والفعلي.', 'Open and close the drawer and see expected vs counted cash.'],
];

const SOON: [string, string][] = [
  ['الولاء وبطاقات الهدايا', 'Loyalty & gift cards'],
  ['الحجوزات للصالونات والخدمات', 'Bookings for salons & services'],
  ['اشتراكات العملاء', 'Customer subscriptions'],
  ['تطبيق باسمك على المتاجر', 'Your own branded app'],
  ['كاميرات ذكية بدون تسجيل فيديو', 'Privacy-first smart cameras'],
  ['التسويق والرسائل', 'Marketing & messaging'],
];

const STEPS: [string, string, string, string][] = [
  ['اختر باقتك وادفع', 'Choose a plan and pay', 'الاشتراك سنوي، والسعر يتحسب عندنا في الخادم قدامك.', 'Annual plans, priced on our server in front of you.'],
  ['أرسل بياناتك', 'Send your details', 'اسم النشاط، الفروع، وملف المنتجات. نوريك أي خطأ قبل لا ندخل شي.', 'Business name, branches and products file. We show every error before importing.'],
  ['نجهّز نظامك', 'We set everything up', 'فريق تسنّد يجهز كل شي خلال ١ إلى ٥ أيام عمل، وتتابع التقدم لحظة بلحظة.', 'Our team configures everything in 1–5 business days; follow real progress.'],
  ['نسلّمك وتبدأ سنتك', 'Delivery — your year starts', 'سنة الاشتراك تبدأ من يوم التسليم، مو من يوم الدفع.', 'Your subscription year starts on delivery day, not payment day.'],
];

export default function Home() {
  const { t } = useI18n();
  return (
    <div>
      <section className="mx-auto max-w-6xl px-4 pt-16 pb-12 sm:pt-24">
        <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }} className="max-w-3xl">
          <Badge tone="brand">{t('نظام سعودي لإدارة نشاطك', 'A Saudi business operating system')}</Badge>
          <h1 className="mt-5 text-4xl leading-tight font-bold tracking-tight sm:text-6xl">{t('تجارتك لها سند.', 'Your business has backing.')}</h1>
          <p className="mt-5 max-w-2xl text-lg leading-8 text-muted">
            {t(
              'نقطة بيع، طلبات، مخزون، ومحاسبة في نظام واحد. تدفع، ترسل بياناتك، وفريقنا يجهز لك كل شي ويسلمك نظام جاهز تبيع فيه من أول يوم.',
              'POS, orders, inventory and accounting in one system. Pay, send your details, and our team hands you a ready-to-sell setup.',
            )}
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <ButtonLink href="/pricing" size="lg">
              {t('شوف الأسعار', 'See pricing')}
            </ButtonLink>
            <ButtonLink href="/signup" size="lg" variant="secondary">
              {t('أنشئ حسابك', 'Create your account')}
            </ButtonLink>
          </div>
        </motion.div>
      </section>

      <section className="mx-auto max-w-6xl px-4 py-10" aria-labelledby="features">
        <h2 id="features" className="text-2xl font-bold">
          {t('اللي تقدر تستخدمه اليوم', 'Available today')}
        </h2>
        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {AVAILABLE.map(([ar, en, dAr, dEn]) => (
            <Card key={en}>
              <h3 className="font-bold">{t(ar, en)}</h3>
              <p className="mt-2 text-sm leading-6 text-muted">{t(dAr, dEn)}</p>
            </Card>
          ))}
        </div>
        <h3 className="mt-10 text-lg font-bold">{t('قريبًا', 'Coming soon')}</h3>
        <ul className="mt-4 flex flex-wrap gap-2">
          {SOON.map(([ar, en]) => (
            <li key={en}>
              <Badge>
                {t(ar, en)} · {t('قريبًا', 'soon')}
              </Badge>
            </li>
          ))}
        </ul>
      </section>

      <section id="how" className="mx-auto max-w-6xl scroll-mt-20 px-4 py-10" aria-labelledby="how-title">
        <h2 id="how-title" className="text-2xl font-bold">
          {t('كيف نشتغل', 'How it works')}
        </h2>
        <ol className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {STEPS.map(([ar, en, dAr, dEn], i) => (
            <li key={en} className="rounded-2xl border border-border bg-surface p-5">
              <span className="num inline-flex size-8 items-center justify-center rounded-full bg-primary text-sm font-bold text-on-primary">{i + 1}</span>
              <h3 className="mt-3 font-bold">{t(ar, en)}</h3>
              <p className="mt-2 text-sm leading-6 text-muted">{t(dAr, dEn)}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="mx-auto max-w-6xl px-4 py-10">
        <div className="rounded-3xl bg-primary px-6 py-10 text-on-primary sm:px-10">
          <h2 className="text-2xl font-bold">{t('وضوح في الرسوم', 'Clear fees')}</h2>
          <ul className="mt-4 space-y-2 text-sm leading-7 opacity-95">
            <li>{t('• ريال واحد فقط على كل طلب أونلاين مدفوع إلكترونيًا.', '• SAR 1 only per online order paid electronically.')}</li>
            <li>{t('• مبيعات نقطة البيع والدفع عند الاستلام: بدون عمولة.', '• POS sales and pay-at-pickup: no commission.')}</li>
            <li>{t('• ما عندنا توصيل، ولا نأخذ نسبة من مبيعاتك.', '• We do not run delivery and take no percentage of your sales.')}</li>
          </ul>
          <div className="mt-6">
            <ButtonLink href="/pricing" variant="accent">
              {t('احسب اشتراكك', 'Calculate your plan')}
            </ButtonLink>
          </div>
        </div>
      </section>
    </div>
  );
}
