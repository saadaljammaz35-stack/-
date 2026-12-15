'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { checkBookingAction, formatClock, normalizeDigits, parseClock, riyadhDateOf, uuidv7 } from '@tasanad/domain';
import { useI18n, useLabel } from '@/i18n';
import { api, ApiError } from '@/lib/api';
import { usePublicConfig } from '@/lib/session';
import { durationText, minutesFrom, riyadhIso, serviceName, staffName, STATUS_TONE, useBookingFormat, type BookableService, type Booking, type BookingStatus, type DayResource, type Slots } from '@/lib/bookings';
import { CopyButton } from './gift-cards';
import { Alert, Badge, Button, cx, ErrorState, Field, Input, Loading, Modal, Money, Num, Select, Textarea } from './ui';

const TABS = [
  { href: '/app/bookings', ar: 'جدول اليوم', en: 'Day view', exact: true },
  { href: '/app/bookings/list', ar: 'كل الحجوزات', en: 'All bookings' },
  { href: '/app/bookings/staff', ar: 'الموظفون والأوقات', en: 'Staff & hours' },
  { href: '/app/bookings/settings', ar: 'إعدادات الحجز', en: 'Booking settings' },
];

/** أقسام الحجوزات في لوحة التاجر */
export function BookingsTabs() {
  const { t } = useI18n();
  const path = usePathname();
  return (
    <nav aria-label={t('أقسام الحجوزات', 'Booking sections')} className="mb-5 flex gap-1 overflow-x-auto border-b border-border">
      {TABS.map((tab) => {
        const active = tab.exact ? path === tab.href : path.startsWith(tab.href);
        return (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={active ? 'page' : undefined}
            className={cx('-mb-px shrink-0 border-b-2 px-3 py-2 text-sm font-semibold whitespace-nowrap', active ? 'border-primary text-text' : 'border-transparent text-muted hover:text-text')}
          >
            {t(tab.ar, tab.en)}
          </Link>
        );
      })}
    </nav>
  );
}

/**
 * وقت أو فترة بالاتجاه الطبيعي للغة الواجهة. «10:00 ص» فيها حرف عربي، فلو عُزلت LTR (صنف .num)
 * انقلب ترتيبها وصارت «ص» قبل الرقم والشرطة في غير مكانها.
 */
export function TimeText({ children, className }: { children: ReactNode; className?: string }) {
  const { dir } = useI18n();
  return (
    <bdi dir={dir} className={cx('tabular-nums', className)}>
      {children}
    </bdi>
  );
}

export function BookingStatusBadge({ status }: { status: BookingStatus }) {
  const label = useLabel();
  return <Badge tone={STATUS_TONE[status]}>{label('bookingStatus', status)}</Badge>;
}

/** رقم جوال سعودي (05xxxxxxxx أو 9665xxxxxxxx) */
export function isSaudiMobile(v: string): boolean {
  return /^(?:\+?966|0)?5\d{8}$/.test(normalizeDigits(v.replace(/[\s-]/g, '')));
}

export function cleanPhone(v: string): string {
  return normalizeDigits(v.replace(/[\s-]/g, ''));
}

