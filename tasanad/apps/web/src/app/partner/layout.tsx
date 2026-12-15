'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { useI18n } from '@/i18n';
import { useMe } from '@/lib/session';
import { usePartnerMe } from '@/lib/partners';
import { Shell, type NavItem } from '@/components/shell';
import { ErrorState, Loading } from '@/components/ui';

const NAV: NavItem[] = [
  { href: '/partner', ar: 'نظرة عامة', en: 'Overview', exact: true },
  { href: '/partner/referrals', ar: 'الإحالات', en: 'Referrals' },
  { href: '/partner/payouts', ar: 'السحب والحساب البنكي', en: 'Payouts & bank account' },
  { href: '/partner/activity', ar: 'سجل العمليات', en: 'Activity log' },
  { href: '/partner/library', ar: 'المكتبة التسويقية', en: 'Marketing library' },
];

/** بوابة شركاء تسنّد. أي مستخدم موثّق يقدر ينضم؛ الخادم يتحقق من كل شيء، وهذا الحارس للعرض فقط. */
export default function PartnerLayout({ children }: { children: React.ReactNode }) {
  const { t } = useI18n();
  const me = useMe();
  const router = useRouter();
  const path = usePathname();
  const pm = usePartnerMe(!!me.data);
  useEffect(() => {
    if (me.data === null) router.replace(`/login?next=${encodeURIComponent(path)}`);
  }, [me.data, path, router]);

  if (me.isPending || me.data === null) return <div className="p-8"><Loading /></div>;
  if (me.isError) return <div className="p-8"><ErrorState error={me.error} onRetry={() => me.refetch()} /></div>;
  const joined = !!pm.data?.partner;
  const nav: NavItem[] = joined ? [...NAV] : [NAV[0]!];
  if (me.data.memberships.length > 0) nav.push({ href: '/app', ar: 'لوحة نشاطي', en: 'My business' });
  return (
    <Shell nav={nav} title={t('شركاء تسنّد', 'Tasanad Partners')} headerExtra={<span className="font-bold">{t('شركاء تسنّد', 'Tasanad Partners')}</span>}>
      {children}
    </Shell>
  );
}
