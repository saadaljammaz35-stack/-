'use client';
import Link from 'next/link';
import { Accessibility, Check, Clock, Footprints, Navigation, Sun, Umbrella } from 'lucide-react';
import type { Route } from '@/types/domain';
import { useI18n } from '@/lib/localization/i18n';
import type { MessageKey } from '@/locales/ar';
import { Badge, Button, cx } from '@/components/ui/primitives';
import { ExposureBar } from './ExposureBar';

export function roleLabelKey(r: Route['roles'][number]): MessageKey {
  return `routes.role.${r}` as MessageKey;
}

export function RouteCard({ name, route, fastest, recommended, selected, onSelect }: { name: string; route: Route; fastest: Route | null; recommended: boolean; selected: boolean; onSelect: () => void }) {
  const { t, f } = useI18n();
  const m = route.metrics;
  const extra = fastest ? m.totalWalkingTimeSeconds - fastest.metrics.totalWalkingTimeSeconds : 0;
  const hasUnknown = m.unknownSeconds > 0;
  const titleId = `route-${route.id}-title`;
  return (
    <article
      aria-labelledby={titleId}
      className={cx('rounded-[var(--radius-card)] border-2 bg-surface p-4 transition-colors md:p-5', selected ? 'border-tint' : 'border-transparent contrast-more:border-line')}
      data-testid="route-card"
      data-route-id={route.id}
      data-recommended={recommended ? 'true' : 'false'}
    >
      <header className="mb-3 flex flex-wrap items-center gap-2">
        <h3 id={titleId} className="text-[17px] font-semibold text-fg">
          {name}
        </h3>
        {recommended ? (
          <Badge tone="gold" icon={<Check className="size-3" aria-hidden />}>
            {t('routes.recommended')}
          </Badge>
        ) : null}
        {!route.withinTimeLimit ? <Badge tone="warning">{t('routes.overLimit')}</Badge> : null}
      </header>

      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div className="rounded-xl bg-surface-2 px-2.5 py-2">
          <dt className="flex items-center gap-1 text-xs text-muted">
            <Clock className="size-3.5" aria-hidden />
            {t('routes.walkingTime')}
          </dt>
          <dd className="font-bold text-fg">{f.durationPrecise(m.totalWalkingTimeSeconds)}</dd>
          {fastest && route.id !== fastest.id ? (
            <dd className="text-[11px] text-muted">
              {extra >= 0 ? '+' : '−'}
              {f.durationPrecise(Math.abs(extra))}
            </dd>
          ) : null}
        </div>
        <div className="rounded-xl bg-surface-2 px-2.5 py-2">
          <dt className="flex items-center gap-1 text-xs text-muted">
            <Footprints className="size-3.5" aria-hidden />
            {t('routes.distance')}
          </dt>
          <dd className="font-bold text-fg">{f.distance(m.totalDistanceMeters)}</dd>
        </div>
        <div className="rounded-xl bg-surface-2 px-2.5 py-2">
          <dt className="flex items-center gap-1 text-xs text-muted">
            <Sun className="size-3.5 text-sun" aria-hidden />
            {t('routes.directSun')}
          </dt>
          <dd className="font-bold text-sun" data-testid="route-direct-sun">
            {f.durationPrecise(m.directSunSeconds)}
          </dd>
          {hasUnknown ? (
            <dd className="text-[11px] text-muted">
              {t('routes.range')}: {f.durationPrecise(m.directSunSecondsRange[0])}–{f.durationPrecise(m.directSunSecondsRange[1])}
            </dd>
          ) : null}
        </div>
        <div className="rounded-xl bg-surface-2 px-2.5 py-2">
          <dt className="flex items-center gap-1 text-xs text-muted">
            <Umbrella className="size-3.5 text-shade" aria-hidden />
            {t('routes.shaded')}
          </dt>
          <dd className="font-bold text-shade">{f.durationPrecise(m.shadedSeconds)}</dd>
        </div>
      </dl>

      <div className="mt-3">
        <ExposureBar segments={route.segments} />
      </div>

      <dl className="mt-3 grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-2">
        <div className="flex justify-between gap-2">
          <dt className="text-muted">{t('routes.longestSun')}</dt>
          <dd className="font-medium text-fg">{f.durationPrecise(m.longestContinuousSunSeconds)}</dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt className="text-muted">{t('routes.dataCoverage')}</dt>
          <dd className="font-medium text-fg">{f.pct(m.dataCoverageRatio)}</dd>
        </div>
        {hasUnknown ? (
          <div className="flex justify-between gap-2">
            <dt className="text-muted">{t('routes.unknown')}</dt>
            <dd className="font-medium text-fg">{f.durationPrecise(m.unknownSeconds)}</dd>
          </div>
        ) : null}
        {m.nightSeconds > 0 ? (
          <div className="flex justify-between gap-2">
            <dt className="text-muted">{t('routes.night')}</dt>
            <dd className="font-medium text-fg">{f.durationPrecise(m.nightSeconds)}</dd>
          </div>
        ) : null}
        <div className="flex justify-between gap-2">
          <dt className="text-muted">{t('routes.estimatedExposure')}</dt>
          <dd className="font-medium text-fg">{m.estimatedSolarExposureKJPerSquareMeter !== null ? `${f.num(m.estimatedSolarExposureKJPerSquareMeter, 1)} ${t('unit.kjm2')}` : t('common.notAvailable')}</dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt className="text-muted">{t('routes.arrival')}</dt>
          <dd className="font-medium text-fg ltr-nums">{f.time(m.arrivalIso)}</dd>
        </div>
        {route.accessibility.stepsCount > 0 ? (
          <div className="flex justify-between gap-2">
            <dt className="text-muted">{t('routes.steps')}</dt>
            <dd className="font-medium text-fg">{f.num(route.accessibility.stepsCount)}</dd>
          </div>
        ) : null}
        {route.accessibility.wheelchairUnknownMeters > 0 ? (
          <div className="flex justify-between gap-2">
            <dt className="flex items-center gap-1 text-muted">
              <Accessibility className="size-3.5" aria-hidden />
              {t('routes.wheelchairUnknown')}
            </dt>
            <dd className="font-medium text-fg">{f.distance(route.accessibility.wheelchairUnknownMeters)}</dd>
          </div>
        ) : null}
        {route.restStop ? (
          <div className="flex justify-between gap-2 sm:col-span-2">
            <dt className="text-muted">{t('routes.restStop')}</dt>
            <dd className="font-medium text-fg">{route.restStop.nameAr ?? route.restStop.name}</dd>
          </div>
        ) : null}
      </dl>

      <div className="mt-4 flex flex-wrap gap-2">
        <Button variant={selected ? 'secondary' : 'primary'} size="sm" onClick={onSelect} aria-pressed={selected} data-testid="select-route">
          {selected ? t('routes.selected') : t('routes.select')}
        </Button>
        {selected ? (
          <Link href="/navigate" className="pressable inline-flex h-9 items-center gap-1.5 rounded-full bg-primary px-4 text-sm font-semibold text-primary-fg" data-testid="start-navigation">
            <Navigation className="size-4" aria-hidden />
            {t('routes.start')}
          </Link>
        ) : null}
      </div>
    </article>
  );
}
