'use client';
import Link from 'next/link';
import { BookOpen, Info, Scale, ShieldCheck, TriangleAlert } from 'lucide-react';
import { useI18n } from '@/lib/localization/i18n';
import { Card, CardTitle, PageHeader } from '@/components/ui/primitives';
import type { MessageKey } from '@/locales/ar';
import { DEVICE_BUILD } from '@/lib/client/api-transport';

export default function AboutPage() {
  const { t } = useI18n();
  const list = (keys: MessageKey[]) => (
    <ul className="list-disc space-y-1.5 ps-5 text-sm text-fg">
      {keys.map((k) => (
        <li key={k}>{t(k)}</li>
      ))}
    </ul>
  );
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <PageHeader title={t('about.title')} subtitle={t('about.intro')} icon={<Info className="size-6" />} />
      {DEVICE_BUILD ? (
        <Card data-testid="about-device-build">
          <p className="text-sm text-fg">{t('about.deviceBuild')}</p>
        </Card>
      ) : null}
      <Card>
        <CardTitle icon={<BookOpen className="size-5" />}>{t('about.howTitle')}</CardTitle>
        {list(['about.how1', 'about.how2', 'about.how3', 'about.how4'])}
      </Card>
      <Card>
        <CardTitle icon={<TriangleAlert className="size-5" />}>{t('about.limitsTitle')}</CardTitle>
        {list(['about.limit1', 'about.limit2', 'about.limit3', 'about.limit4', 'about.limit5'])}
      </Card>
      <Card id="sources" className="scroll-mt-24">
        <CardTitle icon={<Scale className="size-5" />}>{t('about.sourcesTitle')}</CardTitle>
        <p className="mb-2 text-sm text-muted">{t('about.sourcesBody')}</p>
        {list(['about.src.osm', DEVICE_BUILD ? 'about.src.openmeteo.device' : 'about.src.openmeteo', 'about.src.openfreemap', 'about.src.demo', 'about.src.none'])}
      </Card>
      <Card id="privacy" className="scroll-mt-24">
        <CardTitle icon={<ShieldCheck className="size-5" />}>{t('about.privacyTitle')}</CardTitle>
        {list(['about.privacy1', DEVICE_BUILD ? 'about.privacy2.device' : 'about.privacy2', 'about.privacy3'])}
      </Card>
      <Card id="licenses" className="scroll-mt-24">
        <CardTitle icon={<Scale className="size-5" />}>{t('about.licensesTitle')}</CardTitle>
        <p className="text-sm text-fg">{t('about.libs')}</p>
        <p className="mt-2 text-sm text-muted">{t('about.brand')}</p>
      </Card>
      <Card id="disclaimer" className="scroll-mt-24 border-zill-gold">
        <CardTitle icon={<TriangleAlert className="size-5" />}>{t('about.disclaimerTitle')}</CardTitle>
        <p className="text-sm text-fg">{t('about.disclaimer')}</p>
      </Card>
      <p className="text-sm text-muted">
        <Link href="/welcome" className="underline underline-offset-4 hover:text-fg">
          {t('about.welcome')}
        </Link>{' '}
        ·{' '}
        <Link href="/status" className="underline underline-offset-4 hover:text-fg">
          {t('statusPage.title')}
        </Link>
      </p>
    </div>
  );
}
