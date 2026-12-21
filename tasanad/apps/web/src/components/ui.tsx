'use client';

import Link from 'next/link';
import { forwardRef, useEffect, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { useI18n } from '@/i18n';
import { ApiError } from '@/lib/api';
import { normalizeDigits } from '@tasanad/domain';

export function cx(...v: (string | false | null | undefined)[]) {
  return v.filter(Boolean).join(' ');
}

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'accent';
const VARIANTS: Record<Variant, string> = {
  primary: 'bg-primary text-on-primary hover:bg-primary-hover',
  secondary: 'bg-surface text-text border border-border hover:bg-surface-2',
  ghost: 'text-text hover:bg-surface-2',
  danger: 'bg-danger text-white hover:opacity-90 dark:text-ink',
  accent: 'bg-orange text-ink hover:brightness-95',
};

export const Button = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; loading?: boolean; size?: 'sm' | 'md' | 'lg' }>(
  function Button({ variant = 'primary', loading, size = 'md', className, disabled, children, ...rest }, ref) {
    return (
      <button
        ref={ref}
        disabled={disabled || loading}
        aria-busy={loading || undefined}
        className={cx(
          'inline-flex items-center justify-center gap-2 rounded-xl font-semibold transition disabled:cursor-not-allowed disabled:opacity-60',
          size === 'sm' ? 'h-9 px-3 text-sm' : size === 'lg' ? 'h-13 px-6 text-base' : 'h-11 px-4 text-sm',
          VARIANTS[variant],
          className,
        )}
        {...rest}
      >
        {loading && <Spinner small />}
        {children}
      </button>
    );
  },
);

export function ButtonLink({ href, variant = 'primary', className, children, size = 'md', 'data-testid': testId }: { href: string; variant?: Variant; className?: string; children: ReactNode; size?: 'sm' | 'md' | 'lg'; 'data-testid'?: string }) {
  return (
    <Link
      href={href}
      data-testid={testId}
      className={cx(
        'inline-flex items-center justify-center gap-2 rounded-xl font-semibold transition',
        size === 'sm' ? 'h-9 px-3 text-sm' : size === 'lg' ? 'h-13 px-6 text-base' : 'h-11 px-4 text-sm',
        VARIANTS[variant],
        className,
      )}
    >
      {children}
    </Link>
  );
}

export function Spinner({ small }: { small?: boolean }) {
  return <span aria-hidden className={cx('inline-block animate-spin rounded-full border-2 border-current border-t-transparent', small ? 'size-4' : 'size-6')} />;
}

