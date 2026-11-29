/**
 * BAYYINAH UI primitives. Logical properties (ms/me/ps/pe/start/end) only, so
 * every component works in Arabic (RTL) and English (LTR) unchanged.
 */
import {
  AlertTriangle,
  CircleHelp,
  CircleSlash,
  Info,
  Loader2,
  Shield,
  ShieldAlert,
  ShieldQuestion,
  XCircle,
} from "lucide-react";
import {
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type TextareaHTMLAttributes,
  forwardRef,
  useEffect,
  useId,
  useRef,
} from "react";

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}

// ── Button ───────────────────────────────────────────────────────────────────

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
const variants: Record<ButtonVariant, string> = {
  primary: "bg-[var(--accent)] text-[var(--on-accent)] hover:brightness-95 font-semibold",
  secondary: "bg-[var(--brand)] text-[var(--on-brand)] hover:opacity-90 font-semibold",
  ghost: "bg-transparent text-[var(--text)] border border-[var(--border)] hover:bg-[var(--surface-2)]",
  danger: "bg-[var(--danger-soft)] text-[var(--danger-ink)] border border-[color-mix(in_srgb,var(--danger-ink)_35%,transparent)] hover:brightness-95 font-semibold",
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: "sm" | "md" | "lg";
  loading?: boolean;
  icon?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "primary", size = "md", loading = false, icon, className, children, disabled, ...rest },
  ref,
) {
  const sizes = { sm: "h-9 px-3.5 text-sm", md: "h-11 px-5 text-[0.95rem]", lg: "h-13 px-7 text-base" };
  return (
    <button
      ref={ref}
      className={cx(
        "pressable inline-flex items-center justify-center gap-2 rounded-full whitespace-nowrap select-none",
        "disabled:opacity-50 disabled:cursor-not-allowed",
        variants[variant],
        sizes[size],
        className,
      )}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? <Loader2 aria-hidden className="size-4 animate-spin motion-reduce:animate-none" /> : icon}
      {children}
    </button>
  );
});

// ── Surfaces ─────────────────────────────────────────────────────────────────

export function Card({ className, children, as: Tag = "section", ...rest }: { className?: string; children: ReactNode; as?: "section" | "div" | "article" | "li" } & Record<string, unknown>) {
  return (
    <Tag
      className={cx("rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow-card)]", className)}
      {...rest}
    >
      {children}
    </Tag>
  );
}

export function Badge({ tone = "neutral", children, className }: { tone?: "neutral" | "accent" | "warn" | "danger"; children: ReactNode; className?: string }) {
  const tones = {
    neutral: "bg-[var(--neutral-soft)] text-[var(--neutral-ink)]",
    accent: "bg-[var(--accent-soft)] text-[var(--accent-ink)]",
    warn: "bg-[var(--warn-soft)] text-[var(--warn-ink)]",
    danger: "bg-[var(--danger-soft)] text-[var(--danger-ink)]",
  };
  return <span className={cx("inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium", tones[tone], className)}>{children}</span>;
}

// ── Risk level: status = icon + label, never colour alone ───────────────────

export type Level = "low_risk" | "needs_verification" | "high_risk" | "insufficient_evidence" | "analysis_unavailable" | "pending";

const LEVEL_STYLE: Record<Level, { cls: string; Icon: typeof Shield }> = {
  // Low risk is deliberately NOT green: a low score is not a guarantee of safety.
  low_risk: { cls: "bg-[var(--neutral-soft)] text-[var(--brand)] border-[var(--border)]", Icon: Shield },
  needs_verification: { cls: "bg-[var(--warn-soft)] text-[var(--warn-ink)] border-[color-mix(in_srgb,var(--warn-ink)_35%,transparent)]", Icon: ShieldQuestion },
  high_risk: { cls: "bg-[var(--danger-soft)] text-[var(--danger-ink)] border-[color-mix(in_srgb,var(--danger-ink)_40%,transparent)]", Icon: ShieldAlert },
  insufficient_evidence: { cls: "bg-[var(--surface-2)] text-[var(--text-2)] border-[var(--border)]", Icon: CircleHelp },
  analysis_unavailable: { cls: "bg-[var(--surface-2)] text-[var(--text-2)] border-[var(--border)]", Icon: CircleSlash },
  pending: { cls: "bg-[var(--surface-2)] text-[var(--text-2)] border-[var(--border)]", Icon: Loader2 },
};

