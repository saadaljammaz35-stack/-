'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { useI18n } from '@/i18n';
import { api } from '@/lib/api';
import { Loading } from '@/components/ui';

function safeDecode(v: string): string {
  try {
    return decodeURIComponent(v);
  } catch {
    return v;
  }
}

/**
 * رابط الشريك: /r/CODE. الخادم يسجّل الزيارة ويضع كوكي إحالة HttpOnly (آخر نقرة، ٦٠ يوم)،
 * ثم ننقل الزائر للصفحة الرئيسية. الطلب من المتصفح بترويسة x-requested-with، فما يقدر موقع ثاني
 * يزرع كوكي إحالة في متصفح أحد بصورة أو رابط مخفي.
 */
export default function ReferralLanding() {
  const { code } = useParams<{ code: string }>();
  const router = useRouter();
  const { t } = useI18n();
  useEffect(() => {
    let cancelled = false;
    api('/partners/visits', { body: { code: safeDecode(code ?? '').slice(0, 40) } })
      .catch(() => null)
      .finally(() => {
        if (!cancelled) router.replace('/');
      });
    return () => {
      cancelled = true;
    };
  }, [code, router]);
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 p-8">
      <Loading label={t('لحظة…', 'One moment…')} />
      <Link href="/" className="text-sm font-semibold underline">
        {t('إلى تسنّد', 'Go to Tasanad')}
      </Link>
    </main>
  );
}
