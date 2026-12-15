'use client';

import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState, type MouseEvent } from 'react';
import { addDaysToDate, isIsoDate, riyadhDateOf } from '@tasanad/domain';
import { useI18n } from '@/i18n';
import { api } from '@/lib/api';
import { useCan } from '@/lib/session';
import { ACTIVE_STATUSES, minutesFrom, serviceName, staffName, useBookingFormat, type Booking, type DayView } from '@/lib/bookings';
import { useAllowedBranches } from '@/components/filters';
import { BookingModal, BookingsTabs, BookingStatusBadge, NewBookingModal, TimeText } from '@/components/bookings';
import { Alert, Button, ButtonLink, cx, Empty, ErrorState, Input, Loading, Num, PageHeader, Select } from '@/components/ui';

/** بكسل لكل دقيقة في الجدول */
const PX = 1.2;

const CARD: Record<string, string> = {
  CONFIRMED: 'border-info bg-info-bg text-text',
  CHECKED_IN: 'border-warning bg-warning-bg text-text',
  COMPLETED: 'border-success bg-success-bg text-text',
};

export default function BookingsDayPage() {
  const { t, locale } = useI18n();
  const f = useBookingFormat();
  const can = useCan();
  const qc = useQueryClient();
  const branches = useAllowedBranches();
  const [branchId, setBranchId] = useState('');
  useEffect(() => {
    if (!branchId && branches[0]) setBranchId(branches[0].id);
  }, [branches, branchId]);
  const today = riyadhDateOf(Date.now());
  const [date, setDate] = useState(today);
  const day = useQuery<DayView>({
    queryKey: ['bookings-day', branchId, date],
    queryFn: () => api(`/bookings/day?branchId=${branchId}&date=${date}`),
    enabled: !!branchId,
    // حجوزات المتجر تدخل في أي وقت
    refetchInterval: 30_000,
  });
  const [openId, setOpenId] = useState<string | null>(null);
  const [creating, setCreating] = useState<{ resourceId?: string | null; minutes?: number | null } | null>(null);

  function changed() {
    void qc.invalidateQueries({ queryKey: ['bookings-day'] });
    void qc.invalidateQueries({ queryKey: ['bookings-list'] });
    void qc.invalidateQueries({ queryKey: ['booking-slots'] });
  }

  const d = day.data;
  const resources = d?.resources ?? [];
  const bookable = !!d && d.services.length > 0 && resources.some((r) => r.active && r.serviceIds.length > 0);

  return (
    <>
      <PageHeader
        title={t('الحجوزات', 'Bookings')}
        subtitle={t('مواعيد الفرع لكل موظف. الحجز المزدوج ممنوع في قاعدة البيانات نفسها.', 'Branch appointments per staff member. Double booking is blocked by the database itself.')}
        actions={
          <Button onClick={() => setCreating({})} disabled={!bookable} data-testid="booking-new">
            {t('حجز جديد', 'New booking')}
          </Button>
        }
      />
      <BookingsTabs />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        {branches.length > 1 && (
          <Select aria-label={t('الفرع', 'Branch')} className="h-10 w-48" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.nameAr}
              </option>
            ))}
          </Select>
        )}
        <div className="flex items-center gap-1">
          <Button variant="secondary" size="sm" onClick={() => setDate(addDaysToDate(date, -1))} aria-label={t('اليوم السابق', 'Previous day')}>
            <span aria-hidden>{locale === 'ar' ? '→' : '←'}</span>
          </Button>
          <Input
            type="date"
            dir="ltr"
            aria-label={t('التاريخ', 'Date')}
            className="h-10 w-40"
            value={date}
            onChange={(e) => isIsoDate(e.target.value) && setDate(e.target.value)}
            data-testid="bookings-date"
          />
          <Button variant="secondary" size="sm" onClick={() => setDate(addDaysToDate(date, 1))} aria-label={t('اليوم التالي', 'Next day')}>
            <span aria-hidden>{locale === 'ar' ? '←' : '→'}</span>
          </Button>
        </div>
        {date !== today && (
          <Button variant="ghost" size="sm" onClick={() => setDate(today)}>
            {t('اليوم', 'Today')}
          </Button>
        )}
        <p className="text-sm font-semibold" aria-live="polite">
          {f.day(date)}
        </p>
      </div>

      {!branchId || day.isPending ? (
        <Loading />
      ) : day.isError ? (
        <ErrorState error={day.error} onRetry={() => day.refetch()} />
      ) : d && resources.length === 0 ? (
        <Empty title={t('ما فيه موظفين للحجز في هذا الفرع', 'No bookable staff at this branch yet')}>
          <p>{t('أضف الموظفين اللي يقدّمون الخدمات وحدد أوقاتهم، وبعدها تظهر المواعيد هنا وفي المتجر.', 'Add the staff who provide services and set their hours; appointments then show here and in your store.')}</p>
          <div className="mt-3">
            <ButtonLink href="/app/bookings/staff" size="sm">
              {t('أضف موظف', 'Add staff')}
            </ButtonLink>
          </div>
        </Empty>
      ) : d ? (
        <>
          {d.services.length === 0 && (
            <div className="mb-4">
              <Alert tone="warning" title={t('ما فيه خدمات قابلة للحجز', 'No bookable services')}>
                {t('الخدمة لازم تكون منتج بنوع «خدمة» ولها مدة. ', 'A service must be a product of type “Service” with a duration. ')}
                {can('catalog.manage') && (
                  <Link href="/app/catalog" className="font-bold underline">
                    {t('افتح المنتجات', 'Open products')}
                  </Link>
                )}
              </Alert>
            </div>
          )}
          <DaySummary bookings={d.bookings} />
          <DayGrid
            data={d}
            today={today}
            onOpen={setOpenId}
            onEmptyClick={(resourceId, minutes) => bookable && setCreating({ resourceId, minutes })}
          />
          <Agenda bookings={d.bookings} onOpen={setOpenId} />
        </>
      ) : null}

      {creating && d && (
        <NewBookingModal
          branchId={branchId}
          date={date}
          services={d.services}
          resources={d.resources}
          preset={creating}
          onClose={() => setCreating(null)}
          onCreated={changed}
        />
      )}
      {openId && <BookingModal bookingId={openId} onClose={() => setOpenId(null)} onChanged={changed} />}
    </>
  );
}