export function LevelBadge({ level, label, size = "md" }: { level: Level; label: string; size?: "sm" | "md" | "lg" }) {
  const { cls, Icon } = LEVEL_STYLE[level];
  const sizes = { sm: "text-xs px-2.5 py-1 gap-1", md: "text-sm px-3.5 py-1.5 gap-1.5", lg: "text-lg px-5 py-2.5 gap-2 font-semibold" };
  return (
    <span className={cx("inline-flex items-center rounded-full border font-medium", cls, sizes[size])}>
      <Icon aria-hidden className={cx(size === "lg" ? "size-6" : "size-4", level === "pending" && "animate-spin motion-reduce:animate-none")} />
      {label}
    </span>
  );
}

// ── Meter: a 0-100 score with decision thresholds and an optional 90% band ───

export function Meter({
  value,
  label,
  thresholds,
  interval,
  valueText,
  muted = false,
}: {
  value: number | null;
  label: string;
  thresholds?: [number, number];
  interval?: [number, number] | null;
  valueText: string;
  muted?: boolean;
}) {
  const pct = value === null ? 0 : Math.round(Math.max(0, Math.min(1, value)) * 100);
  const tone = value === null || muted ? "var(--text-2)" : thresholds && value >= thresholds[1] ? "var(--danger-ink)" : thresholds && value > thresholds[0] ? "var(--warn-ink)" : "var(--brand)";
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="text-[var(--text-2)]">{label}</span>
        <span className="font-semibold tabular-nums text-[var(--text)]">{valueText}</span>
      </div>
      <div
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value === null ? undefined : pct}
        aria-valuetext={valueText}
        className="relative mt-2 h-2.5 rounded-full bg-[var(--surface-2)]"
      >
        {interval && value !== null && (
          <div
            aria-hidden
            className="absolute inset-y-0 rounded-full opacity-25"
            style={{ insetInlineStart: `${interval[0] * 100}%`, width: `${Math.max(1, (interval[1] - interval[0]) * 100)}%`, background: tone }}
          />
        )}
        {value !== null && (
          <div aria-hidden className="meter-fill absolute inset-y-0 start-0 rounded-full" style={{ width: `${Math.max(2, pct)}%`, background: tone }} />
        )}
        {thresholds?.map((t) => (
          <div key={t} aria-hidden className="absolute -inset-y-1 w-0.5 rounded bg-[var(--text-2)] opacity-50" style={{ insetInlineStart: `${t * 100}%` }} />
        ))}
      </div>
    </div>
  );
}

// ── Progress ─────────────────────────────────────────────────────────────────

export function ProgressBar({ value, label }: { value: number; label: string }) {
  const v = Math.max(0, Math.min(100, Math.round(value)));
  return (
    <div>
      <div className="mb-1.5 flex justify-between text-sm">
        <span>{label}</span>
        <span className="tabular-nums text-[var(--text-2)]">{v}%</span>
      </div>
      <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={v} className="h-2 rounded-full bg-[var(--surface-2)]">
        <div className="h-2 rounded-full bg-[var(--accent)] transition-[width] duration-500 ease-out motion-reduce:transition-none" style={{ width: `${v}%` }} />
      </div>
    </div>
  );
}

export function Spinner({ label }: { label: string }) {
  return (
    <span role="status" className="inline-flex items-center gap-2 text-[var(--text-2)]">
      <Loader2 aria-hidden className="size-5 animate-spin motion-reduce:animate-none" />
      <span>{label}</span>
    </span>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cx("animate-pulse motion-reduce:animate-none rounded-xl bg-[var(--surface-2)]", className)} />;
}

// ── Feedback: status / warning / error / info ───────────────────────────────

export function Alert({ tone = "info", title, children, className }: { tone?: "info" | "warn" | "danger" | "neutral"; title?: string; children?: ReactNode; className?: string }) {
  const map = {
    info: { cls: "bg-[var(--accent-soft)] text-[var(--text)] border-[color-mix(in_srgb,var(--accent-ink)_30%,transparent)]", Icon: Info, ink: "text-[var(--accent-ink)]" },
    warn: { cls: "bg-[var(--warn-soft)] text-[var(--text)] border-[color-mix(in_srgb,var(--warn-ink)_35%,transparent)]", Icon: AlertTriangle, ink: "text-[var(--warn-ink)]" },
    danger: { cls: "bg-[var(--danger-soft)] text-[var(--text)] border-[color-mix(in_srgb,var(--danger-ink)_35%,transparent)]", Icon: XCircle, ink: "text-[var(--danger-ink)]" },
    neutral: { cls: "bg-[var(--surface-2)] text-[var(--text)] border-[var(--border)]", Icon: Info, ink: "text-[var(--text-2)]" },
  }[tone];
  return (
    <div role={tone === "danger" ? "alert" : "status"} className={cx("flex gap-3 rounded-2xl border p-4 text-sm", map.cls, className)}>
      <map.Icon aria-hidden className={cx("mt-0.5 size-5 shrink-0", map.ink)} />
      <div className="min-w-0">
        {title && <p className="font-semibold">{title}</p>}
        {children && <div className={cx(title && "mt-1", "text-[var(--text-2)]")}>{children}</div>}
      </div>
    </div>
  );
}

