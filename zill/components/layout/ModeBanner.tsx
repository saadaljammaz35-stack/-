'use client';
import { FlaskConical, Database } from 'lucide-react';
import { useI18n } from '@/lib/localization/i18n';
import { cx } from '@/components/ui/primitives';

/** Permanent data-mode notice under the navigation bar. In demo mode it can never be dismissed. */
export function ModeBanner({ mode, className }: { mode: 'demo' | 'real'; className?: string }) {
  const { t } = useI18n();
  const base = 'mx-auto flex w-fit max-w-full items-center justify-center gap-1.5 rounded-[1.125rem] px-3.5 py-1.5 text-center text-[12.5px] leading-snug';
  if (mode === 'demo') {
    return (
      <div role="note" data-testid="demo-banner" className={cx(base, 'bg-zill-gold font-semibold text-zill-dark', className)}>
        <FlaskConical className="size-3.5 shrink-0" aria-hidden />
        {t('mode.demoBanner')}
      </div>
    );
  }
  return (
    <div role="note" data-testid="real-banner" className={cx(base, 'bg-primary font-medium text-primary-fg', className)}>
      <Database className="size-3.5 shrink-0" aria-hidden />
      {t('mode.realBanner')}
    </div>
  );
}
