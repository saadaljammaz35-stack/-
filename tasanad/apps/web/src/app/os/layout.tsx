'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { useI18n } from '@/i18n';
import { useMe } from '@/lib/session';
import { Forbidden, Shell, type NavItem } from '@/components/shell';
import { Badge, ErrorState, Loading } from '@/components/ui';

const NAV: (NavItem & { perm: string })[] = [
  { href: '/os', ar: 'نظرة عامة', en: 'Overview', exact: true, perm: 'os.overview' },
  { href: '/os/onboarding', ar: 'طلبات التجهيز', en: 'Onboarding', perm: 'os.onboarding.manage' },
  { href: '/os/merchants', ar: 'التجار', en: 'Merchants', perm: 'os.merchants.view' },
  { href: '/os/pricing', ar: 'الأسعار', en: 'Pricing', perm: 'os.finance.view' },
  { href: '/os/finance', ar: 'الربحية والتكاليف', en: 'Profitability & costs', perm: 'os.finance.view' },
  { href: '/os/partners', ar: 'الشركاء', en: 'Partners', perm: 'os.partners.view' },
  { href: '/os/settings', ar: 'الإعدادات', en: 'Settings', perm: 'os.settings.manage' },
  { href: '/os/system', ar: 'الرسائل والسجل', en: 'Messages & audit', perm: 'os.system.view' },
];

/**
 * TASANAD OS — لوحة المؤسس وفريق تسنّد. لا تظهر لأي تاجر.
 * الخادم يرفض كل طلبات /api/os لمن ليس له دور منصة؛ هذا الحارس للعرض فقط.
 */
export default function OsLayout({ children }: { children: React.ReactNode }) {
  const { t } = useI18n();
  const me = useMe();
  const router = useRouter();
  const path = usePathname();
  useEffect(() => {
    if (me.data === null) router.replace(`/login?next=${encodeURIComponent(path)}`);
  }, [me.data, path, router]);

  if (me.isPending || me.data === null) return <div className="p-8"><Loading /></div>;
  if (me.isError) return <div className="p-8"><ErrorState error={me.error} onRetry={() => me.refetch()} /></div>;
  const perms = new Set(me.data.platformPermissions);
  if (perms.size === 0) return <Forbidden />;
  const nav = NAV.filter((n) => perms.has(n.perm));
  return (
    <Shell
      nav={nav}
      title="TASANAD OS"
      headerExtra={
        <span className="flex items-center gap-2">
          <span className="font-bold">TASANAD OS</span>
          <Badge tone="brand">{me.data.user.platformRole}</Badge>
        </span>
      }
    >
      {children}
    </Shell>
  );
}