function DaySummary({ bookings }: { bookings: Booking[] }) {
  const { t } = useI18n();
  const count = (s: Booking['status'][]) => bookings.filter((b) => s.includes(b.status)).length;
  const items: [string, number][] = [
    [t('مواعيد اليوم', 'Appointments'), count([...ACTIVE_STATUSES])],
    [t('بانتظار الحضور', 'Awaiting arrival'), count(['CONFIRMED'])],
    [t('حاضر الحين', 'Checked in'), count(['CHECKED_IN'])],
    [t('مكتمل', 'Completed'), count(['COMPLETED'])],
    [t('ملغي أو لم يحضر', 'Cancelled or no-show'), count(['CANCELLED', 'NO_SHOW'])],
  ];
  return (
    <dl className="mb-4 flex flex-wrap gap-2 text-sm">
      {items.map(([k, v]) => (
        <div key={k} className="flex items-center gap-2 rounded-full border border-border bg-surface px-3 py-1">
          <dt className="text-muted">{k}</dt>
          <dd className="font-bold">
            <Num>{v}</Num>
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** جدول اليوم: عمود لكل موظف، والمحور الرأسي هو الوقت */
function DayGrid({ data, today, onOpen, onEmptyClick }: { data: DayView; today: string; onOpen: (id: string) => void; onEmptyClick: (resourceId: string, minutes: number) => void }) {
  const { t, locale } = useI18n();
  const f = useBookingFormat();
  const shown = useMemo(() => data.bookings.filter((b) => ACTIVE_STATUSES.includes(b.status)), [data]);
  const clip = (m: number) => Math.max(0, Math.min(1440, m));

  // المدى الظاهر: من أبكر فترة عمل أو حجز لآخرها، مقربًا للساعة
  const [start, end] = useMemo(() => {
    const clip = (m: number) => Math.max(0, Math.min(1440, m));
    const points: number[] = [];
    for (const r of data.resources) for (const w of r.windows) points.push(clip(minutesFrom(data.date, w.startsAt)), clip(minutesFrom(data.date, w.endsAt)));
    for (const b of shown) points.push(clip(minutesFrom(data.date, b.startsAt)), clip(minutesFrom(data.date, b.endsAt)));
    if (points.length === 0) return [9 * 60, 21 * 60];
    return [Math.floor(Math.min(...points) / 60) * 60, Math.max(Math.ceil(Math.max(...points) / 60) * 60, Math.floor(Math.min(...points) / 60) * 60 + 60)];
  }, [data, shown]);
  const height = (end - start) * PX;
  const hours: number[] = [];
  for (let m = start; m <= end; m += 60) hours.push(m);
  const y = (m: number) => (clip(m) - start) * PX;
  const nowMin = data.date === today ? minutesFrom(data.date, new Date().toISOString()) : null;

  function emptyClick(e: MouseEvent<HTMLDivElement>, resourceId: string) {
    const rect = e.currentTarget.getBoundingClientRect();
    const minutes = start + Math.floor((e.clientY - rect.top) / PX / 15) * 15;
    onEmptyClick(resourceId, minutes);
  }

  return (
    <div className="overflow-x-auto rounded-2xl border border-border bg-surface" data-testid="bookings-grid">
      {/* pb-3: مساحة لنص آخر ساعة على المحور حتى ما ينقص */}
      <div className="flex min-w-max pb-3">
        {/* محور الوقت */}
        <div className="sticky start-0 z-10 w-16 shrink-0 border-e border-border bg-surface">
          <div className="h-12 border-b border-border" />
          <div className="relative" style={{ height }}>
            {hours.map((m) => (
              <span key={m} className="absolute start-1 -translate-y-1/2 text-[11px] whitespace-nowrap text-muted tabular-nums" style={{ top: y(m) }}>
                {f.axis(m)}
              </span>
            ))}
          </div>
        </div>
        {data.resources.map((r) => (
          <div key={r.id} className="min-w-44 flex-1 border-e border-border last:border-e-0 sm:min-w-52" data-testid="bookings-column">
            <div className="flex h-12 flex-col justify-center border-b border-border px-2">
              <p className="truncate text-sm font-bold">{staffName(locale, r)}</p>
              {!r.active && <p className="text-[11px] text-muted">{t('موقوف', 'Inactive')}</p>}
              {r.active && r.windows.length === 0 && <p className="text-[11px] text-muted">{t('إجازة أو خارج الدوام', 'Off today')}</p>}
            </div>
            <div className="relative cursor-pointer bg-surface-2" style={{ height }} onClick={(e) => emptyClick(e, r.id)}>
              {/* أوقات العمل */}
              {r.windows.map((w) => (
                <div key={w.startsAt} className="absolute inset-x-0 bg-surface" style={{ top: y(minutesFrom(data.date, w.startsAt)), height: y(minutesFrom(data.date, w.endsAt)) - y(minutesFrom(data.date, w.startsAt)) }} />
              ))}
              {/* خطوط الساعات */}
              {hours.map((m) => (
                <div key={m} className="pointer-events-none absolute inset-x-0 border-t border-border/70" style={{ top: y(m) }} />
              ))}
              {/* الإجازات */}
              {data.blocks
                .filter((k) => k.resourceId === r.id)
                .map((k) => (
                  <div
                    key={k.id}
                    className="absolute inset-x-1 overflow-hidden rounded-lg border border-dashed border-border bg-[repeating-linear-gradient(135deg,var(--surface-2)_0_6px,transparent_6px_12px)] p-1 text-[11px] text-muted"
                    style={{ top: y(minutesFrom(data.date, k.startsAt)), height: Math.max(18, y(minutesFrom(data.date, k.endsAt)) - y(minutesFrom(data.date, k.startsAt))) }}
                    onClick={(e) => e.stopPropagation()}
                  >
                    {t('إجازة', 'Time off')}
                    {k.reason ? ` · ${k.reason}` : ''}
                  </div>
                ))}
              {/* الحجوزات */}
              {shown
                .filter((b) => b.resourceId === r.id)
                .map((b) => {
                  const top = y(minutesFrom(data.date, b.startsAt));
                  const h = Math.max(22, y(minutesFrom(data.date, b.endsAt)) - top - 2);
                  return (
                    <button
                      key={b.id}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpen(b.id);
                      }}
                      className={cx('absolute inset-x-1 overflow-hidden rounded-lg border-s-4 px-2 py-1 text-start text-xs shadow-sm hover:brightness-95', CARD[b.status])}
                      style={{ top: top + 1, height: h }}
                      data-testid="booking-card"
                      aria-label={`${f.range(b.startsAt, b.endsAt)} · ${b.customerName} · ${serviceName(locale, b)}`}
                    >
                      <TimeText className="block font-semibold">{f.range(b.startsAt, b.endsAt)}</TimeText>
                      <span className="block truncate font-bold">{b.customerName}</span>
                      <span className="block truncate text-muted">{serviceName(locale, b)}</span>
                    </button>
                  );
                })}
              {nowMin !== null && nowMin >= start && nowMin <= end && <div className="pointer-events-none absolute inset-x-0 z-[1] border-t-2 border-orange" style={{ top: y(nowMin) }} aria-hidden />}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** قائمة اليوم بالترتيب (تشمل الملغي ولم يحضر) — نفس البيانات بشكل نصي */
function Agenda({ bookings, onOpen }: { bookings: Booking[]; onOpen: (id: string) => void }) {
  const { t, locale } = useI18n();
  const f = useBookingFormat();
  if (bookings.length === 0) return <p className="mt-4 text-sm text-muted">{t('ما فيه حجوزات في هذا اليوم.', 'No bookings on this day.')}</p>;
  return (
    <section className="mt-6">
      <h2 className="mb-2 text-base font-bold">{t('قائمة اليوم', 'Day list')}</h2>
      <ul className="divide-y divide-border rounded-2xl border border-border bg-surface">
        {bookings.map((b) => (
          <li key={b.id}>
            <button type="button" onClick={() => onOpen(b.id)} className="flex w-full flex-wrap items-center justify-between gap-3 px-4 py-3 text-start hover:bg-surface-2" data-testid="agenda-item">
              <span className="min-w-0">
                <TimeText className="block text-sm font-semibold">{f.range(b.startsAt, b.endsAt)}</TimeText>
                <span className={cx('block truncate font-bold', (b.status === 'CANCELLED' || b.status === 'NO_SHOW') && 'text-muted line-through')}>{b.customerName}</span>
                <span className="block truncate text-xs text-muted">
                  {serviceName(locale, b)} · {staffName(locale, b)} · <Num>{b.bookingNo}</Num>
                </span>
              </span>
              <BookingStatusBadge status={b.status} />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
