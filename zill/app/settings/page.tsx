'use client';
import { useId } from 'react';
import { Accessibility, Check, Database, Footprints, Palette, RotateCcw, Route as RouteIcon, Settings, ShieldCheck, Sofa } from 'lucide-react';
import { useApp, usePlan } from '@/stores/app-store';
import { useI18n } from '@/lib/localization/i18n';
import { WALKING_SPEEDS_MPS, MAX_WALKING_SPEED_MPS, MIN_WALKING_SPEED_MPS } from '@/lib/constants/engine';
import { SUPPORTED_LOCALES, type Locale } from '@/locales/ar-najdi';
import { DatasetSwitch } from '@/components/trip/DatasetSwitch';
import { Button, Card, CardTitle, PageHeader, Segmented, Spinner, Switch, cx, inputClass } from '@/components/ui/primitives';
import type { RouteMode, WalkingSpeedPreset } from '@/types/domain';
import type { MessageKey } from '@/locales/ar';
import { DEVICE_BUILD } from '@/lib/client/api-transport';

const MODES: RouteMode[] = ['adaptive', 'shade', 'fastest', 'shortest'];

export default function SettingsPage() {
  const { t, f } = useI18n();
  const hydrated = useApp((s) => s.hydrated);
  const p = useApp((s) => s.preferences);
  const set = useApp((s) => s.setPreferences);
  const reset = useApp((s) => s.resetPreferences);
  const locale = useApp((s) => s.locale);
  const setLocale = useApp((s) => s.setLocale);
  const theme = useApp((s) => s.theme);
  const setTheme = useApp((s) => s.setTheme);
  const clearPlan = usePlan((s) => s.setPlan);
  const speedId = useId();
  const limitId = useId();
  const restId = useId();

  if (!hydrated) return <Spinner label={t('common.loading')} />;

  const setSpeedPreset = (v: WalkingSpeedPreset) => set({ walkingSpeedPreset: v, walkingSpeedMetersPerSecond: v === 'custom' ? p.walkingSpeedMetersPerSecond : WALKING_SPEEDS_MPS[v] });
  // Preferences changed → cached plan is no longer valid for them (the routes page re-plans by key anyway).
  const change = <T,>(fn: (v: T) => void) => (v: T) => {
    fn(v);
    clearPlan(null, null);
  };

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title={t('settings.title')} subtitle={t('settings.saved')} icon={<Settings className="size-6" />} actions={<Button variant="ghost" size="sm" onClick={change(() => reset())}><RotateCcw className="size-4" aria-hidden />{t('settings.reset')}</Button>} />
      <div className="space-y-5">
        <Card>
          <CardTitle icon={<RouteIcon className="size-5" />}>{t('settings.routeMode')}</CardTitle>
          <div role="radiogroup" aria-label={t('settings.routeMode')} className="-mx-4 divide-y divide-line border-y border-line md:-mx-5">
            {MODES.map((m) => {
              const on = p.routeMode === m;
              return (
                <button
                  key={m}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={change(() => set({ routeMode: m }))}
                  data-testid={`mode-${m}`}
                  className="pressable flex w-full items-center gap-3 px-4 py-3 text-start active:bg-fill md:px-5"
                >
                  <span className="min-w-0 flex-1">
                    <span className={cx('block text-[15px] text-fg', on && 'font-semibold')}>{t(`settings.mode.${m}` as MessageKey)}</span>
                    <span className="mt-0.5 block text-[13px] leading-snug text-muted">{t(`settings.mode.${m}.desc` as MessageKey)}</span>
                  </span>
                  <Check className={cx('size-5 shrink-0 text-tint', on ? 'opacity-100' : 'opacity-0')} strokeWidth={2.6} aria-hidden />
                </button>
              );
            })}
          </div>
          <div className="mt-5">
            <label htmlFor={limitId} className="flex items-center justify-between text-[15px] text-fg">
              {t('settings.maxIncrease')}
              <output htmlFor={limitId} className="ltr-nums text-base font-bold">
                {f.num(p.maxTimeIncreasePct)}%
              </output>
            </label>
            <input id={limitId} type="range" min={0} max={60} step={5} value={p.maxTimeIncreasePct} onChange={(e) => change((v: number) => set({ maxTimeIncreasePct: v }))(Number(e.target.value))} className="mt-2 w-full accent-[var(--switch-on)]" dir="ltr" data-testid="max-increase" />
          </div>
        </Card>

        <Card>
          <CardTitle icon={<Footprints className="size-5" />}>{t('settings.walkingSpeed')}</CardTitle>
          <Segmented
            label={t('settings.walkingSpeed')}
            value={p.walkingSpeedPreset}
            onChange={change(setSpeedPreset)}
            options={(['slow', 'normal', 'fast', 'custom'] as const).map((v) => ({ value: v, label: t(`settings.speed.${v}` as MessageKey) }))}
          />
          <div className="mt-3 flex items-center gap-3">
            <label htmlFor={speedId} className="text-sm text-muted">
              {t('unit.mps')}
            </label>
            <input
              id={speedId}
              type="number"
              inputMode="decimal"
              min={MIN_WALKING_SPEED_MPS}
              max={MAX_WALKING_SPEED_MPS}
              step={0.1}
              disabled={p.walkingSpeedPreset !== 'custom'}
              value={p.walkingSpeedMetersPerSecond}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v) && v >= MIN_WALKING_SPEED_MPS && v <= MAX_WALKING_SPEED_MPS) change((x: number) => set({ walkingSpeedMetersPerSecond: x }))(v);
              }}
              className={cx(inputClass, 'w-28 ltr-nums disabled:opacity-60')}
            />
          </div>
          <p className="mt-2 text-xs text-muted">{t('settings.speedNote')}</p>
        </Card>

        <Card>
          <CardTitle icon={<Accessibility className="size-5" />}>{t('settings.accessibility')}</CardTitle>
          <div className="space-y-3">
            <Switch checked={p.wheelchair} onChange={change((v: boolean) => set({ wheelchair: v, avoidSteps: v ? true : p.avoidSteps }))} label={t('settings.wheelchair')} description={t('settings.wheelchairNote')} />
            <Switch checked={p.avoidSteps} disabled={p.wheelchair} onChange={change((v: boolean) => set({ avoidSteps: v }))} label={t('settings.avoidSteps')} />
            <Switch checked={p.avoidSteepSlopes} onChange={change((v: boolean) => set({ avoidSteepSlopes: v }))} label={t('settings.avoidSteep')} />
          </div>
        </Card>

        <Card>
          <CardTitle icon={<Sofa className="size-5" />}>{t('settings.restStops')}</CardTitle>
          <Switch checked={p.includeRestStop} onChange={change((v: boolean) => set({ includeRestStop: v }))} label={t('settings.includeRest')} />
          {p.includeRestStop ? (
            <div className="mt-3 flex items-center gap-3">
              <label htmlFor={restId} className="text-sm text-fg">
                {t('settings.restMinutes')}
              </label>
              <input id={restId} type="number" min={0} max={30} step={1} value={p.restDwellMinutes} onChange={(e) => change((v: number) => set({ restDwellMinutes: v }))(Math.max(0, Math.min(30, Number(e.target.value) || 0)))} className={cx(inputClass, 'w-24 ltr-nums')} />
            </div>
          ) : null}
        </Card>

        <Card>
          <CardTitle icon={<Palette className="size-5" />}>{t('settings.appearance')}</CardTitle>
          <div className="grid gap-3 sm:grid-cols-2">
            <Segmented label={t('header.language')} value={locale} onChange={(v: Locale) => setLocale(v)} options={SUPPORTED_LOCALES.map((l) => ({ value: l, label: t(`lang.${l}` as MessageKey) }))} />
            <Segmented label={t('header.theme')} value={theme} onChange={(v: 'light' | 'dark') => setTheme(v)} options={[{ value: 'light', label: t('header.themeLight') }, { value: 'dark', label: t('header.themeDark') }]} />
          </div>
          <p className="mt-2 text-xs text-muted">{t('settings.najdiNote')}</p>
        </Card>

        <Card>
          <CardTitle icon={<Database className="size-5" />}>{t('settings.data')}</CardTitle>
          <DatasetSwitch />
        </Card>

        <Card>
          <CardTitle icon={<ShieldCheck className="size-5" />}>{t('settings.privacy')}</CardTitle>
          <ul className="list-disc space-y-1 ps-5 text-sm text-muted">
            <li>{t('about.privacy1')}</li>
            <li>{t(DEVICE_BUILD ? 'about.privacy2.device' : 'about.privacy2')}</li>
            <li>{t('about.privacy3')}</li>
          </ul>
        </Card>
      </div>
    </div>
  );
}
