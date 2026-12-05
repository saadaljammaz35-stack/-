'use client';
import { FlaskConical, Database } from 'lucide-react';
import { useI18n } from '@/lib/localization/i18n';

/** Permanent data-mode banner. In demo mode it can never be dismissed. */
export function ModeBanner({ mode }: { mode: 'demo' | 'real' }) {
  const { t } = useI18n();
  if (mode === 'demo') {
    return (
      <div role="note" data-testid="demo-banner" className="flex items-center justify-center gap-2 bg-zill-gold px-4 py-1.5 text-center text-[13px] font-semibold text-zill-dark">
        <FlaskConical className="size-4 shrink-0" aria-hidden />
        {t('mode.demoBanner')}
      </div>
    );
  }
  return (
    <div role="note" data-testid="real-banner" className="flex items-center justify-center gap-2 bg-primary px-4 py-1.5 text-center text-[13px] font-medium text-primary-fg">
      <Database className="size-4 shrink-0" aria-hidden />
      {t('mode.realBanner')}
    </div>
  );
}