export function Card({ children, className, title, actions }: { children: ReactNode; className?: string; title?: ReactNode; actions?: ReactNode }) {
  return (
    <section className={cx('rounded-2xl border border-border bg-surface p-5 shadow-[0_1px_0_rgba(0,0,0,0.02)]', className)}>
      {(title || actions) && (
        <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
          {title && <h2 className="text-base font-bold">{title}</h2>}
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Field({ label, hint, error, children, htmlFor }: { label: ReactNode; hint?: ReactNode; error?: string; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={htmlFor} className="text-sm font-semibold">
        {label}
      </label>
      {children}
      {hint && !error && <p className="text-xs text-muted">{hint}</p>}
      {error && (
        <p role="alert" className="text-xs font-medium text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

const inputBase =
  'rounded-xl border border-border bg-surface px-3 text-sm text-text placeholder:text-muted/70 focus:border-primary focus:outline-none aria-[invalid=true]:border-danger disabled:opacity-60';

/** العرض والارتفاع الافتراضيان يُستبدلان إذا مرّر المستدعي عرضًا أو ارتفاعًا خاصًا (Tailwind لا يحسم التعارض بترتيب الأصناف). */
function sized(className: string | undefined, w: string, h: string) {
  const own = (className ?? '').split(/\s+/);
  const hasW = own.some((c) => /^(sm:|md:|lg:)?w-/.test(c));
  const hasH = own.some((c) => /^(sm:|md:|lg:)?(h-|min-h-)/.test(c));
  return cx(inputBase, !hasW && w, !hasH && h, className);
}

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...rest }, ref) {
  return <input ref={ref} className={sized(className, 'w-full', 'h-11')} {...rest} />;
});

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(function Select({ className, children, ...rest }, ref) {
  return (
    <select ref={ref} className={sized(className, 'w-full', 'h-11')} {...rest}>
      {children}
    </select>
  );
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className, ...rest }, ref) {
  return <textarea ref={ref} className={cx(sized(className, 'w-full', 'min-h-24'), 'py-2')} {...rest} />;
});

type Tone = 'neutral' | 'success' | 'warning' | 'danger' | 'info' | 'brand';
const TONES: Record<Tone, string> = {
  neutral: 'bg-surface-2 text-text',
  success: 'bg-success-bg text-success',
  warning: 'bg-warning-bg text-warning',
  danger: 'bg-danger-bg text-danger',
  info: 'bg-info-bg text-info',
  brand: 'bg-sand text-wine',
};

export function Badge({ tone = 'neutral', children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return <span className={cx('inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap', TONES[tone], className)}>{children}</span>;
}

/** شارة واضحة لكل ما هو تجريبي (الدفع التجريبي، البيانات التجريبية). */
export function TestBadge({ children }: { children?: ReactNode }) {
  const { t } = useI18n();
  return (
    <Badge tone="warning" className="border border-warning/40">
      ⚠ {children ?? t('تجريبي', 'Test')}
    </Badge>
  );
}

export function Alert({ tone = 'info', title, children }: { tone?: Exclude<Tone, 'neutral' | 'brand'>; title?: ReactNode; children?: ReactNode }) {
  return (
    <div role={tone === 'danger' ? 'alert' : 'status'} className={cx('rounded-xl px-4 py-3 text-sm', TONES[tone])}>
      {title && <p className="font-bold">{title}</p>}
      {children && <div className={title ? 'mt-1' : ''}>{children}</div>}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const { t, locale } = useI18n();
  const msg = error instanceof ApiError ? error.text(locale) : t('صار خطأ غير متوقع', 'Something went wrong');
  const ref = error instanceof ApiError ? error.requestId : undefined;
  return (
    <Alert tone="danger" title={msg}>
      <div className="flex flex-wrap items-center gap-3">
        {ref && <span className="text-xs opacity-80">{t('رقم المرجع', 'Reference')}: <span className="num">{ref.slice(0, 8)}</span></span>}
        {onRetry && (
          <button type="button" onClick={onRetry} className="text-xs font-bold underline">
            {t('حاول مرة ثانية', 'Try again')}
          </button>
        )}
      </div>
    </Alert>
  );
}

export function Loading({ label }: { label?: string }) {
  const { t } = useI18n();
  return (
    <div className="flex items-center gap-3 py-10 text-muted" role="status">
      <Spinner /> <span className="text-sm">{label ?? t('جاري التحميل…', 'Loading…')}</span>
    </div>
  );
}

export function Empty({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-border px-6 py-12 text-center">
      <p className="font-bold">{title}</p>
      {children && <div className="max-w-md text-sm text-muted">{children}</div>}
    </div>
  );
}

export function Money({ value, className, compact }: { value: number | null | undefined; className?: string; compact?: boolean }) {
  const { sar } = useI18n();
  if (value == null) return <span className={className}>—</span>;
  return <bdi className={cx('num whitespace-nowrap', className)}>{sar(value, compact)}</bdi>;
}

export function Num({ children, className }: { children: ReactNode; className?: string }) {
  return <bdi className={cx('num', className)}>{children}</bdi>;
}

export function Stat({ label, value, hint }: { label: ReactNode; value: ReactNode; hint?: ReactNode }) {
  return (
    <div className="rounded-2xl border border-border bg-surface p-4">
      <p className="text-xs font-semibold text-muted">{label}</p>
      <p className="stat-figure mt-2 text-2xl font-bold">{value}</p>
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
    </div>
  );
}

export function Table({ head, children, className }: { head: ReactNode[]; children: ReactNode; className?: string }) {
  return (
    <div className={cx('overflow-x-auto rounded-xl border border-border', className)}>
      <table className="w-full min-w-max text-sm">
        <thead className="bg-surface-2 text-xs text-muted">
          <tr>
            {head.map((h, i) => (
              <th key={i} scope="col" className="px-3 py-2.5 text-start font-semibold">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">{children}</tbody>
      </table>
    </div>
  );
}

/** رأس عمود رقمي يُحاذى مع قيمه (نهاية السطر). */
export function EndHead({ children }: { children: ReactNode }) {
  return <span className="block text-end">{children}</span>;
}

export function Td({ children, className }: { children?: ReactNode; className?: string }) {
  return <td className={cx('px-3 py-2.5 align-middle', className)}>{children}</td>;
}

const PROGRESS_TONE = { primary: 'bg-primary', warning: 'bg-warning', danger: 'bg-danger' } as const;

/** شريط تقدم. اللون التحذيري يرافقه دائمًا نص يوضح الحالة (ما نعتمد على اللون وحده). */
export function Progress({ value, label, tone = 'primary' }: { value: number; label?: string; tone?: keyof typeof PROGRESS_TONE }) {
  const v = Math.max(0, Math.min(100, Math.round(value)));
  return (
    <div>
      <div className="h-2.5 w-full overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={v} aria-label={label}>
        <div className={cx('h-full rounded-full transition-[width] duration-500', PROGRESS_TONE[tone])} style={{ width: `${v}%` }} />
      </div>
    </div>
  );
}

/** النوافذ المفتوحة بالترتيب: Escape يغلق الأعلى فقط */
const openModals: symbol[] = [];

export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; wide?: boolean }) {
  const { t } = useI18n();
  // آخر دالة إغلاق بدون إعادة تسجيل المستمع مع كل رسم (الترتيب في المكدس يبقى ترتيب الفتح)
  const close = useRef(onClose);
  useLayoutEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    if (!open) return;
    const id = Symbol('modal');
    openModals.push(id);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && openModals[openModals.length - 1] === id) close.current();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      openModals.splice(openModals.indexOf(id), 1);
    };
  }, [open]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 sm:items-center" role="dialog" aria-modal="true" onClick={onClose}>
      <div className={cx('max-h-[90vh] w-full overflow-y-auto rounded-2xl bg-surface p-5 shadow-xl', wide ? 'max-w-2xl' : 'max-w-lg')} onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between gap-4">
          <h2 className="text-lg font-bold">{title}</h2>
          <button type="button" onClick={onClose} className="rounded-lg px-2 py-1 text-muted hover:bg-surface-2" aria-label={t('إغلاق', 'Close')}>
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** عداد رقمي بأزرار − و + مع حقل يقبل الأرقام العربية والهندية. */
export function Stepper({ value, onChange, min, max, id, testId, label }: { value: number; onChange: (n: number) => void; min: number; max: number; id?: string; testId?: string; label?: string }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const commit = (raw: string) => {
    const n = parseInt(normalizeDigits(raw), 10);
    if (Number.isFinite(n) && n >= min && n <= max) onChange(n);
  };
  const btn = 'size-11 shrink-0 rounded-xl border border-border bg-surface text-lg font-bold hover:bg-surface-2 disabled:opacity-40';
  return (
    <div className="flex items-center gap-2">
      <button type="button" className={btn} onClick={() => onChange(Math.max(min, value - 1))} disabled={value <= min} aria-label={label ? `− ${label}` : '−'}>
        −
      </button>
      <input
        id={id}
        data-testid={testId}
        inputMode="numeric"
        className={cx(inputBase, 'num h-11 w-20 min-w-0 text-center')}
        value={draft}
        onChange={(e) => {
          setDraft(e.target.value);
          commit(e.target.value);
        }}
        onBlur={() => setDraft(String(value))}
      />
      <button type="button" className={btn} onClick={() => onChange(Math.min(max, value + 1))} disabled={value >= max} aria-label={label ? `+ ${label}` : '+'}>
        +
      </button>
    </div>
  );
}
