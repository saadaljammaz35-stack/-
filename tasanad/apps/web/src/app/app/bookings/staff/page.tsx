'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { addDaysToDate, formatClock, isIsoDate, normalizeDigits, parseClock, riyadhDateOf, riyadhMidnight } from '@tasanad/domain';
import { useI18n } from '@/i18n';
import { api, ApiError } from '@/lib/api';
import { durationText, riyadhIso, serviceName, staffName, useBookingFormat, type BookableService } from '@/lib/bookings';
import { useAllowedBranches } from '@/components/filters';
import { BookingsTabs, TimeText } from '@/components/bookings';
import { Alert, Badge, Button, Card, Empty, ErrorState, Field, Input, Loading, Modal, Num, PageHeader, Select } from '@/components/ui';

interface Period {
  weekday: number;
  startMin: number;
  endMin: number;
}
interface Block {
  id: string;
  startsAt: string;
  endsAt: string;
  reason: string | null;
}
interface Resource {
  id: string;
  branchId: string;
  branchName: string;
  nameAr: string;
  nameEn: string | null;
  customHours: boolean;
  onlineBookable: boolean;
  active: boolean;
  sort: number;
  serviceIds: string[];
  hours: Period[];
  blocks: Block[];
  upcomingCount: number;
}
interface ResourcesResult {
  resources: Resource[];
  services: Record<string, BookableService[]>;
}

const DAYS: [string, string][] = [
  ['الأحد', 'Sunday'],
  ['الاثنين', 'Monday'],
  ['الثلاثاء', 'Tuesday'],
  ['الأربعاء', 'Wednesday'],
  ['الخميس', 'Thursday'],
  ['الجمعة', 'Friday'],
  ['السبت', 'Saturday'],
];

/** نص فترة الدقائق: ٢٤:٠٠ تظهر ٠٠:٠٠ (منتصف الليل) */
const clockText = (m: number) => formatClock(m % 1440);

export default function BookingStaffPage() {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const branches = useAllowedBranches();
  const [branchId, setBranchId] = useState('');
  const q = useQuery<ResourcesResult>({ queryKey: ['booking-resources', branchId || 'all'], queryFn: () => api(`/bookings/resources${branchId ? `?branchId=${branchId}` : ''}`) });
  const [editing, setEditing] = useState<Resource | 'new' | null>(null);
  const [blocking, setBlocking] = useState<Resource | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);

  function changed() {
    void qc.invalidateQueries({ queryKey: ['booking-resources'] });
    void qc.invalidateQueries({ queryKey: ['bookings-day'] });
    void qc.invalidateQueries({ queryKey: ['booking-slots'] });
  }

  async function removeBlock(id: string) {
    setRemoveError(null);
    try {
      await api(`/bookings/blocks/${id}/remove`, { body: {} });
      changed();
    } catch (e) {
      setRemoveError(e instanceof ApiError ? e.text(locale) : t('صار خطأ', 'Something went wrong'));
    }
  }

  return (
    <>
      <PageHeader
        title={t('الحجوزات', 'Bookings')}
        subtitle={t('الموظفون اللي يقدّمون الخدمات، وأوقات عملهم وإجازاتهم.', 'Staff who provide services, with their working hours and time off.')}
        actions={
          <Button onClick={() => setEditing('new')} disabled={branches.length === 0} data-testid="resource-new">
            {t('موظف جديد', 'New staff member')}
          </Button>
        }
      />
      <BookingsTabs />
      {branches.length > 1 && (
        <div className="mb-4">
          <Select aria-label={t('الفرع', 'Branch')} className="h-10 w-48" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
            <option value="">{t('كل الفروع', 'All branches')}</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.nameAr}
              </option>
            ))}
          </Select>
        </div>
      )}
      {removeError && (
        <div className="mb-4">
          <Alert tone="danger">{removeError}</Alert>
        </div>
      )}
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : q.data.resources.length === 0 ? (
        <Empty title={t('ما أضفت موظفين للحجز للحين', 'No bookable staff yet')}>
          {t('أضف كل موظف يقدّم خدمات، واختر خدماته وأوقاته. الخدمة لازم تكون منتج بنوع «خدمة» ولها مدة.', 'Add each staff member who provides services and choose their services and hours. A service must be a product of type “Service” with a duration.')}
        </Empty>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {q.data.resources.map((r) => (
            <ResourceCard key={r.id} r={r} services={q.data.services[r.branchId] ?? []} onEdit={() => setEditing(r)} onBlock={() => setBlocking(r)} onRemoveBlock={removeBlock} />
          ))}
        </div>
      )}
      {editing && q.data && (
        <ResourceModal
          resource={editing === 'new' ? null : editing}
          defaultBranchId={branchId || branches[0]?.id || ''}
          branches={branches}
          services={q.data.services}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            changed();
          }}
        />
      )}
      {blocking && (
        <BlockModal
          resource={blocking}
          onClose={() => setBlocking(null)}
          onSaved={() => {
            setBlocking(null);
            changed();
          }}
        />
      )}
    </>
  );
}

