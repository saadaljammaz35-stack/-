'use client';
import { forwardRef, useId, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Info, Loader2, OctagonAlert } from 'lucide-react';

export function cx(...c: (string | false | null | undefined)[]): string {
  return c.filter(Boolean).join(' ');
}

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'gold';
// iOS-style capsule buttons: filled (tint), gray (fill), plain (tinted text).
const VARIANTS: Record<Variant, string> = {
  primary: 'bg-primary text-primary-fg hover:brightness-110',
  secondary: 'bg-fill text-tint hover:brightness-95 contrast-more:border contrast-more:border-fg',
  ghost: 'text-tint hover:bg-fill',
  danger: 'bg-danger text-white hover:brightness-110',
  gold: 'bg-zill-gold text-zill-dark hover:brightness-105',
};

export const Button = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md' | 'lg'; loading?: boolean }>(
  function Button({ variant = 'primary', size = 'md', loading, className, children, disabled, ...rest }, ref) {
    const sizes = { sm: 'h-9 px-3.5 text-sm gap-1.5', md: 'h-11 px-5 text-[15px] gap-2', lg: 'h-[3.25rem] px-6 text-[17px] gap-2' };
    return (
      <button
        ref={ref}
        className={cx('pressable inline-flex items-center justify-center rounded-full font-semibold disabled:cursor-not-allowed disabled:opacity-40', VARIANTS[variant], sizes[size], className)}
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
    <As className={cx('rounded-[var(--radius-card)] border border-transparent bg-surface p-4 contrast-more:border-line md:p-5', className)} {...rest}>
      {children}
    </As>
  );
}

export function CardTitle({ children, icon, className, as: As = 'h2' }: { children: ReactNode; icon?: ReactNode; className?: string; as?: 'h2' | 'h3' }) {
  return (
    <As className={cx('mb-3 flex items-center gap-2 text-[17px] font-semibold text-fg', className)}>
      {icon ? <span className="text-tint" aria-hidden>{icon}</span> : null}
      {children}
    </As>
  );
}

type Tone = 'neutral' | 'primary' | 'gold' | 'success' | 'warning' | 'danger' | 'sun' | 'shade' | 'unknown';
const TONES: Record<Tone, string> = {
  neutral: 'bg-fill text-muted',
  primary: 'bg-tint/12 text-tint',
  gold: 'bg-accent-soft text-accent',
  success: 'bg-shade/12 text-shade',
  warning: 'bg-warning-bg text-warning-fg',
  danger: 'bg-danger/10 text-danger',
  sun: 'bg-sun/12 text-sun',
  shade: 'bg-shade/12 text-shade',
  unknown: 'bg-unknown/12 text-muted',
};

export function Badge({ tone = 'neutral', children, className, icon }: { tone?: Tone; children: ReactNode; className?: string; icon?: ReactNode }) {
  return (
    <span className={cx('inline-flex items-center gap-1 rounded-full border border-transparent px-2.5 py-0.5 text-xs font-semibold contrast-more:border-current', TONES[tone], className)}>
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
    info: 'bg-fill text-fg',
    warning: 'bg-warning-bg text-warning-fg',
    danger: 'bg-danger/10 text-fg',
    success: 'bg-shade/10 text-fg',
  }[tone];
  return (
    <div role={tone === 'danger' ? 'alert' : 'note'} className={cx('flex gap-3 rounded-2xl border border-transparent p-3.5 text-sm contrast-more:border-current', styles, className)}>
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
        <label htmlFor={id} className="block text-[15px] text-fg">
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
        className={cx(
          'relative inline-flex h-[31px] w-[51px] shrink-0 items-center rounded-full border border-transparent transition-colors duration-200 contrast-more:border-fg',
          checked ? 'bg-[var(--switch-on)]' : 'bg-fill',
          disabled && 'opacity-50',
        )}
      >
        <span
          className={cx(
            'inline-block size-[27px] rounded-full bg-white shadow-[0_3px_8px_rgba(0,0,0,0.15),0_1px_1px_rgba(0,0,0,0.16)] transition-transform duration-300 ease-[cubic-bezier(0.3,1.3,0.5,1)]',
            checked ? 'translate-x-[22px] rtl:-translate-x-[22px]' : 'translate-x-[2px] rtl:-translate-x-[2px]',
          )}
        />
      </button>
    </div>
  );
}

export function Segmented<T extends string>({ value, onChange, options, label, size = 'md' }: { value: T; onChange: (v: T) => void; options: { value: T; label: string; icon?: ReactNode }[]; label: string; size?: 'sm' | 'md' }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex w-full gap-0.5 overflow-x-auto rounded-full border border-transparent bg-fill p-[3px] [scrollbar-width:none] contrast-more:border-line">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cx(
            'pressable inline-flex flex-1 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-3 font-medium',
            size === 'sm' ? 'h-8 text-xs' : 'h-9 text-sm',
            value === o.value
              ? 'bg-white font-semibold text-fg shadow-[0_3px_8px_rgba(0,0,0,0.12),0_1px_1px_rgba(0,0,0,0.04)] dark:bg-[#636366] contrast-more:ring-1 contrast-more:ring-fg'
              : 'text-fg/80 hover:text-fg',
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
      <label htmlFor={htmlFor} className="block text-[13px] font-medium text-muted">
        {label}
      </label>
      {children}
      {hint ? <p className="text-xs text-muted">{hint}</p> : null}
    </div>
  );
}

export const inputClass =
  'h-11 w-full rounded-xl border border-transparent bg-fill px-3 text-[16px] text-fg placeholder:text-muted contrast-more:border-line focus:outline-none focus-visible:outline-3 focus-visible:outline-[var(--focus)]';

export function Kpi({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: ReactNode; tone?: 'sun' | 'shade' | 'unknown' | 'danger' | 'default' }) {
  const color = { sun: 'text-sun', shade: 'text-shade', unknown: 'text-muted', danger: 'text-danger', default: 'text-fg' }[tone ?? 'default'];
  return (
    <div className="rounded-2xl bg-surface-2 p-3">
      <p className="text-xs text-muted">{label}</p>
      <p className={cx('mt-1 text-[22px] font-bold leading-tight', color)}>{value}</p>
      {hint ? <p className="mt-0.5 text-xs text-muted">{hint}</p> : null}
    </div>
  );
}

export function PageHeader({ title, subtitle, actions, icon }: { title: string; subtitle?: string; actions?: ReactNode; icon?: ReactNode }) {
  return (
    <header className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="large-title flex items-center gap-2 text-fg">
          {icon ? <span className="text-tint [&_svg]:size-7" aria-hidden>{icon}</span> : null}
          {title}
        </h1>
        {subtitle ? <p className="mt-1.5 max-w-3xl text-[15px] leading-relaxed text-muted">{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </header>
  );
}
