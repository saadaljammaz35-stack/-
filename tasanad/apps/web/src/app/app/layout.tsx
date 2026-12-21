'use client';

import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useI18n, useLabel } from '@/i18n';
import { api } from '@/lib/api';
import { useMe, usePublicConfig, type Me } from '@/lib/session';
import { EXPENSE_PERMS, type AdvanceRow } from '@/lib/expenses';
import { PURCHASING_PERMS } from '@/lib/purchasing';
import { Shell, useLogout, type NavItem } from '@/components/shell';
import { Logo } from '@/components/brand';
import { Alert, Badge, ButtonLink, Card, ErrorState, Loading, Select, TestBadge } from '@/components/ui';

/** القائمة حسب الصلاحية. الخادم يتحقق من كل طلب؛ هذا فقط لإخفاء ما لا يخص المستخدم. */
const NAV: (NavItem & { perm?: string | string[]; statuses?: string[]; module?: string })[] = [
  { href: '/app', ar: 'الرئيسية', en: 'Home', exact: true, statuses: ['ACTIVE', 'GRACE'] },
  { href: '/app/onboarding', ar: 'تجهيز النظام', en: 'Setup', perm: 'settings.manage', statuses: ['ONBOARDING'] },
  { href: '/app/pos', ar: 'نقطة البيع', en: 'Point of sale', perm: 'pos.sell', statuses: ['ACTIVE', 'GRACE'] },
  { href: '/app/orders', ar: 'الطلبات', en: 'Orders', perm: 'orders.view', statuses: ['ACTIVE', 'GRACE'] },
  // المواعيد لأنواع الأنشطة اللي فيها حجوزات (صالون، حلاق، مغسلة سيارات…)
  { href: '/app/bookings', ar: 'الحجوزات', en: 'Bookings', perm: 'bookings.manage', statuses: ['ACTIVE', 'GRACE'], module: 'appointments' },
  { href: '/app/catalog', ar: 'المنتجات', en: 'Products', perm: 'catalog.view', statuses: ['ACTIVE', 'GRACE'] },
  { href: '/app/inventory', ar: 'المخزون', en: 'Inventory', perm: 'inventory.view', statuses: ['ACTIVE', 'GRACE'] },
  { href: '/app/purchasing', ar: 'المشتريات والموردون', en: 'Purchasing & suppliers', perm: [...PURCHASING_PERMS], statuses: ['ACTIVE', 'GRACE'] },
  { href: '/app/reports', ar: 'التقارير', en: 'Reports', perm: 'reports.sales', statuses: ['ACTIVE', 'GRACE'] },
  { href: '/app/accounting', ar: 'المحاسبة', en: 'Accounting', perm: 'accounting.view', statuses: ['ACTIVE', 'GRACE'] },
  { href: '/app/expenses', ar: 'المصروفات', en: 'Expenses', perm: [...EXPENSE_PERMS], statuses: ['ACTIVE', 'GRACE'] },
  { href: '/app/gift-cards', ar: 'بطاقات الهدايا', en: 'Gift cards', perm: ['giftcards.view', 'giftcards.manage'], statuses: ['ACTIVE', 'GRACE'] },
  { href: '/app/shifts', ar: 'الورديات', en: 'Shifts', perm: 'pos.shift_approve', statuses: ['ACTIVE', 'GRACE'] },
  { href: '/app/staff', ar: 'الموظفون', en: 'Staff', perm: 'staff.view', statuses: ['ACTIVE', 'GRACE'] },
  { href: '/app/devices', ar: 'الأجهزة والشاشات', en: 'Devices & screens', perm: 'devices.manage', statuses: ['ACTIVE', 'GRACE'] },
  { href: '/app/cameras', ar: 'الكاميرات', en: 'Cameras', perm: 'cameras.view', statuses: ['ACTIVE', 'GRACE'] },
  { href: '/app/billing', ar: 'الاشتراك', en: 'Subscription', perm: 'settings.manage', statuses: ['ACTIVE', 'GRACE', 'SUSPENDED'] },
];

