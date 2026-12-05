'use client';
import { useI18n } from '@/lib/localization/i18n';
import type { MessageKey } from '@/locales/ar';

/** Inline SVG swatches that reproduce the map's colour + pattern encoding. */
function LineSwatch({ color, dash, sun }: { color: string; dash?: string; sun?: boolean }) {
  return (
    <svg width="44" height="14" viewBox="0 0 44 14" aria-hidden className="shrink-0">
      <line x1="3" y1="7" x2="41" y2="7" stroke={color} strokeWidth="5" strokeLinecap={dash === '0.1 8' ? 'round' : 'butt'} strokeDasharray={dash} />
      {sun ? (
        <g transform="translate(22 7)">
          <circle r="5.5" fill="#fff" />
          <circle r="2" fill={color} />
          {[0, 45, 90, 135, 180, 225, 270, 315].map((a) => (
            <line key={a} x1="0" y1="-3" x2="0" y2="-4.8" stroke={color} strokeWidth="1.2" transform={`rotate(${a})`} />
          ))}
        </g>
      ) : null}
    </svg>
  );
}

function FillSwatch({ color, opacity = 0.5, dashed }: { color: string; opacity?: number; dashed?: boolean }) {
  return (
    <svg width="44" height="14" viewBox="0 0 44 14" aria-hidden className="shrink-0">
      <rect x="2" y="1.5" width="40" height="11" rx="2" fill={color} fillOpacity={opacity} stroke={color} strokeWidth="1.2" strokeDasharray={dashed ? '3 2' : undefined} />
    </svg>
  );
}

export function ExposureLegend({ compact = false }: { compact?: boolean }) {
  const { t } = useI18n();
  const rows: { key: MessageKey; el: React.ReactNode }[] = [
    { key: 'map.legend.shaded', el: <LineSwatch color="var(--shade)" /> },
    { key: 'map.legend.sun', el: <LineSwatch color="var(--sun)" sun /> },
    { key: 'map.legend.unknown', el: <LineSwatch color="var(--unknown)" dash="6 4" /> },
    { key: 'map.legend.night', el: <LineSwatch color="var(--night)" dash="0.1 8" /> },
  ];
  return (
    <ul className={compact ? 'grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs' : 'space-y-2 text-sm'} data-testid="exposure-legend">
      {rows.map((r) => (
        <li key={r.key} className="flex items-center gap-2 text-fg">
          {r.el}
          <span>{t(r.key)}</span>
        </li>
      ))}
    </ul>
  );
}

export function MapLegend() {
  const { t } = useI18n();
  const rows: { key: MessageKey; el: React.ReactNode }[] = [
    { key: 'map.legend.shadow', el: <FillSwatch color="#1c2b33" opacity={0.35} /> },
    { key: 'map.legend.uncertain', el: <FillSwatch color="#5b6b8c" opacity={0.2} dashed /> },
    { key: 'map.legend.closed', el: <LineSwatch color="var(--danger)" dash="7 5" /> },
    { key: 'map.legend.selected', el: <LineSwatch color="var(--shade)" /> },
    { key: 'map.legend.alternative', el: <LineSwatch color="#8c9893" /> },
    { key: 'map.legend.heightKnown', el: <FillSwatch color="#8fa39b" opacity={0.8} /> },
    { key: 'map.legend.heightEstimated', el: <FillSwatch color="#d6b97f" opacity={0.8} /> },
    { key: 'map.legend.heightUnknown', el: <FillSwatch color="#a99fb8" opacity={0.8} dashed /> },
  ];
  return (
    <div className="space-y-3">
      <ExposureLegend />
      <ul className="space-y-2 border-t border-line pt-3 text-sm">
        {rows.map((r) => (
          <li key={r.key} className="flex items-center gap-2 text-fg">
            {r.el}
            <span>{t(r.key)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
