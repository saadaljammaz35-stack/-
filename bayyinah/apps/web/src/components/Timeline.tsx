"use client";

import { useId, useMemo, useState } from "react";
import { useI18n } from "@/lib/i18n";

export interface Series {
  key: string;
  label: string;
  color: string; // CSS var reference, validated palette slot
  points: { t: number; v: number | null }[]; // t in seconds, v in [0,1]
}

/**
 * Score-over-time chart for detector outputs (one axis: 0-100).
 * Spec: 2px lines, >=8px markers with a surface ring, recessive grid, legend +
 * direct end labels (identity never by colour alone), threshold reference,
 * per-point hover tooltip, and a table view as the accessible alternative.
 */
export function Timeline({
  series,
  duration,
  bands = [],
  threshold = 0.5,
  title,
}: {
  series: Series[];
  duration: number;
  bands?: { start: number; end: number }[];
  threshold?: number;
  title: string;
}) {
  const { t, dir } = useI18n();
  const [asTable, setAsTable] = useState(false);
  const [hover, setHover] = useState<{ x: number; y: number; text: string } | null>(null);
  const titleId = useId();
  const W = 640;
  const H = 220;
  const pad = { l: 40, r: 64, t: 14, b: 30 };
  const iw = W - pad.l - pad.r;
  const ih = H - pad.t - pad.b;
  const span = Math.max(duration, 0.001);
  // Time runs in reading direction: right-to-left in Arabic.
  const x = (s: number) => (dir === "rtl" ? pad.l + iw - (s / span) * iw : pad.l + (s / span) * iw);
  const y = (v: number) => pad.t + ih - v * ih;
  const ticks = useMemo(() => {
    const step = span <= 10 ? 2 : span <= 30 ? 5 : span <= 120 ? 20 : 60;
    const out: number[] = [];
    for (let s = 0; s <= span + 1e-6; s += step) out.push(s);
    return out;
  }, [span]);

  const rows = useMemo(() => {
    const times = Array.from(new Set(series.flatMap((s) => s.points.map((p) => p.t)))).sort((a, b) => a - b);
    return times.map((tm) => ({ t: tm, values: series.map((s) => s.points.find((p) => p.t === tm)?.v ?? null) }));
  }, [series]);

  return (
    <figure aria-labelledby={titleId} className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <figcaption id={titleId} className="font-semibold">
          {title}
        </figcaption>
        <button type="button" onClick={() => setAsTable((v) => !v)} className="text-sm font-semibold text-[var(--accent-ink)] hover:underline">
          {asTable ? t("result.showChart") : t("result.showTable")}
        </button>
      </div>
      <ul className="flex flex-wrap gap-4 text-sm" aria-label="legend">
        {series.map((s) => (
          <li key={s.key} className="flex items-center gap-2">
            <span aria-hidden className="inline-block h-0.5 w-5 rounded" style={{ background: s.color }} />
            <span aria-hidden className="inline-block size-2.5 rounded-full" style={{ background: s.color }} />
            {s.label}
          </li>
        ))}
      </ul>
      {asTable ? (
        <div className="overflow-x-auto rounded-xl border border-[var(--border)]">
          <table className="w-full text-sm">
            <thead className="bg-[var(--surface-2)] text-[var(--text-2)]">
              <tr>
                <th scope="col" className="px-3 py-2 text-start font-medium">{t("result.time")}</th>
                {series.map((s) => (
                  <th key={s.key} scope="col" className="px-3 py-2 text-start font-medium">{s.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.t} className="border-t border-[var(--border)]">
                  <th scope="row" className="px-3 py-2 text-start font-normal tabular-nums">{r.t.toFixed(1)}{t("common.seconds")}</th>
                  {r.values.map((v, i) => (
                    <td key={series[i]?.key} className="px-3 py-2 tabular-nums">{v === null ? "—" : Math.round(v * 100)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="relative">
          <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={title}>
            {bands.map((b, i) => (
              <rect key={i} x={Math.min(x(b.start), x(b.end))} y={pad.t} width={Math.abs(x(b.end) - x(b.start))} height={ih} fill="var(--danger-soft)" />
            ))}
            {[0, 0.25, 0.5, 0.75, 1].map((g) => (
              <g key={g}>
                <line x1={pad.l} x2={pad.l + iw} y1={y(g)} y2={y(g)} stroke="var(--border)" strokeWidth={1} />
                <text x={dir === "rtl" ? pad.l + iw + 6 : pad.l - 6} y={y(g) + 4} fontSize={11} fill="var(--text-2)" textAnchor={dir === "rtl" ? "start" : "end"}>
                  {Math.round(g * 100)}
                </text>
              </g>
            ))}
            <line x1={pad.l} x2={pad.l + iw} y1={y(threshold)} y2={y(threshold)} stroke="var(--text-2)" strokeWidth={1.25} strokeDasharray="5 4" />
            {ticks.map((s) => (
              <text key={s} x={x(s)} y={H - 8} fontSize={11} fill="var(--text-2)" textAnchor="middle">
                {s}
                {t("common.seconds")}
              </text>
            ))}
            {series.map((s) => {
              const pts = s.points.filter((p) => p.v !== null) as { t: number; v: number }[];
              const last = pts[pts.length - 1];
              return (
                <g key={s.key}>
                  {pts.length > 1 && (
                    <polyline fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" points={pts.map((p) => `${x(p.t)},${y(p.v)}`).join(" ")} />
                  )}
                  {pts.map((p) => (
                    <g key={p.t}>
                      <circle cx={x(p.t)} cy={y(p.v)} r={5} fill={s.color} stroke="var(--surface)" strokeWidth={2} />
                      <circle
                        cx={x(p.t)}
                        cy={y(p.v)}
                        r={14}
                        fill="transparent"
                        onMouseEnter={() => setHover({ x: x(p.t), y: y(p.v), text: `${s.label} · ${p.t.toFixed(1)}${t("common.seconds")} · ${Math.round(p.v * 100)}` })}
                        onMouseLeave={() => setHover(null)}
                      />
                    </g>
                  ))}
                  {last && (
                    <text x={dir === "rtl" ? x(last.t) - 10 : x(last.t) + 10} y={y(last.v) + 4} fontSize={11} fill="var(--text)" textAnchor={dir === "rtl" ? "end" : "start"}>
                      {s.label}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
          {hover && (
            <div
              role="tooltip"
              className="pointer-events-none absolute rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs shadow-[var(--shadow-card)]"
              style={{ left: `${(hover.x / W) * 100}%`, top: `${(hover.y / H) * 100}%`, transform: "translate(-50%, -130%)" }}
            >
              {hover.text}
            </div>
          )}
        </div>
      )}
    </figure>
  );
}