/** نص الإجازة: أيام كاملة («الأحد، 20 ديسمبر 2026» أو «20 ديسمبر – 22 ديسمبر») أو ساعات محددة */
function blockLabel(k: { startsAt: string; endsAt: string }, f: ReturnType<typeof useBookingFormat>): string {
  const s = new Date(k.startsAt).getTime();
  const e = new Date(k.endsAt).getTime();
  const sd = riyadhDateOf(s);
  const ed = riyadhDateOf(e);
  if (s === riyadhMidnight(sd) && e === riyadhMidnight(ed)) {
    // الأيام الكاملة تنحفظ من منتصف ليل أول يوم إلى منتصف ليل اليوم اللي بعد آخر يوم
    const last = addDaysToDate(ed, -1);
    return last === sd ? f.day(sd) : `${f.dayMonth(sd)} – ${f.dayMonth(last)}`;
  }
  return sd === ed ? `${f.dayMonth(sd)} · ${f.clock(s)} – ${f.clock(e)}` : `${f.dayMonth(sd)} ${f.clock(s)} – ${f.dayMonth(ed)} ${f.clock(e)}`;
}

function ResourceCard({ r, services, onEdit, onBlock, onRemoveBlock }: { r: Resource; services: BookableService[]; onEdit: () => void; onBlock: () => void; onRemoveBlock: (id: string) => void }) {
  const { t, locale } = useI18n();
  const f = useBookingFormat();
  const names = r.serviceIds.map((id) => services.find((s) => s.id === id)).filter((s): s is BookableService => !!s);
  return (
    <Card
      title={
        <span className="flex flex-wrap items-center gap-2">
          {staffName(locale, r)}
          {!r.active && <Badge>{t('موقوف', 'Inactive')}</Badge>}
          {r.active && !r.onlineBookable && <Badge tone="warning">{t('مخفي عن المتجر', 'Hidden from store')}</Badge>}
        </span>
      }
      actions={
        <>
          <Button size="sm" variant="secondary" onClick={onBlock} disabled={!r.active} data-testid="resource-block">
            {t('إجازة', 'Time off')}
          </Button>
          <Button size="sm" variant="secondary" onClick={onEdit} data-testid="resource-edit">
            {t('تعديل', 'Edit')}
          </Button>
        </>
      }
    >
      <dl className="space-y-3 text-sm" data-testid="resource-card">
        <div>
          <dt className="text-xs text-muted">{t('الفرع', 'Branch')}</dt>
          <dd>{r.branchName}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted">{t('الخدمات', 'Services')}</dt>
          <dd>
            {names.length ? (
              names.map((s) => serviceName(locale, s)).join('، ')
            ) : (
              <span className="text-warning">{t('ما اخترت خدمات: ما يظهر للحجز', 'No services selected: cannot be booked')}</span>
            )}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted">{t('أوقات العمل', 'Working hours')}</dt>
          <dd>{r.customHours ? <HoursSummary hours={r.hours} /> : t('نفس أوقات الفرع', 'Same as branch hours')}</dd>
        </div>
        {r.upcomingCount > 0 && (
          <div>
            <dt className="text-xs text-muted">{t('الحجوزات القادمة', 'Upcoming bookings')}</dt>
            <dd>
              <Num>{r.upcomingCount}</Num>
            </dd>
          </div>
        )}
        {r.blocks.length > 0 && (
          <div>
            <dt className="text-xs text-muted">{t('الإجازات القادمة', 'Upcoming time off')}</dt>
            <dd>
              <ul className="mt-1 space-y-1">
                {r.blocks.map((k) => (
                  <li key={k.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface-2 px-3 py-1.5">
                    <span>
                      <TimeText>{blockLabel(k, f)}</TimeText>
                      {k.reason && <span className="block text-xs text-muted">{k.reason}</span>}
                    </span>
                    <button type="button" className="text-xs font-semibold underline" onClick={() => onRemoveBlock(k.id)}>
                      {t('إلغاء الإجازة', 'Remove')}
                    </button>
                  </li>
                ))}
              </ul>
            </dd>
          </div>
        )}
      </dl>
    </Card>
  );
}

/** ملخص الأوقات: الأيام المتتالية بنفس الفترات تُجمع */
function HoursSummary({ hours }: { hours: Period[] }) {
  const { t, locale } = useI18n();
  const text = (d: number) =>
    hours
      .filter((h) => h.weekday === d)
      .sort((a, b) => a.startMin - b.startMin)
      .map((h) => `${clockText(h.startMin)}–${clockText(h.endMin)}`)
      .join('، ');
  const groups: { from: number; to: number; text: string }[] = [];
  for (let d = 0; d < 7; d++) {
    const v = text(d);
    const last = groups[groups.length - 1];
    if (last && last.text === v) last.to = d;
    else groups.push({ from: d, to: d, text: v });
  }
  const day = (d: number) => (locale === 'ar' ? DAYS[d]![0] : DAYS[d]![1]);
  return (
    <ul className="space-y-0.5">
      {groups.map((g) => (
        <li key={g.from}>
          <span className="text-muted">{g.from === g.to ? day(g.from) : `${day(g.from)} – ${day(g.to)}`}: </span>
          <bdi className="num">{g.text || t('إجازة', 'Off')}</bdi>
        </li>
      ))}
    </ul>
  );
}

type DraftPeriod = { start: string; end: string };

function draftFrom(hours: Period[]): DraftPeriod[][] {
  return Array.from({ length: 7 }, (_, d) =>
    hours
      .filter((h) => h.weekday === d)
      .sort((a, b) => a.startMin - b.startMin)
      .map((h) => ({ start: clockText(h.startMin), end: clockText(h.endMin) })),
  );
}

/** تحويل الجدول المكتوب لفترات الخادم مع التحقق (منتصف الليل كنهاية = ٢٤:٠٠) */
function parseWeek(week: DraftPeriod[][]): { periods: Period[]; error: number | null } {
  const periods: Period[] = [];
  for (let d = 0; d < 7; d++) {
    const day: Period[] = [];
    for (const p of week[d]!) {
      const s = parseClock(normalizeDigits(p.start));
      let e = parseClock(normalizeDigits(p.end));
      if (e === 0) e = 1440;
      if (s === null || e === null || s % 5 !== 0 || e % 5 !== 0 || e <= s || s >= 1440) return { periods: [], error: d };
      day.push({ weekday: d, startMin: s, endMin: e });
    }
    day.sort((a, b) => a.startMin - b.startMin);
    for (let i = 1; i < day.length; i++) if (day[i]!.startMin < day[i - 1]!.endMin) return { periods: [], error: d };
    periods.push(...day);
  }
  return { periods, error: null };
}

function ResourceModal({
  resource,
  defaultBranchId,
  branches,
  services,
  onClose,
  onSaved,
}: {
  resource: Resource | null;
  defaultBranchId: string;
  branches: { id: string; nameAr: string }[];
  services: Record<string, BookableService[]>;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t, locale, number } = useI18n();
  const [nameAr, setNameAr] = useState(resource?.nameAr ?? '');
  const [nameEn, setNameEn] = useState(resource?.nameEn ?? '');
  const [branchId, setBranchId] = useState(resource?.branchId ?? defaultBranchId);
  const [serviceIds, setServiceIds] = useState<string[]>(resource?.serviceIds ?? []);
  const [custom, setCustom] = useState(resource?.customHours ?? false);
  const [week, setWeek] = useState<DraftPeriod[][]>(() => (resource?.customHours ? draftFrom(resource.hours) : Array.from({ length: 7 }, () => [{ start: '10:00', end: '22:00' }])));
  const [onlineBookable, setOnlineBookable] = useState(resource?.onlineBookable ?? true);
  const [active, setActive] = useState(resource?.active ?? true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const list = services[branchId] ?? [];
  const parsed = custom ? parseWeek(week) : { periods: [], error: null };
  const valid = nameAr.trim().length >= 1 && !!branchId && parsed.error === null;
  const day = (d: number) => (locale === 'ar' ? DAYS[d]![0] : DAYS[d]![1]);

  function setDay(d: number, periods: DraftPeriod[]) {
    setWeek((w) => w.map((x, i) => (i === d ? periods : x)));
  }

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await api(resource ? `/bookings/resources/${resource.id}` : '/bookings/resources', {
        method: resource ? 'PUT' : 'POST',
        body: {
          branchId,
          nameAr: nameAr.trim(),
          nameEn: nameEn.trim() || null,
          onlineBookable,
          active,
          serviceIds: serviceIds.filter((id) => list.some((s) => s.id === id)),
          hours: custom ? parsed.periods : null,
        },
      });
      onSaved();
    } catch (e) {
      setError(e instanceof ApiError ? e.text(locale) : t('صار خطأ', 'Something went wrong'));
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={busy ? () => undefined : onClose} title={resource ? t('تعديل موظف', 'Edit staff member') : t('موظف جديد', 'New staff member')} wide>
      <div className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('الاسم بالعربي', 'Name (Arabic)')} htmlFor="rs-name">
            <Input id="rs-name" value={nameAr} onChange={(e) => setNameAr(e.target.value)} maxLength={60} />
          </Field>
          <Field label={t('الاسم بالإنجليزي (اختياري)', 'Name (English, optional)')} htmlFor="rs-name-en">
            <Input id="rs-name-en" dir="ltr" value={nameEn} onChange={(e) => setNameEn(e.target.value)} maxLength={60} />
          </Field>
          <Field label={t('الفرع', 'Branch')} htmlFor="rs-branch" hint={resource ? t('ما يتغير فرع الموظف من هنا.', 'The branch cannot be changed here.') : undefined}>
            <Select id="rs-branch" value={branchId} disabled={!!resource} onChange={(e) => setBranchId(e.target.value)}>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.nameAr}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        <fieldset className="min-w-0">
          <legend className="mb-2 text-sm font-semibold">{t('الخدمات اللي يقدّمها', 'Services provided')}</legend>
          {list.length === 0 ? (
            <p className="rounded-xl bg-surface-2 px-4 py-3 text-sm text-muted">{t('ما فيه خدمات قابلة للحجز في هذا الفرع. أضف منتج بنوع «خدمة» ومدة من المنتجات.', 'No bookable services at this branch. Add a product of type “Service” with a duration.')}</p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2">
              {list.map((s) => (
                <label key={s.id} className="flex items-center gap-3 rounded-xl border border-border px-3 py-2 text-sm">
                  <input
                    type="checkbox"
                    className="size-5 accent-[var(--primary)]"
                    checked={serviceIds.includes(s.id)}
                    onChange={(e) => setServiceIds((ids) => (e.target.checked ? [...ids, s.id] : ids.filter((x) => x !== s.id)))}
                  />
                  <span className="min-w-0 flex-1">
                    {serviceName(locale, s)}
                    <span className="block text-xs text-muted">{durationText(s.durationMinutes, locale, number)}</span>
                  </span>
                </label>
              ))}
            </div>
          )}
        </fieldset>

        <fieldset className="min-w-0">
          <legend className="mb-2 text-sm font-semibold">{t('أوقات العمل', 'Working hours')}</legend>
          <div className="flex flex-wrap gap-4 text-sm">
            <label className="flex items-center gap-2">
              <input type="radio" name="rs-hours" className="size-4 accent-[var(--primary)]" checked={!custom} onChange={() => setCustom(false)} />
              {t('نفس أوقات الفرع', 'Same as branch hours')}
            </label>
            <label className="flex items-center gap-2">
              <input type="radio" name="rs-hours" className="size-4 accent-[var(--primary)]" checked={custom} onChange={() => setCustom(true)} data-testid="resource-custom-hours" />
              {t('أوقات خاصة', 'Custom hours')}
            </label>
          </div>
          {custom && (
            <div className="mt-3 space-y-2">
              <p className="text-xs text-muted">{t('أكثر من فترة في اليوم = استراحة بينها. يوم بدون فترات = إجازة. للفترة اللي تنتهي منتصف الليل اكتب 00:00.', 'Several periods in a day leave a break between them. A day without periods is a day off. For a period ending at midnight use 00:00.')}</p>
              {week.map((periods, d) => (
                <div key={d} className={`rounded-xl border px-3 py-2 ${parsed.error === d ? 'border-danger' : 'border-border'}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-semibold">{day(d)}</span>
                    <span className="flex gap-3 text-xs">
                      <button type="button" className="font-semibold underline" onClick={() => setDay(d, [...periods, { start: '16:00', end: '22:00' }])}>
                        {t('أضف فترة', 'Add period')}
                      </button>
                      <button type="button" className="font-semibold underline" onClick={() => setWeek((w) => w.map(() => periods.map((p) => ({ ...p }))))}>
                        {t('طبّق على كل الأيام', 'Apply to all days')}
                      </button>
                    </span>
                  </div>
                  {periods.length === 0 ? (
                    <p className="mt-1 text-xs text-muted">{t('إجازة', 'Day off')}</p>
                  ) : (
                    <ul className="mt-2 space-y-2">
                      {periods.map((p, i) => (
                        <li key={i} className="flex flex-wrap items-center gap-2">
                          <Input type="time" step={300} dir="ltr" className="h-9 w-32" aria-label={`${day(d)} — ${t('من', 'from')}`} value={p.start} onChange={(e) => setDay(d, periods.map((x, j) => (j === i ? { ...x, start: e.target.value } : x)))} />
                          <span aria-hidden>–</span>
                          <Input type="time" step={300} dir="ltr" className="h-9 w-32" aria-label={`${day(d)} — ${t('إلى', 'to')}`} value={p.end} onChange={(e) => setDay(d, periods.map((x, j) => (j === i ? { ...x, end: e.target.value } : x)))} />
                          <button type="button" className="text-xs font-semibold text-danger underline" onClick={() => setDay(d, periods.filter((_, j) => j !== i))}>
                            {t('احذف', 'Remove')}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  {parsed.error === d && <p className="mt-1 text-xs text-danger">{t('فيه فترة غير صحيحة أو متداخلة في هذا اليوم', 'This day has an invalid or overlapping period')}</p>}
                </div>
              ))}
            </div>
          )}
        </fieldset>

        <div className="space-y-2 text-sm">
          <label className="flex items-center gap-3">
            <input type="checkbox" className="size-5 accent-[var(--primary)]" checked={onlineBookable} onChange={(e) => setOnlineBookable(e.target.checked)} />
            {t('يظهر للعملاء في صفحة الحجز بالمتجر', 'Shown to customers on the store booking page')}
          </label>
          <label className="flex items-center gap-3">
            <input type="checkbox" className="size-5 accent-[var(--primary)]" checked={active} onChange={(e) => setActive(e.target.checked)} />
            {t('فعّال (يستقبل حجوزات)', 'Active (accepts bookings)')}
          </label>
        </div>

        {error && <Alert tone="danger">{error}</Alert>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {t('إلغاء', 'Cancel')}
          </Button>
          <Button onClick={save} loading={busy} disabled={!valid} data-testid="resource-save">
            {t('احفظ', 'Save')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

/** إجازة أو وقت مشغول: يوم كامل أو أكثر، أو فترة بالساعة */
function BlockModal({ resource, onClose, onSaved }: { resource: Resource; onClose: () => void; onSaved: () => void }) {
  const { t, locale } = useI18n();
  const today = riyadhDateOf(Date.now());
  const [allDay, setAllDay] = useState(true);
  const [fromDate, setFromDate] = useState(today);
  const [toDate, setToDate] = useState(today);
  const [fromTime, setFromTime] = useState(`${today}T13:00`);
  const [toTime, setToTime] = useState(`${today}T14:00`);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const range = allDay
    ? isIsoDate(fromDate) && isIsoDate(toDate) && toDate >= fromDate
      ? { startsAt: riyadhIso(fromDate, '00:00'), endsAt: riyadhIso(addDaysToDate(toDate, 1), '00:00') }
      : null
    : /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(fromTime) && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(toTime) && toTime > fromTime
      ? { startsAt: riyadhIso(fromTime.slice(0, 10), fromTime.slice(11)), endsAt: riyadhIso(toTime.slice(0, 10), toTime.slice(11)) }
      : null;

  async function save() {
    if (!range) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/bookings/resources/${resource.id}/blocks`, { body: { ...range, reason: reason.trim() || null } });
      onSaved();
    } catch (e) {
      setError(e instanceof ApiError ? e.text(locale) : t('صار خطأ', 'Something went wrong'));
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={busy ? () => undefined : onClose} title={`${t('إجازة', 'Time off')} — ${staffName(locale, resource)}`}>
      <div className="space-y-4">
        <div className="flex flex-wrap gap-4 text-sm">
          <label className="flex items-center gap-2">
            <input type="radio" name="bk-kind" className="size-4 accent-[var(--primary)]" checked={allDay} onChange={() => setAllDay(true)} />
            {t('يوم كامل أو أكثر', 'Whole days')}
          </label>
          <label className="flex items-center gap-2">
            <input type="radio" name="bk-kind" className="size-4 accent-[var(--primary)]" checked={!allDay} onChange={() => setAllDay(false)} />
            {t('بالساعة', 'Specific hours')}
          </label>
        </div>
        {allDay ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('من يوم', 'From')} htmlFor="bk-from">
              <Input id="bk-from" type="date" dir="ltr" min={today} value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
            </Field>
            <Field label={t('إلى يوم (يشمله)', 'To (inclusive)')} htmlFor="bk-to">
              <Input id="bk-to" type="date" dir="ltr" min={fromDate} value={toDate} onChange={(e) => setToDate(e.target.value)} />
            </Field>
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('من', 'From')} htmlFor="bk-from-time">
              <Input id="bk-from-time" type="datetime-local" step={300} dir="ltr" value={fromTime} onChange={(e) => setFromTime(e.target.value)} />
            </Field>
            <Field label={t('إلى', 'To')} htmlFor="bk-to-time">
              <Input id="bk-to-time" type="datetime-local" step={300} dir="ltr" value={toTime} onChange={(e) => setToTime(e.target.value)} />
            </Field>
          </div>
        )}
        <Field label={t('السبب (اختياري، للموظفين فقط)', 'Reason (optional, staff only)')} htmlFor="bk-reason">
          <Input id="bk-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} />
        </Field>
        <p className="text-xs text-muted">{t('الإجازة تمنع أي حجز في الفترة. إذا فيه حجوزات قائمة فيها، انقلها أو ألغها أول.', 'Time off blocks any booking in the period. If bookings already exist in it, move or cancel them first.')}</p>
        {error && <Alert tone="danger">{error}</Alert>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {t('إلغاء', 'Cancel')}
          </Button>
          <Button onClick={save} loading={busy} disabled={!range} data-testid="block-save">
            {t('احفظ الإجازة', 'Save time off')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
