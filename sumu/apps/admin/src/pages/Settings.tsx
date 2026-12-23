import type { AdminMeDto, AdminSettingDto } from '@sumu/contracts';
import {
  type CivilDateTime,
  civilAt,
  formatMinor,
  instantOf,
  parseAmountInput,
  RIYADH,
} from '@sumu/economy';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, can, messageOf } from '../api.ts';
import { at, count, effective, money } from '../format.ts';
import { FIELD, impactOf, label } from '../labels.ts';
import { Badge, Button, Dialog, Field, Loading, Panel, Problem, Reason } from '../ui.tsx';

/** حقل واحد من القيمة. المبالغ تُعرض وتُكتب بالريال وتُحفظ بالهللة. */
interface Part {
  readonly name: string;
  readonly label: string;
  readonly kind: 'money' | 'number' | 'text';
}

const isMoney = (name: string, value: unknown) =>
  /minor$/i.test(name) && typeof value === 'string' && /^\d+$/.test(value);

function partsOf(key: string, value: unknown): readonly Part[] {
  const part = (name: string, title: string, item: unknown): Part => ({
    name,
    label: title,
    kind: isMoney(name, item) ? 'money' : typeof item === 'number' ? 'number' : 'text',
  });
  if (value !== null && typeof value === 'object') {
    const order = Object.keys(FIELD);
    return Object.entries(value)
      .sort(([a], [b]) => order.indexOf(a) - order.indexOf(b))
      .map(([name, item]) => part(name, FIELD[name] ?? name, item));
  }
  return [part(key, 'القيمة', value)];
}

const isPlain = (value: unknown) => value === null || typeof value !== 'object';
const read = (value: unknown, name: string): unknown =>
  isPlain(value) ? value : (value as Record<string, unknown>)[name];

function show(part: Part, value: unknown): string {
  if (part.kind === 'money') return money(String(value));
  return typeof value === 'number' ? count(value) : String(value);
}

const describe = (key: string, value: unknown) =>
  partsOf(key, value)
    .map((part) => {
      const text = show(part, read(value, part.name));
      return isPlain(value) ? text : `${part.label}: ${text}`;
    })
    .join('، ');

