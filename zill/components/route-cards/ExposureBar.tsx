'use client';
import { useId } from 'react';
import type { ExposureSegment, ExposureState } from '@/types/domain';
import { useI18n } from '@/lib/localization/i18n';
import type { MessageKey } from '@/locales/ar';

const COLOR: Record<ExposureState, string> = {
  SHADED: 'var(--shade)',
  DIRECT_SUN: 'var(--sun)',
  UNKNOWN: 'var(--unknown)',
  NO_DIRECT_SUN_AT_NIGHT: 'var(--night)',
};

/**
 * Exposure along the route, proportional to walking time. Each state has its own SVG pattern
 * (solid / sun dots / diagonal hatch / dots) so it never relies on colour alone.
 */
export function ExposureBar({ segments, height = 18 }: { segments: ExposureSegment[]; height?: number }) {
  const { t, f, isRtl } = useI18n();
  const uid = useId().replace(/:/g, '');
  const total = segments.reduce((s, x) => s + x.durationSeconds, 0) || 1;
  const W = 1000;
  const rects: { x: number; w: number; s: ExposureSegment; i: number }[] = [];
  for (const s of segments) {
    if (!(s.durationSeconds > 0)) continue;
    const prev = rects[rects.length - 1];
    rects.push({ x: prev ? prev.x + prev.w : 0, w: (s.durationSeconds / total) * W, s, i: rects.length });
  }
  const sums = new Map<ExposureState, number>();
  for (const s of segments) sums.set(s.state, (sums.get(s.state) ?? 0) + s.durationSeconds);
  const summary = [...sums.entries()].map(([k, v]) => `${t(`state.${k}` as MessageKey)} ${f.durationPrecise(v)}`).join('، ');
  return (
    <figure className="space-y-1">
      <svg viewBox={`0 0 ${W} ${height}`} preserveAspectRatio="none" className="block h-[18px] w-full overflow-hidden rounded-md" style={{ transform: isRtl ? 'scaleX(-1)' : undefined }} role="img" aria-label={`${t('routes.exposureBar')}: ${summary}`}>
        <defs>
          <pattern id={`sun-${uid}`} width="16" height={height} patternUnits="userSpaceOnUse">
            <rect width="16" height={height} fill={COLOR.DIRECT_SUN} />
            <circle cx="8" cy={height / 2} r="3" fill="#fff" fillOpacity="0.9" />
          </pattern>
          <pattern id={`unk-${uid}`} width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="8" height="8" fill={COLOR.UNKNOWN} fillOpacity="0.55" />
            <rect width="3" height="8" fill={COLOR.UNKNOWN} />
          </pattern>
          <pattern id={`night-${uid}`} width="8" height="8" patternUnits="userSpaceOnUse">
            <rect width="8" height="8" fill={COLOR.NO_DIRECT_SUN_AT_NIGHT} fillOpacity="0.45" />
            <circle cx="4" cy="4" r="1.6" fill={COLOR.NO_DIRECT_SUN_AT_NIGHT} />
          </pattern>
        </defs>
        {rects.map(({ x: rx, w, s, i }) => (
          <rect
            key={i}
            x={rx}
            y={0}
            width={Math.max(w, 0.5)}
            height={height}
            fill={s.state === 'SHADED' ? COLOR.SHADED : s.state === 'DIRECT_SUN' ? `url(#sun-${uid})` : s.state === 'UNKNOWN' ? `url(#unk-${uid})` : `url(#night-${uid})`}
          />
        ))}
      </svg>
      <figcaption className="flex justify-between text-[11px] text-muted">
        <span>{t('routes.timelineStart')}</span>
        <span>{t('routes.timelineEnd')}</span>
      </figcaption>
    </figure>
  );
}

/** Small legend chips matching the bar patterns. */
export function ExposureChips() {
  const { t } = useI18n();
  const items: { state: ExposureState; style: React.CSSProperties }[] = [
    { state: 'SHADED', style: { background: COLOR.SHADED } },
    { state: 'DIRECT_SUN', style: { background: `radial-gradient(circle, #fff 2px, transparent 2.5px) 0 0/10px 10px, ${COLOR.DIRECT_SUN}` } },
    { state: 'UNKNOWN', style: { background: `repeating-linear-gradient(45deg, ${COLOR.UNKNOWN} 0 3px, transparent 3px 6px)`, border: `1px solid ${COLOR.UNKNOWN}` } },
    { state: 'NO_DIRECT_SUN_AT_NIGHT', style: { background: `radial-gradient(circle, ${COLOR.NO_DIRECT_SUN_AT_NIGHT} 1.5px, transparent 2px) 0 0/6px 6px` , border: `1px solid ${COLOR.NO_DIRECT_SUN_AT_NIGHT}` } },
  ];
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
      {items.map((i) => (
        <li key={i.state} className="flex items-center gap-1.5">
          <span aria-hidden className="inline-block h-3 w-6 rounded-sm" style={i.style} />
          {t(`state.${i.state}` as MessageKey)}
        </li>
      ))}
    </ul>
  );
}
