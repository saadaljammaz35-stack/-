'use client';

import { useI18n } from '@/i18n';
import { Alert, Card } from '@/components/ui';

/** ملخص السياسات المعتمدة في النظام. النص القانوني النهائي بانتظار مراجعة قانونية. */
const SECTIONS: { ar: string; en: string; items: [string, string][] }[] = [
  {
    ar: 'الاشتراك',
    en: 'Subscription',
    items: [
      ['الاشتراك سنوي فقط، ويبدأ من يوم تسليم النظام لك، مو من يوم الدفع.', 'Subscriptions are annual and start on the day we deliver your system, not the payment date.'],
      ['بعد انتهاء السنة لك مهلة ١٥ يوم تجدد فيها والنظام شغال.', 'After the year ends you have a 15-day grace period with full access.'],
      ['بعد المهلة يتوقف النظام، وتبقى بياناتك محفوظة ٩٠ يوم تقدر تصدّرها أو تجدد وترجع كل شي مثل ما كان.', 'Then the system is suspended; your data is kept for 90 days for export or restore on renewal.'],
      ['قبل حذف أي بيانات نرسل لك تنبيهات، ونتحقق من أي التزام نظامي يمنع الحذف.', 'Before any deletion we notify you and check for legal retention obligations.'],
    ],
  },
  {
    ar: 'الرسوم والعمولة',
    en: 'Fees and commission',
    items: [
      ['ريال واحد على كل طلب أونلاين مدفوع إلكترونيًا، ولا تتكرر على نفس الطلب.', 'SAR 1 per online order paid electronically, never charged twice for the same order.'],
      ['مبيعات نقطة البيع والطلبات المدفوعة عند الاستلام بدون عمولة.', 'No commission on POS sales or pay-at-pickup orders.'],
    ],
  },
  {
    ar: 'الدفع والبيانات',
    en: 'Payments and data',
    items: [
      ['ما نخزن رقم البطاقة كامل ولا رمز التحقق. الدفع يتم عند مزود الدفع.', 'We never store full card numbers or CVV. Payment happens at the payment provider.'],
      ['بيانات كل منشأة معزولة عن غيرها على مستوى قاعدة البيانات.', 'Each business’s data is isolated at the database level.'],
    ],
  },
  {
    ar: 'الكاميرات (عند إطلاقها)',
    en: 'Cameras (when launched)',
    items: [
      ['ما نخزن فيديو، وما نستخدم التعرف على الوجه أو أي بصمة حيوية، وما نتتبع هوية أي شخص.', 'No stored video, no face recognition or biometrics, and no identity tracking.'],
      ['إذا الكاميرا غير متصلة نعرض حالتها فقط بدون أرقام مخترعة.', 'If a camera is offline we show its status only, never made-up numbers.'],
    ],
  },
];

export default function Policies() {
  const { t } = useI18n();
  return (
    <div className="mx-auto max-w-3xl px-4 py-12">
      <h1 className="text-3xl font-bold">{t('ملخص السياسات', 'Policy summary')}</h1>
      <div className="mt-4">
        <Alert tone="warning">
          {t(
            'هذا ملخص لطريقة عمل النظام. الشروط والأحكام وسياسة الخصوصية بصيغتها القانونية النهائية بانتظار مراجعة محامٍ قبل الإطلاق.',
            'This summarises how the system works. The final legal terms and privacy policy are pending legal review before launch.',
          )}
        </Alert>
      </div>
      <div className="mt-8 space-y-4">
        {SECTIONS.map((s) => (
          <Card key={s.en} title={t(s.ar, s.en)}>
            <ul className="list-disc space-y-2 ps-5 text-sm leading-7">
              {s.items.map(([ar, en]) => (
                <li key={en}>{t(ar, en)}</li>
              ))}
            </ul>
          </Card>
        ))}
      </div>
    </div>
  );
}
