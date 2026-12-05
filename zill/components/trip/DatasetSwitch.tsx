'use client';
import { Database, FlaskConical } from 'lucide-react';
import { useApp, usePlan } from '@/stores/app-store';
import { useI18n } from '@/lib/localization/i18n';
import { useDatasets } from '@/hooks/useData';
import { cx } from '@/components/ui/primitives';

/** Real Data Mode vs Research Demo Mode. Switching clears the trip so the modes never mix. */
export function DatasetSwitch() {
  const { t, locale } = useI18n();
  const { data } = useDatasets();
  const datasetId = useApp((s) => s.datasetId);
  const setDataset = useApp((s) => s.setDataset);
  const setPlan = usePlan((s) => s.setPlan);
  const list = data?.datasets ?? [];
  return (
    <div role="radiogroup" aria-label={t('mode.switch')} className="grid gap-2 sm:grid-cols-2">
      {list.map((d) => {
        const active = d.id === datasetId;
        const Icon = d.mode === 'demo' ? FlaskConical : Database;
        return (
          <button
            key={d.id}
            type="button"
            role="radio"
            aria-checked={active}
            data-testid={`dataset-${d.mode}`}
            onClick={() => {
              if (active) return;
              setDataset(d.id);
              setPlan(null, null);
            }}
            className={cx('flex items-start gap-3 rounded-xl border p-3 text-start transition', active ? 'border-primary bg-primary/5 ring-2 ring-primary/30' : 'border-line bg-surface hover:border-zill-gold')}
          >
            <Icon className={cx('mt-0.5 size-5 shrink-0', d.mode === 'demo' ? 'text-accent' : 'text-primary dark:text-zill-success')} aria-hidden />
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-fg">
                {t(d.mode === 'demo' ? 'mode.demo' : 'mode.real')} — {locale === 'en' ? d.name.en : d.name.ar}
              </span>
              <span className="mt-0.5 block text-xs text-muted">{t(d.mode === 'demo' ? 'mode.demoDescription' : 'mode.realDescription')}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
