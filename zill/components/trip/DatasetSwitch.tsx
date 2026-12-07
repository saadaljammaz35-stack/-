'use client';
import { Check, Database, FlaskConical } from 'lucide-react';
import { useApp, usePlan } from '@/stores/app-store';
import { useI18n } from '@/lib/localization/i18n';
import { useDatasets } from '@/hooks/useData';
import { cx } from '@/components/ui/primitives';

/** Real Data Mode vs Research Demo Mode (an iOS grouped list with a checkmark). Switching clears the trip so the modes never mix. */
export function DatasetSwitch() {
  const { t, locale } = useI18n();
  const { data } = useDatasets();
  const datasetId = useApp((s) => s.datasetId);
  const setDataset = useApp((s) => s.setDataset);
  const setPlan = usePlan((s) => s.setPlan);
  // Real data first: it is what the app opens on.
  const list = [...(data?.datasets ?? [])].sort((a, b) => (a.mode === b.mode ? 0 : a.mode === 'real' ? -1 : 1));
  return (
    <div role="radiogroup" aria-label={t('mode.switch')} className="divide-y divide-line overflow-hidden rounded-[var(--radius-card)] bg-surface contrast-more:border contrast-more:border-line">
      {list.map((d) => {
        const active = d.id === datasetId;
        const demo = d.mode === 'demo';
        const Icon = demo ? FlaskConical : Database;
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
            className="pressable flex w-full items-center gap-3 px-4 py-3 text-start active:bg-fill"
          >
            <span className={cx('flex size-8 shrink-0 items-center justify-center rounded-[9px]', demo ? 'bg-zill-gold text-zill-dark' : 'bg-primary text-primary-fg')} aria-hidden>
              <Icon className="size-[18px]" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-medium text-fg">
                {t(demo ? 'mode.demo' : 'mode.real')} — {locale === 'en' ? d.name.en : d.name.ar}
              </span>
              <span className="mt-0.5 block text-[13px] leading-snug text-muted">{t(demo ? 'mode.demoDescription' : 'mode.realDescription')}</span>
            </span>
            <Check className={cx('size-5 shrink-0 text-tint', active ? 'opacity-100' : 'opacity-0')} strokeWidth={2.6} aria-hidden />
          </button>
        );
      })}
    </div>
  );
}
