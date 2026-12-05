'use client';
import { forwardRef, useId, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Info, Loader2, OctagonAlert } from 'lucide-react';

export function cx(...c: (string | false | null | undefined)[]): string {
  return c.filter(Boolean).join(' ');
}

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'gold';
const VARIANTS: Record<Variant, string> = {
  primary: 'bg-primary text-primary-fg hover:brightness-110 shadow-sm',
  secondary: 'bg-surface text-fg border border-line hover:bg-surface-2',
  ghost: 'text-fg hover:bg-surface-2',
  danger: 'bg-danger text-white hover:brightness-110',
  gold: 'bg-zill-gold text-zill-dark hover:brightness-105',
};

export const Button = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md' | 'lg'; loading?: boolean }>(
  function Button({ variant = 'primary', size = 'md', loading, className, children, disabled, ...rest }, ref) {
    const sizes = { sm: 'h-9 px-3 text-sm gap-1.5', md: 'h-11 px-4 text-[15px] gap-2', lg: 'h-12 px-6 text-base gap-2' };
    return (
      <button
        ref={ref}
        className={cx('inline-flex items-center justify-center rounded-xl font-semibold transition disabled:cursor-not-allowed disabled:opacity-50', VARIANTS[variant], sizes[size], className)}
        disabled={disabled || loading}
        aria-busy={loading || undefined}
        {...rest}
      >
        {loading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
        {children}
      </button>
    );
  },
);

export function Card({ className, children, as: As = 'section', ...rest }: { className?: string; children: ReactNode; as?: 'section' | 'div' | 'article' | 'aside' } & React.HTMLAttributes<HTMLElement>) {
  return (
    <As className={cx('rounded-[var(--radius-card)] border border-line bg-surface p-4 md:p-5', className)} {...rest}>
      {children}
    </As>
  );
}

export function CardTitle({ children, icon, className, as: As = 'h2' }: { children: ReactNode; icon?: ReactNode; className?: string; as?: 'h2' | 'h3' }) {
  return (
    <As className={cx('mb-3 flex items-center gap-2 text-base font-semibold text-fg', className)}>
      {icon ? <span className="text-accent" aria-hidden>{icon}</span> : null}
      {children}
    </As>
  );
}

type Tone = 'neutral' | 'primary' | 'gold' | 'success' | 'warning' | 'danger' | 'sun' | 'shade' | 'unknown';
const TONES: Record<Tone, string> = {
  neutral: 'bg-surface-2 text-muted border-line',
  primary: 'bg-primary/10 text-primary border-primary/25 dark:text-zill-success',
  gold: 'bg-accent-soft text-accent border-accent/30',
  success: 'bg-shade/12 text-shade border-shade/30',
  warning: 'bg-warning-bg text-warning-fg border-warning-fg/20',
  danger: 'bg-danger/10 text-danger border-danger/30',
  sun: 'bg-sun/12 text-sun border-sun/30',
  shade: 'bg-shade/12 text-shade border-shade/30',
  unknown: 'bg-unknown/12 text-muted border-unknown/30',
};

export function Badge({ tone = 'neutral', children, className, icon }: { tone?: Tone; children: ReactNode; className?: string; icon?: ReactNode }) {
  return (
    <span className={cx('inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold', TONES[tone], className)}>
      {icon}
      {children}
    </span>
  );
}

export function Spinner({ label }: { label: string }) {
  return (
    <span role="status" className="inline-flex items-center gap-2 text-sm text-muted">
      <Loader2 className="size-4 animate-spin" aria-hidden />
      {label}
    </span>
  );
}

