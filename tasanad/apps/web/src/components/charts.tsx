'use client';

/**
 * رسوم بسيطة بسلسلة واحدة (لون واحد --chart-1 مُتحقق منه للوضعين).
 * - أعمدة/أشرطة رفيعة (≤ 24px) بطرف بيانات مدوّر 4px وقاعدة مربعة.
 * - كل علامة هدف تمرير/تركيز يعرض القيمة، والجدول متاح دائمًا كبديل (التلميح لا يحجب أي قيمة).
 * - النصوص بألوان النص، لا بلون البيانات.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useI18n } from '@/i18n';
import { cx, Table, Td } from './ui';

export interface Datum {
  key: string;
  label: string;
  /** تسمية مختصرة للمحور الأفقي (مثل رقم اليوم)؛ التسمية الكاملة تبقى للتلميح والجدول وقارئ الشاشة */
  axisLabel?: string;
  value: number;
  /** معلومة ثانوية تظهر في التلميح والجدول فقط (مثل عدد الطلبات) */
  detail?: string;
  /** ما فيه بيانات لهذي النقطة (انقطاع أو قبل الربط): تُرسم علامة متقطعة على القاعدة ولا تُعامل كصفر */
  missing?: boolean;
}

/** تدرّج نظيف للمحور: خطوة من 1/2/5 × 10^k بحيث لا تتجاوز 4 خطوات. */
export function niceTicks(max: number): number[] {
  if (max <= 0) return [0];
  const raw = max / 4;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? 10 * pow;
  const top = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let v = 0; v <= top + step / 2; v += step) ticks.push(v);
  return ticks;
}

export function ChartCard({
  title,
  subtitle,
  table,
  children,
  fetching,
  testId,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  table: { head: ReactNode[]; rows: ReactNode[][] };
  children: ReactNode;
  fetching?: boolean;
  testId?: string;
}) {
  const { t } = useI18n();
  const [asTable, setAsTable] = useState(false);
  return (
    <section className="min-w-0 rounded-2xl border border-border bg-surface p-5" data-testid={testId}>
      <header className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-bold">{title}</h2>
          {subtitle && <p className="mt-0.5 text-xs text-muted">{subtitle}</p>}
        </div>
        <button type="button" className="rounded-lg border border-border px-2.5 py-1 text-xs font-semibold hover:bg-surface-2" aria-pressed={asTable} onClick={() => setAsTable((v) => !v)}>
          {asTable ? t('عرض كرسم', 'Show chart') : t('عرض كجدول', 'Show table')}
        </button>
      </header>
      <div className={cx('transition-opacity', fetching && 'opacity-60')}>
        {asTable ? (
          <Table head={table.head}>
            {table.rows.map((r, i) => (
              <tr key={i} className="border-t border-border">
                {r.map((c, j) => (
                  <Td key={j}>{c}</Td>
                ))}
              </tr>
            ))}
          </Table>
        ) : (
          children
        )}
      </div>
    </section>
  );
}

function Tip({ value, label, detail, align }: { value: string; label: string; detail?: string; align: 'start' | 'center' | 'end' }) {
  return (
    <div
      role="tooltip"
      className={cx(
        'pointer-events-none absolute z-10 rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs whitespace-nowrap shadow-lg',
        align === 'center' && 'left-1/2 -translate-x-1/2',
        align === 'start' && 'start-0',
        align === 'end' && 'end-0',
      )}
      style={{ bottom: 'calc(100% + 6px)' }}
    >
      <p className="num text-sm font-bold text-text">{value}</p>
      <p className="text-muted">{label}</p>
      {detail && <p className="text-muted">{detail}</p>}
    </div>
  );
}

