'use client';
import { useId, useState } from 'react';
import { useI18n } from '@/lib/localization/i18n';
import type { ForecastPoint } from '@/lib/server/app-services';

/**
 * 100% stacked columns: share of the walkable network by modelled exposure state, every 30 min.
 * Colours are the app's semantic state colours; every state also carries a texture (solid, sun
 * dots, hatch, dots) so it never relies on colour alone. Hover/focus shows all four values; the
 * same numbers are available in the table view below the chart.
 */
const STATES = [
  { key: 'shadedRatio', label: 'state.SHADED', color: 'var(--shade)', fill: 'solid' },
  { key: 'directSunRatio', label: 'state.DIRECT_SUN', color: 'var(--sun)', fill: 'sun' },
  { key: 'unknownRatio', label: 'state.UNKNOWN', color: 'var(--unknown)', fill: 'hatch' },
  { key: 'nightRatio', label: 'state.NO_DIRECT_SUN_AT_NIGHT', color: 'var(--night)', fill: 'dots' },
] as const;

export function ForecastChart({ points }: { points: ForecastPoint[] }) {
  const { t, f, isRtl } = useI18n();
  const uid = useId().replace(/:/g, '');
  const [hover, setHover] = useState<number | null>(null);
  const W = 720;
  const H = 220;
  const padL = 34;
  const padB = 26;
  const plotW = W - padL - 8;
  const plotH = H - padB - 8;
  const n = points.length || 1;
  const colW = plotW / n;
  const barW = Math.max(2, colW - 2); // 2px surface gap between columns
  const fillFor = (s: (typeof STATES)[number]) => (s.fill === 'solid' ? s.color : `url(#${s.fill}-${uid})`);
  const hp = hover !== null ? points[hover] : null;

  return (
    <figure className="space-y-3">
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-fg" aria-label={t('map.legend')}>
        {STATES.map((s) => (
          <li key={s.key} className="flex items-center gap-1.5">
            <svg width="14" height="14" aria-hidden>
              <rect width="14" height="14" rx="3" fill={fillFor(s)} />
            </svg>
            {t(s.label)}
          </li>
        ))}
      </ul>
      <div className="relative">
        <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="group" aria-label={t('control.forecast')} style={{ direction: 'ltr' }}>
          <defs>
            <pattern id={`sun-${uid}`} width="8" height="8" patternUnits="userSpaceOnUse">
              <rect width="8" height="8" fill="var(--sun)" />
              <circle cx="4" cy="4" r="1.5" fill="#fff" fillOpacity="0.85" />
            </pattern>
            <pattern id={`hatch-${uid}`} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <rect width="6" height="6" fill="var(--unknown)" fillOpacity="0.45" />
              <rect width="2.5" height="6" fill="var(--unknown)" />
            </pattern>
            <pattern id={`dots-${uid}`} width="6" height="6" patternUnits="userSpaceOnUse">
              <rect width="6" height="6" fill="var(--night)" fillOpacity="0.4" />
              <circle cx="3" cy="3" r="1.3" fill="var(--night)" />
            </pattern>
          </defs>
          {[0, 0.25, 0.5, 0.75, 1].map((v) => {
            const y = 8 + plotH * (1 - v);
            return (
              <g key={v}>
                <line x1={padL} x2={W - 8} y1={y} y2={y} stroke="var(--line)" strokeWidth="1" />
                <text x={padL - 6} y={y + 4} textAnchor="end" fontSize="11" fill="var(--muted)">
                  {Math.round(v * 100)}%
                </text>
              </g>
            );
          })}
          {points.map((p, i) => {
            const x = padL + i * colW + 1;
            let acc = 0;
            return (
              <g
                key={p.timeIso}
                tabIndex={0}
                role="img"
                aria-label={`${p.timeLocal}: ${STATES.map((s) => `${t(s.label)} ${f.pct(p[s.key])}`).join('، ')}`}
                onPointerEnter={() => setHover(i)}
                onPointerLeave={() => setHover((h) => (h === i ? null : h))}
                onFocus={() => setHover(i)}
                onBlur={() => setHover((h) => (h === i ? null : h))}
                className="cursor-default outline-none"
              >
                {/* hit target: the whole column incl. its gap */}
                <rect x={padL + i * colW} y={8} width={colW} height={plotH} fill="transparent" />
                {STATES.map((s) => {
                  const v = p[s.key];
                  if (v <= 0) return null;
                  const h = v * plotH;
                  const y = 8 + plotH - (acc + v) * plotH;
                  acc += v;
                  // 2px surface gap between stacked segments
                  return <rect key={s.key} x={x} y={y + 1} width={barW} height={Math.max(0, h - 2)} fill={fillFor(s)} opacity={hover === null || hover === i ? 1 : 0.55} />;
                })}
                {hover === i ? <rect x={x - 1} y={7} width={barW + 2} height={plotH + 2} fill="none" stroke="var(--fg)" strokeWidth="1.5" rx="2" /> : null}
                {i % 4 === 0 ? (
                  <text x={x + barW / 2} y={H - 8} textAnchor="middle" fontSize="11" fill="var(--muted)">
                    {p.timeLocal}
                  </text>
                ) : null}
              </g>
            );
          })}
        </svg>
        {hp ? (
          <div
            role="status"
            className="pointer-events-none absolute top-2 z-10 min-w-44 rounded-lg border border-line bg-surface p-2.5 text-xs shadow-lg"
            style={{ [isRtl ? 'right' : 'left']: `${Math.min(70, Math.max(2, (((isRtl ? n - 1 - (hover as number) : (hover as number)) + 0.5) / n) * 100))}%` }}
          >
            <p className="mb-1 font-semibold text-fg ltr-nums">{hp.timeLocal}</p>
            <ul className="space-y-0.5">
              {STATES.map((s) => (
                <li key={s.key} className="flex items-center gap-2">
                  <span aria-hidden className="inline-block h-0.5 w-3" style={{ background: s.color }} />
                  <strong className="text-fg ltr-nums">{f.pct(hp[s.key])}</strong>
                  <span className="text-muted">{t(s.label)}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
      <details className="text-sm">
        <summary className="cursor-pointer font-medium text-fg">{t('control.forecastTable')}</summary>
        <div className="mt-2 max-h-72 overflow-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-line text-muted">
                <th scope="col" className="py-1 text-start font-medium">{t('map.time')}</th>
                <th scope="col" className="py-1 text-start font-medium">{t('sun.altitude')}</th>
                {STATES.map((s) => (
                  <th key={s.key} scope="col" className="py-1 text-start font-medium">
                    {t(s.label)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {points.map((p) => (
                <tr key={p.timeIso} className="border-b border-line/50">
                  <th scope="row" className="py-1 text-start font-medium ltr-nums">{p.timeLocal}</th>
                  <td className="py-1 ltr-nums">{f.num(p.altitudeDegrees, 1)}°</td>
                  {STATES.map((s) => (
                    <td key={s.key} className="py-1 ltr-nums">
                      {f.pct(p[s.key], 1)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