function TenantPicker({ me }: { me: Me }) {
  const { t } = useI18n();
  const label = useLabel();
  const qc = useQueryClient();
  const logout = useLogout();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  async function pick(tenantId: string) {
    setBusy(tenantId);
    setError(null);
    try {
      await api('/auth/switch-tenant', { body: { tenantId } });
      await qc.invalidateQueries();
    } catch (e) {
      setError(e);
      setBusy(null);
    }
  }
  return (
    <div className="mx-auto max-w-lg px-4 py-16">
      <Logo />
      <h1 className="mt-8 text-2xl font-bold">{t('اختر المنشأة', 'Choose a business')}</h1>
      {me.memberships.length === 0 ? (
        <Card className="mt-6">
          <p className="text-sm">{t('ما عندك منشأة مرتبطة بحسابك للحين.', 'No business is linked to your account yet.')}</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <ButtonLink href="/pricing">{t('اشترك الحين', 'Subscribe now')}</ButtonLink>
            {me.user.platformRole && <ButtonLink href="/os" variant="secondary">TASANAD OS</ButtonLink>}
          </div>
        </Card>
      ) : (
        <div className="mt-6 space-y-3">
          {!!error && <ErrorState error={error} />}
          {me.memberships.map((m) => (
            <button
              key={m.tenantId}
              type="button"
              onClick={() => pick(m.tenantId)}
              disabled={!!busy}
              data-testid={`tenant-${m.slug}`}
              className="flex w-full items-center justify-between gap-3 rounded-2xl border border-border bg-surface p-4 text-start hover:border-primary disabled:opacity-60"
            >
              <span>
                <span className="block font-bold">{t(m.nameAr, m.nameEn ?? m.nameAr)}</span>
                <span className="text-xs text-muted">{label('tenantStatus', m.status)}</span>
              </span>
              {m.isDemo && <TestBadge>{t('بيانات تجريبية', 'Demo data')}</TestBadge>}
            </button>
          ))}
        </div>
      )}
      <div className="mt-8 flex flex-wrap gap-4 text-sm font-semibold">
        <Link href="/account?back=/app" className="underline" data-testid="account-link">
          {t('حسابي', 'My account')}
        </Link>
        <button type="button" onClick={logout} className="underline">
          {t('تسجيل الخروج', 'Log out')}
        </button>
      </div>
    </div>
  );
}

