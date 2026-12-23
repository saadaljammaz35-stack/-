import {
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  useEffect,
  useId,
  useRef,
} from 'react';
import { messageOf } from './api.ts';

export function Button({
  kind = 'primary',
  busy = false,
  children,
  disabled,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  readonly kind?: 'primary' | 'plain' | 'danger';
  readonly busy?: boolean;
}) {
  return (
    <button
      type="button"
      {...rest}
      className={`button ${kind}`}
      disabled={disabled === true || busy}
      aria-busy={busy}
    >
      {busy ? 'لحظة…' : children}
    </button>
  );
}

export function Field({
  label,
  hint,
  error,
  ...input
}: InputHTMLAttributes<HTMLInputElement> & {
  readonly label: string;
  readonly hint?: string;
  readonly error?: string | null;
}) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        {...input}
        aria-invalid={error ? true : undefined}
        aria-describedby={error || hint ? `${id}-note` : undefined}
      />
      {error || hint ? (
        <small id={`${id}-note`} className={error ? 'error' : ''}>
          {error ?? hint}
        </small>
      ) : null}
    </div>
  );
}

export function Reason({
  value,
  onChange,
  min,
}: {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly min: number;
}) {
  return (
    <Field
      label="السبب"
      name="reason"
      required
      minLength={min}
      maxLength={300}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      hint={`يُحفظ في السجل باسمك ولا يتعدل. ${min} أحرف على الأقل.`}
    />
  );
}

export function Panel({
  title,
  action,
  children,
}: {
  readonly title?: string;
  readonly action?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <section className="panel">
      {title === undefined ? null : (
        <header>
          <h2>{title}</h2>
          {action}
        </header>
      )}
      {children}
    </section>
  );
}

export function Stat({
  label,
  value,
  note,
  bad = false,
}: {
  readonly label: string;
  readonly value: ReactNode;
  readonly note?: string;
  readonly bad?: boolean;
}) {
  return (
    <div className={bad ? 'stat bad' : 'stat'}>
      <span>{label}</span>
      <strong>{value}</strong>
      {note === undefined ? null : <small>{note}</small>}
    </div>
  );
}

export function Badge({
  tone = 'plain',
  children,
}: {
  readonly tone?: 'plain' | 'good' | 'warn' | 'bad';
  readonly children: ReactNode;
}) {
  return <span className={`badge ${tone}`}>{children}</span>;
}

export function Table({
  head,
  children,
  empty,
}: {
  readonly head: readonly string[];
  readonly children: readonly ReactNode[];
  readonly empty: string;
}) {
  if (children.length === 0) return <p className="empty">{empty}</p>;
  return (
    <div className="scroll">
      <table>
        <thead>
          <tr>
            {head.map((title) => (
              <th key={title} scope="col">
                {title}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

export function Problem({
  error,
  onRetry,
}: {
  readonly error: unknown;
  readonly onRetry?: () => void;
}) {
  return (
    <div className="problem" role="alert">
      <span>{messageOf(error)}</span>
      {onRetry === undefined ? null : (
        <Button kind="plain" onClick={onRetry}>
          جرّب مرة ثانية
        </Button>
      )}
    </div>
  );
}

export const Loading = () => (
  <p className="empty" role="status">
    نحمّل…
  </p>
);

/** نافذة المتصفح الأصلية: تحبس التركيز، وتُغلق بزر الهروب، ويقرؤها قارئ الشاشة نافذةً. */
export function Dialog({
  title,
  onClose,
  children,
}: {
  readonly title: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog ref={ref} aria-labelledby={id} onCancel={onClose}>
      <header>
        <h2 id={id}>{title}</h2>
        <Button kind="plain" onClick={onClose}>
          إغلاق
        </Button>
      </header>
      {children}
    </dialog>
  );
}