/** أعمدة عمودية لسلسلة زمنية واحدة (الأيام أو الساعات). */
export function ColumnChart({
  data,
  format,
  axisFormat,
  ariaLabel,
  height = 168,
}: {
  data: Datum[];
  format: (v: number) => string;
  axisFormat: (v: number) => string;
  ariaLabel: string;
  height?: number;
}) {
  const { t } = useI18n();
  const [active, setActive] = useState<number | null>(null);
  const max = Math.max(0, ...data.filter((d) => !d.missing).map((d) => d.value));
  const ticks = niceTicks(max);
  const top = ticks[ticks.length - 1] || 1;
  const maxIdx = data.findIndex((d) => !d.missing && d.value === max && max > 0);
  const noData = t('لا بيانات', 'No data');
  const [plotRef, plotWidth] = useWidth<HTMLDivElement>();
  // عدد تسميات المحور حسب العرض المتاح فعلًا، حتى لا تتراكب على الجوال
  const longest = Math.max(1, ...data.map((d) => (d.axisLabel ?? d.label).length));
  const slot = longest * 6.5 + 14;
  const fit = plotWidth > 0 ? Math.max(2, Math.floor(plotWidth / slot)) : 8;
  const labelEvery = Math.max(1, Math.ceil(data.length / fit));

  return (
    <div className="flex gap-2" style={{ minWidth: 0 }}>
      {/* المحور الرأسي */}
      <div className="relative w-12 shrink-0 text-[11px] text-muted" style={{ height }} aria-hidden>
        {ticks.map((v) => (
          // الموضع على غلاف يرث اتجاه الصفحة؛ ‎.num‎ (اتجاه LTR) على النص الداخلي فقط حتى لا تنقلب الخصائص المنطقية
          <span key={v} className="absolute end-0" style={{ bottom: `${(v / top) * 100}%`, transform: 'translateY(50%)' }}>
            <span className="num">{axisFormat(v)}</span>
          </span>
        ))}
      </div>
      <div className="min-w-0 flex-1" ref={plotRef}>
        <div className="relative" style={{ height }}>
          {/* خطوط الشبكة: شعيرة 1px متصلة وهادئة */}
          {ticks.map((v) => (
            <div key={v} className="absolute inset-x-0 border-t border-border" style={{ bottom: `${(v / top) * 100}%` }} aria-hidden />
          ))}
          <div className="absolute inset-0 flex items-end" role="list" aria-label={ariaLabel}>
            {data.map((d, i) => {
              const pct = d.missing ? 0 : (d.value / top) * 100;
              const align = i < data.length / 4 ? 'start' : i > (data.length * 3) / 4 ? 'end' : 'center';
              const shown = d.missing ? noData : format(d.value);
              return (
                <div
                  key={d.key}
                  role="listitem"
                  tabIndex={0}
                  data-missing={d.missing ? 'true' : undefined}
                  aria-label={`${d.label}: ${shown}${d.detail ? ` — ${d.detail}` : ''}`}
                  className="relative flex h-full min-w-0 flex-1 items-end justify-center px-px outline-none focus-visible:bg-surface-2"
                  onPointerEnter={() => setActive(i)}
                  onPointerLeave={() => setActive((a) => (a === i ? null : a))}
                  onFocus={() => setActive(i)}
                  onBlur={() => setActive((a) => (a === i ? null : a))}
                >
                  <div className="relative w-full max-w-6" style={{ height: `${pct}%` }}>
                    {/* نقطة بلا بيانات: شرطة متقطعة على القاعدة — ليست صفرًا */}
                    {d.missing && <div className="absolute inset-x-0.5 bottom-0 border-t-2 border-dashed border-muted opacity-60" aria-hidden />}
                    {!d.missing && d.value > 0 && <div className={cx('h-full w-full rounded-t-[4px] bg-chart-1 transition-opacity', active === i && 'opacity-75')} />}
                    {i === maxIdx && active !== i && (
                      <span className="num absolute left-1/2 -translate-x-1/2 text-[11px] font-semibold whitespace-nowrap text-text" style={{ bottom: 'calc(100% + 2px)' }} aria-hidden>
                        {axisFormat(d.value)}
                      </span>
                    )}
                    {active === i && <Tip value={shown} label={d.label} detail={d.detail} align={align} />}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
        {/* المحور الأفقي: التسميات مطلقة الموضع فلا تفرض عرضًا أدنى على البطاقة */}
        <div className="mt-1.5 flex h-4 text-[11px] text-muted" aria-hidden>
          {data.map((d, i) => (
            <div key={d.key} className="relative min-w-0 flex-1">
              {i % labelEvery === 0 ? <bdi className="absolute left-1/2 -translate-x-1/2 whitespace-nowrap">{d.axisLabel ?? d.label}</bdi> : null}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => setWidth(entries[0]?.contentRect.width ?? 0));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

/** أشرطة أفقية مرتّبة من الأكبر، قيمة واحدة عند طرف كل شريط. */
export function BarList({ data, format, ariaLabel }: { data: Datum[]; format: (v: number) => string; ariaLabel: string }) {
  const [active, setActive] = useState<number | null>(null);
  const sorted = [...data].sort((a, b) => b.value - a.value);
  const max = Math.max(0, ...sorted.map((d) => d.value)) || 1;
  return (
    <ul className="space-y-3" aria-label={ariaLabel}>
      {sorted.map((d, i) => {
        const pct = (d.value / max) * 100;
        return (
          <li
            key={d.key}
            tabIndex={0}
            aria-label={`${d.label}: ${format(d.value)}${d.detail ? ` — ${d.detail}` : ''}`}
            className="grid gap-1 rounded-lg outline-none focus-visible:bg-surface-2 sm:grid-cols-[minmax(0,9rem)_1fr] sm:items-center sm:gap-3"
            onPointerEnter={() => setActive(i)}
            onPointerLeave={() => setActive((a) => (a === i ? null : a))}
            onFocus={() => setActive(i)}
            onBlur={() => setActive((a) => (a === i ? null : a))}
          >
            <span className="text-sm break-words">{d.label}</span>
            {/* مساحة محجوزة للقيمة بعد طرف الشريط */}
            <div className="relative pe-28">
              <div className="relative h-4">
                {d.value > 0 && <div className={cx('h-4 rounded-e-[4px] bg-chart-1 transition-opacity', active === i && 'opacity-75')} style={{ width: `${pct}%` }} />}
                <span className="absolute top-1/2 -translate-y-1/2 ps-2 text-sm font-semibold whitespace-nowrap text-text" style={{ insetInlineStart: `${pct}%` }}>
                  <span className="num">{format(d.value)}</span>
                </span>
                {active === i && d.detail && <Tip value={format(d.value)} label={d.label} detail={d.detail} align="start" />}
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