export function Settings({ me }: { readonly me: AdminMeDto }) {
  const [editing, setEditing] = useState<{ setting: AdminSettingDto; from: unknown } | null>(null);
  const query = useQuery({ queryKey: ['settings'], queryFn: () => api('adminSettings', {}) });
  if (query.data === undefined) {
    return query.isError ? (
      <Problem error={query.error} onRetry={() => void query.refetch()} />
    ) : (
      <Loading />
    );
  }
  const writable = can(me, 'settings.write');
  const groups = [
    {
      status: 'proposed',
      title: 'قيم مقترحة',
      note: 'تتغير من هنا بإصدار جديد وسبب وموعد سريان. الإصدارات السابقة تبقى في السجل.',
    },
    {
      status: 'approved',
      title: 'قيم معتمدة',
      note: 'معتمدة في وثيقة سُمُوّ. ما تتغير من اللوحة، وتغييرها يكون بقرار مسجل في ملف القرارات.',
    },
  ] as const;
  return (
    <>
      {groups.map((group) => (
        <Panel key={group.status} title={group.title}>
          <p className="muted">{group.note}</p>
          <ul className="settings">
            {query.data.settings
              .filter((setting) => setting.status === group.status)
              .map((setting) => (
                <Setting
                  key={setting.key}
                  setting={setting}
                  onEdit={
                    writable && setting.status === 'proposed'
                      ? (from) => setEditing({ setting, from })
                      : undefined
                  }
                />
              ))}
          </ul>
        </Panel>
      ))}
      {editing === null ? null : (
        <Editor
          key={`${editing.setting.key}:${editing.setting.version}`}
          setting={editing.setting}
          from={editing.from}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}

function Setting({
  setting,
  onEdit,
}: {
  readonly setting: AdminSettingDto;
  readonly onEdit: ((from: unknown) => void) | undefined;
}) {
  return (
    <li data-key={setting.key}>
      <div className="setting">
        <div>
          <strong>{setting.label}</strong>{' '}
          <Badge tone={setting.status === 'approved' ? 'good' : 'plain'}>
            {label(setting.status)}
          </Badge>
          <p>{describe(setting.key, setting.value)}</p>
          <small>
            إصدار {setting.version}، المصدر: {setting.source}
          </small>
          {setting.scheduled === null ? null : (
            <p className="note warn">
              مجدول: {describe(setting.key, setting.scheduled.value)} من{' '}
              {at(setting.scheduled.effectiveFrom)}
            </p>
          )}
        </div>
        {onEdit === undefined ? null : (
          <Button kind="plain" onClick={() => onEdit(setting.value)}>
            غيّر القيمة
          </Button>
        )}
      </div>
      {setting.history.length < 2 ? null : (
        <details>
          <summary>الإصدارات السابقة ({setting.history.length})</summary>
          <ul className="history">
            {setting.history.map((entry) => (
              <li key={entry.version}>
                <span>
                  إصدار {entry.version}: {describe(setting.key, entry.value)}
                </span>
                <small>
                  {effective(entry.effectiveFrom)}، {entry.by ?? 'القيمة الأولى'}
                  {entry.reason === null ? '' : `، ${entry.reason}`}
                </small>
                {onEdit === undefined || entry.version === setting.version ? null : (
                  <Button kind="plain" onClick={() => onEdit(entry.value)}>
                    رجّع هذه القيمة
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </li>
  );
}

const pad = (value: number) => String(value).padStart(2, '0');
const toLocal = ({ year, month, day, hour, minute }: CivilDateTime) =>
  `${year}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}`;

function parse(part: Part, text: string): string | number | null {
  if (part.kind === 'money') {
    const result = parseAmountInput(text);
    return result.ok ? result.minor.toString() : null;
  }
  if (part.kind === 'number') return /^\d{1,9}$/.test(text.trim()) ? Number(text) : null;
  return text.trim() === '' ? null : text.trim();
}

function Editor({
  setting,
  from,
  onClose,
}: {
  readonly setting: AdminSettingDto;
  readonly from: unknown;
  readonly onClose: () => void;
}) {
  const client = useQueryClient();
  const parts = partsOf(setting.key, setting.value);
  const [texts, setTexts] = useState<Readonly<Record<string, string>>>(() =>
    Object.fromEntries(
      parts.map((part) => {
        const value = read(from, part.name);
        return [
          part.name,
          part.kind === 'money'
            ? formatMinor(BigInt(String(value)), 'SAR', { decimals: 'auto' })
            : String(value),
        ];
      }),
    ),
  );
  const [later, setLater] = useState(false);
  const [time, setTime] = useState(() =>
    toLocal(civilAt(new Date(Date.now() + 86_400_000), RIYADH)),
  );
  const [reason, setReason] = useState('');

  const values = parts.map((part) => [part.name, parse(part, texts[part.name] ?? '')] as const);
  const valid = values.every(([, value]) => value !== null);
  const next: unknown = isPlain(setting.value) ? values[0]?.[1] : Object.fromEntries(values);
  const same = valid && JSON.stringify(next) === JSON.stringify(setting.value);

  const effectiveFrom = () => {
    if (!later) return null;
    const [date = '', clock = ''] = time.split('T');
    const [year = 0, month = 0, day = 0] = date.split('-').map(Number);
    const [hour = 0, minute = 0] = clock.split(':').map(Number);
    return instantOf({ year, month, day, hour, minute, second: 0 }, RIYADH).toISOString();
  };

  const save = useMutation({
    mutationFn: () =>
      api('adminChangeSetting', {
        params: { key: setting.key },
        body: {
          value: next,
          expectedVersion: setting.history[0]?.version ?? setting.version,
          effectiveFrom: effectiveFrom(),
          reason: reason.trim(),
        },
      }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['settings'] });
      onClose();
    },
  });

  return (
    <Dialog title={setting.label} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate();
        }}
      >
        {parts.map((part) => (
          <Field
            key={part.name}
            label={part.kind === 'money' ? `${part.label} (ر.س)` : part.label}
            name={part.name}
            dir="ltr"
            inputMode={part.kind === 'text' ? 'text' : 'decimal'}
            value={texts[part.name] ?? ''}
            onChange={(event) =>
              setTexts((current) => ({ ...current, [part.name]: event.target.value }))
            }
            error={parse(part, texts[part.name] ?? '') === null ? 'قيمة غير صحيحة' : null}
            hint={`الحالية: ${show(part, read(setting.value, part.name))}`}
          />
        ))}
        <fieldset>
          <legend>موعد السريان</legend>
          <label>
            <input type="radio" checked={!later} onChange={() => setLater(false)} /> الحين
          </label>
          <label>
            <input type="radio" checked={later} onChange={() => setLater(true)} /> في موعد
          </label>
          {later ? (
            <Field
              label="التاريخ والوقت بتوقيت الرياض"
              type="datetime-local"
              name="effective"
              value={time}
              onChange={(event) => setTime(event.target.value)}
            />
          ) : null}
        </fieldset>
        <p className="note">{impactOf(setting.key)}</p>
        <Reason value={reason} onChange={setReason} min={10} />
        {save.isError ? <p className="error">{messageOf(save.error)}</p> : null}
        <Button
          type="submit"
          busy={save.isPending}
          disabled={!valid || same || reason.trim().length < 10}
        >
          {same ? 'القيمة نفسها' : 'احفظ إصدار جديد'}
        </Button>
      </form>
    </Dialog>
  );
}