export function EmptyState({ icon, title, body, action }: { icon?: ReactNode; title: string; body?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 rounded-[var(--radius-card)] border border-dashed border-[var(--border)] px-6 py-12 text-center">
      {icon && <div className="text-[var(--accent-ink)]">{icon}</div>}
      <p className="font-semibold">{title}</p>
      {body && <p className="max-w-md text-sm text-[var(--text-2)]">{body}</p>}
      {action}
    </div>
  );
}

// ── Forms ────────────────────────────────────────────────────────────────────

export function Field({ label, hint, error, children, id }: { label: string; hint?: string; error?: string | null; id: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium">
        {label}
      </label>
      {children}
      {hint && !error && (
        <p id={`${id}-hint`} className="text-xs text-[var(--text-2)]">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="text-xs font-medium text-[var(--danger-ink)]">
          {error}
        </p>
      )}
    </div>
  );
}

const inputCls =
  "w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 text-[var(--text)] placeholder:text-[var(--text-2)] focus:border-[var(--focus)] focus:outline-none focus:ring-2 focus:ring-[color-mix(in_srgb,var(--focus)_30%,transparent)] aria-[invalid=true]:border-[var(--danger-ink)]";

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }>(function Input(
  { className, invalid, id, ...rest },
  ref,
) {
  return (
    <input
      ref={ref}
      id={id}
      aria-invalid={invalid || undefined}
      aria-describedby={id ? `${id}-hint ${id}-error` : undefined}
      className={cx(inputCls, "h-11", className)}
      {...rest}
    />
  );
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement> & { invalid?: boolean }>(function Textarea(
  { className, invalid, id, ...rest },
  ref,
) {
  return <textarea ref={ref} id={id} aria-invalid={invalid || undefined} aria-describedby={id ? `${id}-hint ${id}-error` : undefined} className={cx(inputCls, "min-h-32", className)} {...rest} />;
});

export function Checkbox({ label, checked, onChange, id, required }: { label: ReactNode; checked: boolean; onChange: (v: boolean) => void; id?: string; required?: boolean }) {
  const auto = useId();
  const cid = id ?? auto;
  return (
    <div className="flex items-start gap-3">
      <input
        id={cid}
        type="checkbox"
        checked={checked}
        required={required}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-1 size-5 shrink-0 accent-[var(--accent-ink)]"
      />
      <label htmlFor={cid} className="text-sm leading-6">
        {label}
      </label>
    </div>
  );
}

// ── Dialog (confirmation for destructive actions only) ───────────────────────

export function ConfirmDialog({
  open,
  title,
  body,
  confirmLabel,
  cancelLabel,
  onConfirm,
  onCancel,
  busy,
  children,
}: {
  open: boolean;
  title: string;
  body: string;
  confirmLabel: string;
  cancelLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
  busy?: boolean;
  children?: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
      aria-labelledby="confirm-title"
      className="m-auto w-[min(92vw,28rem)] rounded-[var(--radius-card)] border border-[var(--border)] bg-[var(--surface)] p-0 text-[var(--text)] shadow-2xl backdrop:bg-black/50"
    >
      <div className="space-y-4 p-6">
        <h2 id="confirm-title" className="text-lg font-semibold">
          {title}
        </h2>
        <p className="text-sm text-[var(--text-2)]">{body}</p>
        {children}
        <div className="flex flex-wrap justify-end gap-2 pt-2">
          <Button variant="ghost" onClick={onCancel} autoFocus>
            {cancelLabel}
          </Button>
          <Button variant="danger" onClick={onConfirm} loading={busy}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </dialog>
  );
}

// ── Brand ────────────────────────────────────────────────────────────────────

/** The original logo artwork, never recoloured; it sits on a light plate in dark mode. */
export function Logo({ size = 40, withWordmark = true, label }: { size?: number; withWordmark?: boolean; label: string }) {
  return (
    <span className="inline-flex items-center gap-2.5" aria-label={label} role="img">
      <span className="logo-plate inline-flex overflow-hidden" style={{ width: size * 0.89, height: size }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/bayyinah-mark.png" alt="" width={Math.round(size * 0.89)} height={size} className="h-full w-full object-contain" />
      </span>
      {withWordmark && (
        <span className="logo-plate inline-flex overflow-hidden px-1" style={{ height: size }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/bayyinah-wordmark.png" alt="" height={size} className="h-full w-auto object-contain" />
        </span>
      )}
    </span>
  );
}

export function pct(v: number | null | undefined): string {
  return v === null || v === undefined ? "—" : `${Math.round(v * 100)}`;
}