export function Alert({ tone = 'info', title, children, className, action }: { tone?: 'info' | 'warning' | 'danger' | 'success'; title?: ReactNode; children?: ReactNode; className?: string; action?: ReactNode }) {
  const icon = { info: Info, warning: AlertTriangle, danger: OctagonAlert, success: CheckCircle2 }[tone];
  const Icon = icon;
  const styles = {
    info: 'border-line bg-surface-2 text-fg',
    warning: 'border-warning-fg/20 bg-warning-bg text-warning-fg',
    danger: 'border-danger/30 bg-danger/10 text-fg',
    success: 'border-shade/30 bg-shade/10 text-fg',
  }[tone];
  return (
    <div role={tone === 'danger' ? 'alert' : 'note'} className={cx('flex gap-3 rounded-xl border p-3 text-sm', styles, className)}>
      <Icon className={cx('mt-0.5 size-4 shrink-0', tone === 'danger' ? 'text-danger' : tone === 'success' ? 'text-shade' : '')} aria-hidden />
      <div className="min-w-0 flex-1 space-y-1">
        {title ? <p className="font-semibold">{title}</p> : null}
        {children ? <div className="leading-relaxed">{children}</div> : null}
        {action}
      </div>
    </div>
  );
}

export function Switch({ checked, onChange, label, description, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; description?: string; disabled?: boolean }) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-4 py-2">
      <div className="min-w-0">
        <label htmlFor={id} className="block text-sm font-medium text-fg">
          {label}
        </label>
        {description ? <p className="mt-0.5 text-xs text-muted">{description}</p> : null}
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cx('relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition', checked ? 'border-primary bg-primary' : 'border-line bg-surface-2', disabled && 'opacity-50')}
      >
        <span className={cx('inline-block size-5 rounded-full bg-white shadow transition-transform', checked ? 'translate-x-[1.375rem] rtl:-translate-x-[1.375rem]' : 'translate-x-1 rtl:-translate-x-1')} />
      </button>
    </div>
  );
}

export function Segmented<T extends string>({ value, onChange, options, label, size = 'md' }: { value: T; onChange: (v: T) => void; options: { value: T; label: string; icon?: ReactNode }[]; label: string; size?: 'sm' | 'md' }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex w-full flex-wrap gap-1 rounded-xl border border-line bg-surface-2 p-1">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cx(
            'inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 font-medium transition',
            size === 'sm' ? 'h-8 text-xs' : 'h-10 text-sm',
            value === o.value ? 'bg-primary text-primary-fg shadow-sm' : 'text-muted hover:text-fg',
          )}
        >
          {o.icon}
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Field({ label, htmlFor, children, hint }: { label: string; htmlFor: string; children: ReactNode; hint?: string }) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={htmlFor} className="block text-sm font-medium text-fg">
        {label}
      </label>
      {children}
      {hint ? <p className="text-xs text-muted">{hint}</p> : null}
    </div>
  );
}

export const inputClass =
  'h-11 w-full rounded-xl border border-line bg-surface px-3 text-[15px] text-fg placeholder:text-muted focus:border-zill-gold focus:outline-none focus-visible:outline-3 focus-visible:outline-[var(--focus)]';

export function Kpi({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: ReactNode; tone?: 'sun' | 'shade' | 'unknown' | 'danger' | 'default' }) {
  const color = { sun: 'text-sun', shade: 'text-shade', unknown: 'text-muted', danger: 'text-danger', default: 'text-fg' }[tone ?? 'default'];
  return (
    <div className="rounded-xl border border-line bg-surface-2 p-3">
      <p className="text-xs text-muted">{label}</p>
      <p className={cx('mt-1 text-xl font-bold', color)}>{value}</p>
      {hint ? <p className="mt-0.5 text-xs text-muted">{hint}</p> : null}
    </div>
  );
}

export function PageHeader({ title, subtitle, actions, icon }: { title: string; subtitle?: string; actions?: ReactNode; icon?: ReactNode }) {
  return (
    <header className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold text-fg md:text-[28px]">
          {icon ? <span className="text-accent" aria-hidden>{icon}</span> : null}
          {title}
        </h1>
        {subtitle ? <p className="mt-1 max-w-3xl text-sm text-muted">{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </header>
  );
}