/** اختيار واحد من بطاقات (أزرار راديو أصلية: الأسهم تتنقل بينها ولوحة المفاتيح تعمل) */
export function RadioCards<T extends string>({
  name,
  legend,
  options,
  value,
  onChange,
  className,
  testId,
}: {
  name: string;
  legend: ReactNode;
  options: { value: T; title: ReactNode; subtitle?: ReactNode; aside?: ReactNode }[];
  value: T | null;
  onChange: (v: T) => void;
  className?: string;
  testId?: string;
}) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-2 text-sm font-semibold">{legend}</legend>
      <div className={cx('grid gap-2', className)}>
        {options.map((o) => (
          <label key={o.value} className="relative block">
            <input type="radio" name={name} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} className="peer sr-only" data-testid={testId} />
            <span className="flex min-h-12 cursor-pointer items-center justify-between gap-3 rounded-xl border border-border bg-surface px-4 py-2.5 text-start peer-checked:border-primary peer-checked:bg-primary/5 peer-checked:ring-1 peer-checked:ring-primary peer-focus-visible:ring-2 peer-focus-visible:ring-primary">
              <span className="min-w-0">
                <span className="block font-semibold">{o.title}</span>
                {o.subtitle && <span className="block text-xs text-muted">{o.subtitle}</span>}
              </span>
              {o.aside && <span className="shrink-0 text-sm">{o.aside}</span>}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** الأوقات المتاحة كما يحسبها الخادم */
export function SlotPicker({
  name,
  legend,
  query,
  value,
  onChange,
  empty,
}: {
  name: string;
  legend: ReactNode;
  query: { isPending: boolean; isError: boolean; error: unknown; data?: Slots; refetch: () => unknown };
  value: string | null;
  onChange: (v: string) => void;
  empty: ReactNode;
}) {
  const { t } = useI18n();
  const f = useBookingFormat();
  return (
    <fieldset className="min-w-0">
      <legend className="mb-2 text-sm font-semibold">{legend}</legend>
      {query.isPending ? (
        <Loading label={t('نجيب الأوقات المتاحة…', 'Loading available times…')} />
      ) : query.isError ? (
        <ErrorState error={query.error} onRetry={() => query.refetch()} />
      ) : !query.data?.slots.length ? (
        <p className="rounded-xl bg-surface-2 px-4 py-3 text-sm text-muted" data-testid="no-slots">
          {empty}
        </p>
      ) : (
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
          {query.data.slots.map((s) => (
            <label key={s} className="relative block">
              <input type="radio" name={name} value={s} checked={value === s} onChange={() => onChange(s)} className="peer sr-only" data-testid="slot" data-slot={s} />
              <span className="flex h-11 cursor-pointer items-center justify-center rounded-xl border border-border bg-surface text-sm font-semibold tabular-nums peer-checked:border-primary peer-checked:bg-primary peer-checked:text-on-primary peer-focus-visible:ring-2 peer-focus-visible:ring-primary">
                {f.clock(s)}
              </span>
            </label>
          ))}
        </div>
      )}
    </fieldset>
  );
}

/** تنبيه: الرسائل للعميل تنحفظ ولا تنرسل فعليًا ما دام مزود الرسائل غير مربوط */
function MessagingNote() {
  const { t } = useI18n();
  const cfg = usePublicConfig();
  if (!cfg.data || cfg.data.messaging?.smsConnected) return null;
  return (
    <p className="text-xs text-muted">
      {t(
        'رسائل التأكيد والتذكير تنحفظ وتنرسل عند ربط مزود الرسائل، والربط غير مكتمل حاليًا. أرسل الرابط للعميل بنفسك.',
        'Confirmation and reminder messages are saved and sent once a messaging provider is connected, which is not done yet. Share the link with the customer yourself.',
      )}
    </p>
  );
}

function ManageLink({ url }: { url: string }) {
  const { t } = useI18n();
  return (
    <div className="space-y-2 rounded-xl bg-surface-2 p-3">
      <p className="text-xs font-semibold text-muted">{t('رابط العميل (عرض الحجز وإلغاؤه)', 'Customer link (view and cancel)')}</p>
      <bdi dir="ltr" className="block font-mono text-xs break-all" data-testid="booking-manage-url">
        {url}
      </bdi>
      <CopyButton value={url} label={t('انسخ الرابط', 'Copy link')} />
      <MessagingNote />
    </div>
  );
}

function errorText(e: unknown, locale: 'ar' | 'en', fallback: string): string {
  return e instanceof ApiError ? e.text(locale) : fallback;
}

/** الوقت اليدوي (HH:MM) إلى دقائق من منتصف الليل */
function clockToMinutes(v: string): number | null {
  return parseClock(normalizeDigits(v.trim()));
}

// ─────────────── حجز جديد ───────────────

export function NewBookingModal({
  branchId,
  date: initialDate,
  services,
  resources,
  preset,
  onClose,
  onCreated,
}: {
  branchId: string;
  date: string;
  services: BookableService[];
  resources: DayResource[];
  preset?: { resourceId?: string | null; minutes?: number | null } | null;
  onClose: () => void;
  onCreated: () => void;
}) {
  const { t, locale } = useI18n();
  const f = useBookingFormat();
  const active = resources.filter((r) => r.active);
  const offered = services.filter((s) => active.some((r) => r.serviceIds.includes(s.id)));
  const presetResource = preset?.resourceId ? active.find((r) => r.id === preset.resourceId) : undefined;
  const [serviceId, setServiceId] = useState(() => (presetResource ? offered.find((s) => presetResource.serviceIds.includes(s.id))?.id : offered[0]?.id) ?? '');
  const [resourceId, setResourceId] = useState(presetResource?.id ?? '');
  const [date, setDate] = useState(initialDate);
  const [slot, setSlot] = useState<string | null>(null);
  const [manual, setManual] = useState(false);
  const [manualTime, setManualTime] = useState(() => (preset?.minutes != null ? formatClock(preset.minutes) : ''));
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [notes, setNotes] = useState('');
  const [internalNote, setInternalNote] = useState('');
  const [id] = useState(() => uuidv7());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<(Booking & { manageToken: string }) | null>(null);

  const staffForService = active.filter((r) => r.serviceIds.includes(serviceId));
  const qs = new URLSearchParams({ branchId, serviceId, date });
  if (resourceId) qs.set('resourceId', resourceId);
  const slots = useQuery<Slots>({
    queryKey: ['booking-slots', branchId, serviceId, resourceId, date],
    queryFn: () => api(`/bookings/availability?${qs.toString()}`),
    enabled: !!serviceId && !!date && !manual,
  });

  // اختيار الوقت اللي ضغط عليه الموظف في الجدول إذا كان متاحًا
  const presetApplied = useRef(false);
  useEffect(() => {
    if (presetApplied.current || preset?.minutes == null || !slots.data) return;
    presetApplied.current = true;
    const match = slots.data.slots.find((s) => minutesFrom(date, s) === preset.minutes);
    if (match) setSlot(match);
  }, [slots.data, preset, date]);

  const manualMin = clockToMinutes(manualTime);
  const manualOk = manualMin !== null && manualMin < 1440 && manualMin % 5 === 0;
  const phoneOk = !phone.trim() || isSaudiMobile(phone);
  const timeOk = manual ? !!resourceId && manualOk : !!slot;
  const valid = !!serviceId && timeOk && name.trim().length >= 2 && phoneOk;

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const startsAt = manual ? riyadhIso(date, manualTime.trim()) : slot!;
      const r = await api<Booking & { manageToken: string }>('/bookings', {
        body: {
          id,
          branchId,
          serviceId,
          resourceId: resourceId || null,
          startsAt,
          customer: { name: name.trim(), phone: phone.trim() ? cleanPhone(phone) : null },
          notes: notes.trim() || null,
          internalNote: internalNote.trim() || null,
          allowOutsideHours: manual,
        },
      });
      setCreated(r);
      onCreated();
    } catch (e) {
      setError(errorText(e, locale, t('صار خطأ', 'Something went wrong')));
      if (e instanceof ApiError && e.code === 'BOOKING_CONFLICT') {
        setSlot(null);
        void slots.refetch();
      }
    } finally {
      setBusy(false);
    }
  }

  if (created) {
    return (
      <Modal open onClose={onClose} title={t('تم الحجز', 'Booking confirmed')}>
        <div className="space-y-4" data-testid="booking-created">
          <Alert tone="success" title={`${t('حجز رقم', 'Booking')} ${created.bookingNo}`}>
            {serviceName(locale, created)} · {staffName(locale, created)} · {f.day(date)} · <TimeText>{f.clock(created.startsAt)}</TimeText>
          </Alert>
          {created.outsideHours && <Alert tone="warning">{t('الموعد خارج أوقات عمل الموظف (بطلبك).', 'This booking is outside the staff member’s working hours (as you requested).')}</Alert>}
          <ManageLink url={`${window.location.origin}/booking/${created.manageToken}`} />
          <div className="flex justify-end">
            <Button onClick={onClose}>{t('تم', 'Done')}</Button>
          </div>
        </div>
      </Modal>
    );
  }

  return (
    <Modal open onClose={busy ? () => undefined : onClose} title={t('حجز جديد', 'New booking')} wide>
      {offered.length === 0 ? (
        <Alert tone="warning" title={t('ما فيه خدمات قابلة للحجز في هذا الفرع', 'No bookable services at this branch')}>
          {t('أضف خدمة بنوع «خدمة» ومدة من المنتجات، ثم اربطها بموظف من «الموظفون والأوقات».', 'Add a product of type “Service” with a duration, then assign it to a staff member under “Staff & hours”.')}
        </Alert>
      ) : (
        <div className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('الخدمة', 'Service')} htmlFor="nb-service">
              <Select
                id="nb-service"
                value={serviceId}
                onChange={(e) => {
                  setServiceId(e.target.value);
                  setSlot(null);
                  if (resourceId && !active.find((r) => r.id === resourceId)?.serviceIds.includes(e.target.value)) setResourceId('');
                }}
              >
                {offered.map((s) => (
                  <option key={s.id} value={s.id}>
                    {serviceName(locale, s)} — {s.durationMinutes} {t('دقيقة', 'min')}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('الموظف', 'Staff member')} htmlFor="nb-staff">
              <Select
                id="nb-staff"
                value={resourceId}
                onChange={(e) => {
                  setResourceId(e.target.value);
                  setSlot(null);
                }}
              >
                <option value="">{t('أي موظف متاح', 'Any available staff')}</option>
                {staffForService.map((r) => (
                  <option key={r.id} value={r.id}>
                    {staffName(locale, r)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('التاريخ', 'Date')} htmlFor="nb-date">
              <Input
                id="nb-date"
                type="date"
                dir="ltr"
                value={date}
                onChange={(e) => {
                  if (!e.target.value) return;
                  setDate(e.target.value);
                  setSlot(null);
                }}
              />
            </Field>
          </div>

          {manual ? (
            <div className="space-y-2">
              <Field
                label={t('الوقت', 'Time')}
                htmlFor="nb-time"
                hint={t('يتجاوز أوقات عمل الموظف فقط. التداخل مع حجز ثاني أو إجازة يبقى ممنوع.', 'Overrides working hours only. Overlapping another booking or time off is still blocked.')}
                error={manualTime && !manualOk ? t('اكتب وقتًا صحيحًا على مضاعفات 5 دقائق', 'Enter a valid time in 5-minute steps') : !resourceId ? t('اختر موظفًا محددًا للوقت اليدوي', 'Pick a specific staff member for a manual time') : undefined}
              >
                <Input id="nb-time" type="time" step={300} dir="ltr" className="w-40" value={manualTime} onChange={(e) => setManualTime(e.target.value)} />
              </Field>
            </div>
          ) : (
            <SlotPicker
              name="nb-slot"
              legend={`${t('الأوقات المتاحة', 'Available times')} — ${f.day(date)}`}
              query={slots}
              value={slot}
              onChange={setSlot}
              empty={t('ما فيه أوقات متاحة في هذا اليوم لهذي الخدمة. جرّب يوم أو موظف ثاني.', 'No available times on this day for this service. Try another day or staff member.')}
            />
          )}
          <label className="flex items-start gap-3 text-sm">
            <input
              type="checkbox"
              className="mt-0.5 size-5 accent-[var(--primary)]"
              checked={manual}
              onChange={(e) => {
                setManual(e.target.checked);
                setSlot(null);
              }}
            />
            <span>{t('وقت يدوي خارج الأوقات المعروضة', 'Manual time outside the listed times')}</span>
          </label>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('اسم العميل', 'Customer name')} htmlFor="nb-name">
              <Input id="nb-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoComplete="off" />
            </Field>
            <Field label={t('جوال العميل (اختياري)', 'Customer mobile (optional)')} htmlFor="nb-phone" error={!phoneOk ? t('رقم جوال سعودي غير صحيح', 'Invalid Saudi mobile number') : undefined}>
              <Input id="nb-phone" dir="ltr" inputMode="tel" placeholder="05xxxxxxxx" value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="off" />
            </Field>
            <Field label={t('ملاحظات العميل', 'Customer notes')} htmlFor="nb-notes">
              <Textarea id="nb-notes" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={300} className="min-h-16" />
            </Field>
            <Field label={t('ملاحظة داخلية (للموظفين فقط)', 'Internal note (staff only)')} htmlFor="nb-internal">
              <Textarea id="nb-internal" value={internalNote} onChange={(e) => setInternalNote(e.target.value)} maxLength={300} className="min-h-16" />
            </Field>
          </div>

          {error && <Alert tone="danger">{error}</Alert>}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={onClose} disabled={busy}>
              {t('إلغاء', 'Cancel')}
            </Button>
            <Button onClick={submit} loading={busy} disabled={!valid} data-testid="booking-save">
              {t('احجز', 'Book')}
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}

// ─────────────── تفاصيل الحجز وإجراءاته ───────────────

type Mode = 'view' | 'cancel' | 'reschedule';

export function BookingModal({ bookingId, onClose, onChanged }: { bookingId: string; onClose: () => void; onChanged: () => void }) {
  const { t, locale, number, date: fmtDate } = useI18n();
  const label = useLabel();
  const f = useBookingFormat();
  const q = useQuery<Booking>({ queryKey: ['booking', bookingId], queryFn: () => api(`/bookings/${bookingId}`) });
  const [mode, setMode] = useState<Mode>('view');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState('');

  async function refresh() {
    await q.refetch();
    onChanged();
    setMode('view');
    setError(null);
  }

  async function act(path: string, body: unknown = {}) {
    setBusy(path);
    setError(null);
    try {
      await api(`/bookings/${bookingId}/${path}`, { body });
      await refresh();
      setReason('');
    } catch (e) {
      setError(errorText(e, locale, t('صار خطأ', 'Something went wrong')));
    } finally {
      setBusy(null);
    }
  }

  const b = q.data;
  const now = Date.now();
  const can = (action: 'CHECK_IN' | 'COMPLETE' | 'NO_SHOW' | 'CANCEL' | 'RESCHEDULE') => !!b && checkBookingAction(action, { status: b.status, startsAt: new Date(b.startsAt).getTime() }, now, { cancelCutoffMin: 0 }).ok;
  const open = !!b && (b.status === 'CONFIRMED' || b.status === 'CHECKED_IN');

  return (
    <Modal open onClose={busy ? () => undefined : onClose} title={b ? `${t('حجز', 'Booking')} ${b.bookingNo}` : t('الحجز', 'Booking')} wide>
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : b ? (
        <div className="space-y-4" data-testid="booking-detail">
          <div className="flex flex-wrap items-center gap-2">
            <span data-testid="booking-status">
              <BookingStatusBadge status={b.status} />
            </span>
            <Badge>{label('bookingSource', b.source)}</Badge>
            {b.outsideHours && <Badge tone="warning">{t('خارج أوقات العمل', 'Outside working hours')}</Badge>}
            {b.rescheduledCount > 0 && (
              <Badge>
                {t('عُدّل موعده', 'Rescheduled')} × <Num>{b.rescheduledCount}</Num>
              </Badge>
            )}
          </div>
          <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
            <Row k={t('الخدمة', 'Service')}>
              {serviceName(locale, b)} · {durationText(b.durationMinutes, locale, number)}
            </Row>
            <Row k={t('الموظف', 'Staff member')}>
              {staffName(locale, b)}
              {b.anyResource && <span className="text-xs text-muted"> ({t('اختار العميل «أي موظف»', 'customer chose “any staff”')})</span>}
            </Row>
            <Row k={t('الموعد', 'When')}>
              {f.day(riyadhDateOf(new Date(b.startsAt).getTime()))} · <TimeText>{f.range(b.startsAt, b.endsAt)}</TimeText>
            </Row>
            <Row k={t('السعر', 'Price')}>
              <Money value={b.price} /> <span className="text-xs text-muted">({t('يُدفع في المحل', 'paid at the business')})</span>
            </Row>
            <Row k={t('العميل', 'Customer')}>{b.customerName}</Row>
            <Row k={t('الجوال', 'Mobile')}>
              {b.customerPhone ? (
                <a href={`tel:${b.customerPhone}`} dir="ltr" className="num font-semibold underline">
                  {b.customerPhone}
                </a>
              ) : (
                '—'
              )}
            </Row>
            {b.notes && <Row k={t('ملاحظات العميل', 'Customer notes')}>{b.notes}</Row>}
            {b.internalNote && <Row k={t('ملاحظة داخلية', 'Internal note')}>{b.internalNote}</Row>}
            <Row k={t('الفرع', 'Branch')}>{b.branchName}</Row>
            <Row k={t('أُنشئ', 'Created')}>{fmtDate(b.createdAt, true)}</Row>
            {b.cancelledAt && (
              <Row k={t('الإلغاء', 'Cancellation')}>
                {b.cancelledByType === 'CUSTOMER' ? t('ألغاه العميل من الرابط', 'Cancelled by the customer') : t('ألغاه الموظف', 'Cancelled by staff')} · {fmtDate(b.cancelledAt, true)}
                {b.cancelReason && <span className="block text-xs text-muted">{b.cancelReason}</span>}
              </Row>
            )}
          </dl>

          {open && b.manageUrl && <ManageLink url={b.manageUrl} />}

          {error && <Alert tone="danger">{error}</Alert>}

          {mode === 'cancel' && (
            <div className="space-y-3 rounded-xl border border-border p-3">
              <Field label={t('سبب الإلغاء', 'Cancellation reason')} htmlFor="bk-reason" hint={b.customerPhone && new Date(b.startsAt).getTime() > now ? t('تنحفظ رسالة إلغاء للعميل.', 'A cancellation message is saved for the customer.') : undefined}>
                <Textarea id="bk-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} className="min-h-16" />
              </Field>
              <div className="flex justify-end gap-2">
                <Button variant="secondary" size="sm" onClick={() => setMode('view')} disabled={!!busy}>
                  {t('رجوع', 'Back')}
                </Button>
                <Button variant="danger" size="sm" loading={busy === 'cancel'} disabled={reason.trim().length < 3} onClick={() => act('cancel', { reason: reason.trim() })} data-testid="booking-cancel-confirm">
                  {t('تأكيد الإلغاء', 'Confirm cancellation')}
                </Button>
              </div>
            </div>
          )}

          {mode === 'reschedule' && <Reschedule booking={b} onCancel={() => setMode('view')} onDone={refresh} />}

          {mode === 'view' && open && (
            <div className="flex flex-wrap gap-2 border-t border-border pt-4">
              {can('CHECK_IN') && (
                <Button size="sm" loading={busy === 'check-in'} disabled={!!busy} onClick={() => act('check-in')} data-testid="booking-check-in">
                  {t('تسجيل الحضور', 'Check in')}
                </Button>
              )}
              {can('COMPLETE') && (
                <Button size="sm" variant={b.status === 'CHECKED_IN' ? 'primary' : 'secondary'} loading={busy === 'complete'} disabled={!!busy} onClick={() => act('complete')} data-testid="booking-complete">
                  {t('إنهاء الموعد', 'Complete')}
                </Button>
              )}
              {can('NO_SHOW') && (
                <Button size="sm" variant="secondary" loading={busy === 'no-show'} disabled={!!busy} onClick={() => act('no-show')} data-testid="booking-no-show">
                  {t('لم يحضر', 'No-show')}
                </Button>
              )}
              {can('RESCHEDULE') && (
                <Button size="sm" variant="secondary" disabled={!!busy} onClick={() => setMode('reschedule')} data-testid="booking-reschedule">
                  {t('تعديل الموعد', 'Reschedule')}
                </Button>
              )}
              {can('CANCEL') && (
                <Button size="sm" variant="ghost" className="text-danger" disabled={!!busy} onClick={() => setMode('cancel')} data-testid="booking-cancel">
                  {t('إلغاء الحجز', 'Cancel booking')}
                </Button>
              )}
              {b.status === 'CONFIRMED' && !can('CHECK_IN') && <p className="w-full text-xs text-muted">{t('تسجيل الحضور يتاح قبل الموعد بساعتين.', 'Check-in opens two hours before the appointment.')}</p>}
            </div>
          )}
        </div>
      ) : null}
    </Modal>
  );
}

function Row({ k, children }: { k: ReactNode; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted">{k}</dt>
      <dd className="mt-0.5 font-medium">{children}</dd>
    </div>
  );
}

/** نقل الموعد: موظف ويوم ووقت من الأوقات المتاحة، أو وقت يدوي */
function Reschedule({ booking, onCancel, onDone }: { booking: Booking; onCancel: () => void; onDone: () => void }) {
  const { t, locale } = useI18n();
  const f = useBookingFormat();
  const staff = useQuery<{ resources: (DayResource & { branchId: string })[] }>({
    queryKey: ['booking-resources', booking.branchId],
    queryFn: () => api(`/bookings/resources?branchId=${booking.branchId}`),
  });
  const candidates = (staff.data?.resources ?? []).filter((r) => r.active && r.serviceIds.includes(booking.serviceId));
  const [resourceId, setResourceId] = useState(booking.resourceId);
  const [date, setDate] = useState(() => riyadhDateOf(new Date(booking.startsAt).getTime()));
  const [slot, setSlot] = useState<string | null>(null);
  const [manual, setManual] = useState(false);
  const [manualTime, setManualTime] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const qs = new URLSearchParams({ branchId: booking.branchId, serviceId: booking.serviceId, resourceId, date });
  const slots = useQuery<Slots>({ queryKey: ['booking-slots', booking.branchId, booking.serviceId, resourceId, date], queryFn: () => api(`/bookings/availability?${qs.toString()}`), enabled: !manual });
  const manualMin = clockToMinutes(manualTime);
  const manualOk = manualMin !== null && manualMin < 1440 && manualMin % 5 === 0;

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await api(`/bookings/${booking.id}/reschedule`, { body: { startsAt: manual ? riyadhIso(date, manualTime.trim()) : slot, resourceId, allowOutsideHours: manual } });
      onDone();
    } catch (e) {
      setError(errorText(e, locale, t('صار خطأ', 'Something went wrong')));
      if (e instanceof ApiError && e.code === 'BOOKING_CONFLICT') {
        setSlot(null);
        void slots.refetch();
      }
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4 rounded-xl border border-border p-3" data-testid="booking-reschedule-form">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('الموظف', 'Staff member')} htmlFor="rs-staff">
          <Select
            id="rs-staff"
            value={resourceId}
            onChange={(e) => {
              setResourceId(e.target.value);
              setSlot(null);
            }}
          >
            {!candidates.some((r) => r.id === booking.resourceId) && <option value={booking.resourceId}>{staffName(locale, booking)}</option>}
            {candidates.map((r) => (
              <option key={r.id} value={r.id}>
                {staffName(locale, r)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('التاريخ', 'Date')} htmlFor="rs-date">
          <Input
            id="rs-date"
            type="date"
            dir="ltr"
            value={date}
            onChange={(e) => {
              if (!e.target.value) return;
              setDate(e.target.value);
              setSlot(null);
            }}
          />
        </Field>
      </div>
      {manual ? (
        <Field label={t('الوقت', 'Time')} htmlFor="rs-time" error={manualTime && !manualOk ? t('اكتب وقتًا صحيحًا على مضاعفات 5 دقائق', 'Enter a valid time in 5-minute steps') : undefined}>
          <Input id="rs-time" type="time" step={300} dir="ltr" className="w-40" value={manualTime} onChange={(e) => setManualTime(e.target.value)} />
        </Field>
      ) : (
        <SlotPicker
          name="rs-slot"
          legend={`${t('الأوقات المتاحة', 'Available times')} — ${f.day(date)}`}
          query={slots}
          value={slot}
          onChange={setSlot}
          empty={t('ما فيه أوقات متاحة لهذا الموظف في هذا اليوم.', 'No available times for this staff member on this day.')}
        />
      )}
      <label className="flex items-start gap-3 text-sm">
        <input type="checkbox" className="mt-0.5 size-5 accent-[var(--primary)]" checked={manual} onChange={(e) => setManual(e.target.checked)} />
        <span>{t('وقت يدوي (يتجاوز أوقات العمل، والتداخل يبقى ممنوع)', 'Manual time (overrides working hours; overlaps stay blocked)')}</span>
      </label>
      {error && <Alert tone="danger">{error}</Alert>}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" size="sm" onClick={onCancel} disabled={busy}>
          {t('رجوع', 'Back')}
        </Button>
        <Button size="sm" loading={busy} disabled={manual ? !manualOk : !slot} onClick={save} data-testid="booking-reschedule-save">
          {t('احفظ الموعد الجديد', 'Save new time')}
        </Button>
      </div>
    </div>
  );
}