export default function MerchantLayout({ children }: { children: React.ReactNode }) {
  const { t } = useI18n();
  const label = useLabel();
  const me = useMe();
  const config = usePublicConfig();
  const router = useRouter();
  const path = usePathname();
  const qc = useQueryClient();

  useEffect(() => {
    if (me.data === null) router.replace(`/login?next=${encodeURIComponent(path)}`);
  }, [me.data, path, router]);

  const status = me.data?.active?.tenantStatus;
  // صاحب العهدة بدون صلاحيات المصروفات يحتاج صفحة المصروفات عشان يسجل صرفات عهدته
  const lacksExpensePerms = !EXPENSE_PERMS.some((p) => me.data?.active?.permissions.includes(p));
  const advances = useQuery<AdvanceRow[]>({
    queryKey: ['advances'],
    queryFn: () => api('/expenses/advances'),
    enabled: !!me.data?.active && lacksExpensePerms && (status === 'ACTIVE' || status === 'GRACE'),
    staleTime: 60_000,
  });
  useEffect(() => {
    if (status === 'ONBOARDING' && !path.startsWith('/app/onboarding')) router.replace('/app/onboarding');
    if (status === 'SUSPENDED' && !path.startsWith('/app/billing')) router.replace('/app/billing');
  }, [status, path, router]);

  if (me.isPending || me.data === null) return <div className="p-8"><Loading /></div>;
  if (me.isError) return <div className="p-8"><ErrorState error={me.error} onRetry={() => me.refetch()} /></div>;
  const data = me.data;
  if (!data.active) return <TenantPicker me={data} />;

  const perms = new Set(data.active.permissions);
  // perm مصفوفة = يكفي واحدة منها
  const current = data.memberships.find((m) => m.tenantId === data.activeTenantId);
  const modules = new Set(config.data?.businessTypes.find((b) => b.code === current?.businessType)?.modules ?? []);
  const holdsAdvance = lacksExpensePerms && !!advances.data?.some((a) => a.status === 'OPEN' && a.holderId === data.user.id);
  const nav = NAV.filter(
    (n) =>
      (!n.perm || [n.perm].flat().some((p) => perms.has(p)) || (holdsAdvance && n.href === '/app/expenses')) &&
      (!n.statuses || n.statuses.includes(data.active!.tenantStatus)) &&
      (!n.module || modules.has(n.module)),
  );

  async function switchTo(tenantId: string) {
    await api('/auth/switch-tenant', { body: { tenantId } });
    await qc.invalidateQueries();
    router.push('/app');
  }

  const headerExtra = (
    <div className="flex min-w-0 items-center gap-2">
      {data.memberships.length > 1 ? (
        <Select aria-label={t('المنشأة', 'Business')} className="h-9 max-w-56" value={data.activeTenantId ?? ''} onChange={(e) => switchTo(e.target.value)}>
          {data.memberships.map((m) => (
            <option key={m.tenantId} value={m.tenantId}>
              {t(m.nameAr, m.nameEn ?? m.nameAr)}
            </option>
          ))}
        </Select>
      ) : (
        <span className="truncate font-bold">{current ? t(current.nameAr, current.nameEn ?? current.nameAr) : ''}</span>
      )}
      {current?.isDemo && (
        <span className="shrink-0">
          <TestBadge>{t('تجريبي', 'Demo')}</TestBadge>
        </span>
      )}
      {/* الإخفاء على غلاف خارجي: صنف «hidden» على الشارة نفسها يتعارض مع «inline-flex» */}
      <span className="hidden shrink-0 sm:inline-flex">
        <Badge tone={status === 'ACTIVE' ? 'success' : status === 'GRACE' || status === 'ONBOARDING' ? 'warning' : 'danger'}>{label('tenantStatus', status)}</Badge>
      </span>
    </div>
  );

  const banner =
    status === 'GRACE' ? (
      <div className="px-4 pt-4 sm:px-6">
        <Alert tone="warning" title={t('اشتراكك انتهى وأنت في مهلة السماح', 'Your subscription ended — you are in the grace period')}>
          {t('جدد قبل نهاية المهلة عشان ما يتوقف النظام. ', 'Renew before the grace period ends to avoid suspension. ')}
          {perms.has('settings.manage') && (
            <Link href="/app/billing" className="font-bold underline">
              {t('جدد الحين', 'Renew now')}
            </Link>
          )}
        </Alert>
      </div>
    ) : status === 'SUSPENDED' ? (
      <div className="px-4 pt-4 sm:px-6">
        <Alert tone="danger" title={t('النظام موقوف لانتهاء الاشتراك', 'The system is suspended because the subscription ended')}>
          {t('بياناتك محفوظة. جدد اشتراكك ويرجع كل شي مثل ما كان.', 'Your data is safe. Renew and everything comes back as it was.')}
        </Alert>
      </div>
    ) : null;

  if ((status === 'SUSPENDED' || status === 'RETENTION_EXPIRED') && !perms.has('settings.manage')) {
    return (
      <div className="mx-auto max-w-md px-4 py-24 text-center">
        <h1 className="text-xl font-bold">{t('النظام موقوف حاليًا', 'The system is currently suspended')}</h1>
        <p className="mt-3 text-sm text-muted">{t('تواصل مع صاحب المنشأة لتجديد الاشتراك.', 'Please contact the business owner to renew.')}</p>
      </div>
    );
  }

  return (
    <Shell nav={nav} title={t('لوحة التاجر', 'Merchant')} headerExtra={headerExtra} banner={banner}>
      {children}
    </Shell>
  );
}
