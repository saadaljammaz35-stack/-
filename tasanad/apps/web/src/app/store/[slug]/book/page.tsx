'use client';

import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { addDaysToDate, uuidv7 } from '@tasanad/domain';
import { useI18n } from '@/i18n';
import { api, ApiError } from '@/lib/api';
import { brandStyle } from '@/lib/brand-color';
import { usePublicConfig } from '@/lib/session';
import { durationText, serviceName, staffName, useBookingFormat, type Slots } from '@/lib/bookings';
import { cleanPhone, isSaudiMobile, RadioCards, SlotPicker, TimeText } from '@/components/bookings';
import { Prefs } from '@/components/prefs';
import { Alert, Button, Card, ErrorState, Field, Input, Loading, Money, Select, Textarea } from '@/components/ui';

interface Store {
  nameAr: string;
  nameEn: string | null;
  brand: { primary?: string } | null;
  showPoweredBy: boolean;
  slug: string;
  bookingEnabled: boolean;
  branches: { id: string; nameAr: string; district: string | null }[];
}

interface Options {
  today: string;
  lastDate: string;
  slotIntervalMin: number;
  minLeadMin: number;
  cancelCutoffMin: number;
  services: { id: string; nameAr: string; nameEn: string | null; durationMinutes: number; price: number; resourceIds: string[] }[];
  resources: { id: string; nameAr: string; nameEn: string | null }[];
}

const ANY = 'ANY';
/** عدد الأيام الظاهرة كأزرار؛ الأبعد من حقل التاريخ */
const CHIP_DAYS = 14;

export default function StoreBookPage() {
  return (
    <Suspense fallback={<Loading />}>
      <Book />
    </Suspense>
  );
}

function Book() {
  const { slug } = useParams<{ slug: string }>();
  const params = useSearchParams();
  const router = useRouter();
  const { t, locale, number } = useI18n();
  const f = useBookingFormat();
  // الرسائل للعميل تنحفظ ولا تنرسل فعليًا ما دام مزود الرسائل غير مربوط: لا نعِد بها
  const smsConnected = usePublicConfig().data?.messaging?.smsConnected === true;
  const store = useQuery<Store>({ queryKey: ['store', slug], queryFn: () => api(`/store/${slug}`), retry: false });
  const [branchId, setBranchId] = useState(params.get('branchId') ?? '');
  useEffect(() => {
    if (store.data && !store.data.branches.some((b) => b.id === branchId)) setBranchId(store.data.branches[0]?.id ?? '');
  }, [store.data, branchId]);
  const opts = useQuery<Options>({
    queryKey: ['store-booking', slug, branchId],
    queryFn: () => api(`/store/${slug}/booking?branchId=${branchId}`),
    enabled: !!branchId && !!store.data?.bookingEnabled,
    retry: false,
  });

  const [serviceId, setServiceId] = useState<string | null>(params.get('serviceId'));
  const [resourceId, setResourceId] = useState(ANY);
  const [date, setDate] = useState<string | null>(null);
  const [slot, setSlot] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [notes, setNotes] = useState('');
  const [id] = useState(() => uuidv7());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // خطأ الوقت (انحجز قبلك أو ما عاد مسموح): يظهر عند قائمة الأوقات لأن بطاقة البيانات تختفي مع إلغاء اختيار الوقت،
  // ومربوط باختيارات الخدمة والموظف واليوم فيختفي تلقائيًا إذا تغيّر أي منها
  const [slotError, setSlotError] = useState<{ key: string; text: string } | null>(null);
  const slotBox = useRef<HTMLDivElement>(null);

  const o = opts.data;
  const service = o?.services.find((s) => s.id === serviceId) ?? null;
  const staff = o && service ? o.resources.filter((r) => service.resourceIds.includes(r.id)) : [];
  useEffect(() => {
    if (o && !date) setDate(o.today);
  }, [o, date]);
  // خدمة من رابط قديم أو فرع ثاني: نرجع لاختيار الخدمة
  useEffect(() => {
    if (o && serviceId && !o.services.some((s) => s.id === serviceId)) setServiceId(null);
  }, [o, serviceId]);

  const qs = new URLSearchParams({ branchId, serviceId: serviceId ?? '', date: date ?? '' });
  if (resourceId !== ANY) qs.set('resourceId', resourceId);
  const slots = useQuery<Slots>({
    queryKey: ['store-slots', slug, branchId, serviceId, resourceId, date],
    queryFn: () => api(`/store/${slug}/booking/availability?${qs.toString()}`),
    enabled: !!service && !!date,
  });

  const pickKey = `${serviceId}|${resourceId}|${date}`;
  const slotErrorText = slotError && slotError.key === pickKey ? slotError.text : null;
  useEffect(() => {
    if (slotErrorText) slotBox.current?.scrollIntoView({ block: 'center' });
  }, [slotErrorText]);

  const days = useMemo(() => {
    if (!o) return [];
    const list: string[] = [];
    for (let i = 0; i < CHIP_DAYS; i++) {
      const d = addDaysToDate(o.today, i);
      if (d > o.lastDate) break;
      list.push(d);
    }
    return list;
  }, [o]);

  const phoneOk = isSaudiMobile(phone);
  const valid = !!service && !!slot && name.trim().length >= 2 && phoneOk;
  const style = useMemo(() => brandStyle(store.data?.brand), [store.data]);
  const storeName = store.data ? (locale === 'ar' ? store.data.nameAr : store.data.nameEn ?? store.data.nameAr) : '';

  async function submit() {
    if (!service || !slot) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ manageToken: string }>(`/store/${slug}/bookings`, {
        body: {
          id,
          branchId,
          serviceId: service.id,
          resourceId: resourceId === ANY ? null : resourceId,
          startsAt: slot,
          customer: { name: name.trim(), phone: cleanPhone(phone) },
          notes: notes.trim() || null,
        },
      });
      router.push(`/booking/${r.manageToken}`);
    } catch (e) {
      const text = e instanceof ApiError ? e.text(locale) : t('صار خطأ، حاول مرة ثانية', 'Something went wrong, please try again');
      if (e instanceof ApiError && (e.code === 'BOOKING_CONFLICT' || e.code === 'TIME_NOT_ALLOWED' || e.code === 'INVALID_TIME')) {
        // الوقت راح: نلغي اختياره ونحدّث القائمة، والرسالة تبقى ظاهرة فوق الأوقات
        setSlotError({ key: pickKey, text });
        setSlot(null);
        void slots.refetch();
      } else {
        setError(text);
      }
      setBusy(false);
    }
  }

  return (
    <div style={style} className="min-h-dvh bg-bg pb-10">
      <header className="sticky top-0 z-20 border-b border-border bg-surface/95 backdrop-blur">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-3 px-4 py-3">
          <div className="min-w-0">
            <p className="truncate text-lg font-bold">{storeName || t('حجز موعد', 'Book an appointment')}</p>
            {store.data && (
              <Link href={`/store/${slug}`} className="text-xs font-semibold text-muted underline">
                {t('رجوع للمتجر', 'Back to the store')}
              </Link>
            )}
          </div>
          <Prefs compact />
        </div>
      </header>
      <main className="mx-auto max-w-2xl space-y-5 px-4 py-6">
        <h1 className="text-2xl font-bold">{t('احجز موعدك', 'Book your appointment')}</h1>
        {store.isPending ? (
          <Loading />
        ) : store.isError ? (
          <ErrorState error={store.error} />
        ) : !store.data.bookingEnabled ? (
          <Alert tone="info" title={t('الحجز من المتجر غير متاح حاليًا', 'Online booking is not available right now')}>
            {t('تقدر تتواصل مع المحل مباشرة لحجز موعد.', 'Please contact the business directly to book.')}
          </Alert>
        ) : (
          <>
            {store.data.branches.length > 1 && (
              <Field label={t('الفرع', 'Branch')} htmlFor="bk-branch">
                <Select
                  id="bk-branch"
                  value={branchId}
                  onChange={(e) => {
                    setBranchId(e.target.value);
                    setServiceId(null);
                    setResourceId(ANY);
                    setSlot(null);
                    setDate(null);
                  }}
                >
                  {store.data.branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.nameAr}
                      {b.district ? ` — ${b.district}` : ''}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            {opts.isPending ? (
              <Loading />
            ) : opts.isError ? (
              <ErrorState error={opts.error} onRetry={() => opts.refetch()} />
            ) : o && o.services.length === 0 ? (
              <Alert tone="info">{t('ما فيه خدمات متاحة للحجز في هذا الفرع حاليًا.', 'No services can be booked at this branch right now.')}</Alert>
            ) : o ? (
              <>
                <Card>
                  <RadioCards
                    name="service"
                    legend={t('1. اختر الخدمة', '1. Choose a service')}
                    value={serviceId}
                    onChange={(v) => {
                      setServiceId(v);
                      setSlot(null);
                      if (resourceId !== ANY && !o.services.find((s) => s.id === v)?.resourceIds.includes(resourceId)) setResourceId(ANY);
                    }}
                    testId="book-service"
                    options={o.services.map((s) => ({
                      value: s.id,
                      title: serviceName(locale, s),
                      subtitle: durationText(s.durationMinutes, locale, number),
                      aside: <Money value={s.price} />,
                    }))}
                  />
                </Card>

                {service && (
                  <Card>
                    <RadioCards
                      name="staff"
                      legend={t('2. اختر الموظف', '2. Choose a staff member')}
                      value={resourceId}
                      onChange={(v) => {
                        setResourceId(v);
                        setSlot(null);
                      }}
                      className="sm:grid-cols-2"
                      testId="book-staff"
                      options={[
                        { value: ANY, title: t('أي موظف متاح', 'Any available staff'), subtitle: t('نختار لك أول موظف فاضي', 'We assign the first free staff member') },
                        ...staff.map((r) => ({ value: r.id, title: staffName(locale, r) })),
                      ]}
                    />
                  </Card>
                )}

                {service && date && (
                  <Card>
                    {/* min-w-0: الـ fieldset افتراضيًا بعرض محتواه، فشريط الأيام كان يوسّع الصفحة كلها على الجوال */}
                    <fieldset className="min-w-0">
                      <legend className="mb-2 text-sm font-semibold">{t('3. اختر اليوم', '3. Choose a day')}</legend>
                      <div className="flex gap-2 overflow-x-auto pb-1">
                        {days.map((d) => (
                          <label key={d} className="relative block shrink-0">
                            <input
                              type="radio"
                              name="day"
                              value={d}
                              checked={date === d}
                              onChange={() => {
                                setDate(d);
                                setSlot(null);
                              }}
                              className="peer sr-only"
                              data-testid="book-day"
                            />
                            <span className="flex h-14 min-w-20 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-xl border border-border bg-surface px-3 peer-checked:border-primary peer-checked:bg-primary peer-checked:text-on-primary peer-focus-visible:ring-2 peer-focus-visible:ring-primary">
                              <span className="text-xs font-bold">{d === o.today ? t('اليوم', 'Today') : f.weekday(d)}</span>
                              <span className="text-[11px]">{f.dayMonth(d)}</span>
                            </span>
                          </label>
                        ))}
                      </div>
                      {o.lastDate > (days[days.length - 1] ?? o.today) && (
                        <div className="mt-3 max-w-xs">
                          <Field label={t('أو اختر تاريخًا أبعد', 'Or pick a later date')} htmlFor="bk-date">
                            <Input
                              id="bk-date"
                              type="date"
                              dir="ltr"
                              min={o.today}
                              max={o.lastDate}
                              value={date}
                              onChange={(e) => {
                                if (!e.target.value) return;
                                setDate(e.target.value);
                                setSlot(null);
                              }}
                            />
                          </Field>
                        </div>
                      )}
                    </fieldset>
                    <div className="mt-5 space-y-3" ref={slotBox}>
                      {slotErrorText && (
                        <div data-testid="book-slot-error">
                          <Alert tone="danger">{slotErrorText}</Alert>
                        </div>
                      )}
                      <SlotPicker
                        name="slot"
                        legend={`${t('4. اختر الوقت', '4. Choose a time')} — ${f.day(date)}`}
                        query={slots}
                        value={slot}
                        onChange={(v) => {
                          setSlot(v);
                          setSlotError(null);
                        }}
                        empty={t('ما فيه أوقات متاحة في هذا اليوم. جرّب يوم ثاني أو «أي موظف».', 'No available times on this day. Try another day or “any staff”.')}
                      />
                    </div>
                  </Card>
                )}

                {service && slot && (
                  <Card title={t('5. بياناتك', '5. Your details')}>
                    <div className="space-y-4">
                      <Field label={t('الاسم', 'Name')} htmlFor="bk-name">
                        <Input id="bk-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoComplete="name" />
                      </Field>
                      <Field label={t('رقم الجوال', 'Mobile number')} htmlFor="bk-phone" hint={smsConnected ? t('نرسل لك عليه تأكيد الحجز وتذكير قبل الموعد.', 'We send your confirmation and a reminder to this number.') : t('يستخدمه المحل للتواصل معك بخصوص موعدك.', 'The business uses it to contact you about your appointment.')} error={phone && !phoneOk ? t('اكتب رقم جوال سعودي صحيح يبدأ بـ 05', 'Enter a valid Saudi mobile starting with 05') : undefined}>
                        <Input id="bk-phone" dir="ltr" inputMode="tel" placeholder="05xxxxxxxx" value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" />
                      </Field>
                      <Field label={t('ملاحظات (اختياري)', 'Notes (optional)')} htmlFor="bk-notes">
                        <Textarea id="bk-notes" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={300} className="min-h-16" />
                      </Field>

                      <dl className="space-y-1.5 rounded-xl bg-surface-2 p-3 text-sm" data-testid="book-summary">
                        <div className="flex justify-between gap-3">
                          <dt className="text-muted">{t('الخدمة', 'Service')}</dt>
                          <dd className="font-semibold">{serviceName(locale, service)}</dd>
                        </div>
                        <div className="flex justify-between gap-3">
                          <dt className="text-muted">{t('الموظف', 'Staff')}</dt>
                          <dd className="font-semibold">{resourceId === ANY ? t('أي موظف متاح', 'Any available staff') : staffName(locale, staff.find((r) => r.id === resourceId) ?? { nameAr: '—', nameEn: null })}</dd>
                        </div>
                        <div className="flex justify-between gap-3">
                          <dt className="text-muted">{t('الموعد', 'When')}</dt>
                          <dd className="font-semibold">
                            {f.day(date!)} · <TimeText>{f.clock(slot)}</TimeText>
                          </dd>
                        </div>
                        <div className="flex justify-between gap-3">
                          <dt className="text-muted">{t('السعر', 'Price')}</dt>
                          <dd className="font-semibold">
                            <Money value={service.price} />
                          </dd>
                        </div>
                      </dl>
                      <p className="text-xs text-muted">
                        {t('الدفع في المحل عند الموعد.', 'You pay at the business at your appointment.')}{' '}
                        {o.cancelCutoffMin > 0
                          ? t(`تقدر تلغي من رابط الحجز حتى قبل الموعد بـ${durationText(o.cancelCutoffMin, 'ar', number)}.`, `You can cancel from your booking link up to ${durationText(o.cancelCutoffMin, 'en', number)} before.`)
                          : t('تقدر تلغي من رابط الحجز حتى وقت الموعد.', 'You can cancel from your booking link until the appointment time.')}
                      </p>
                      {error && <Alert tone="danger">{error}</Alert>}
                      <Button size="lg" className="w-full" onClick={submit} loading={busy} disabled={!valid} data-testid="book-confirm">
                        {t('أكّد الحجز', 'Confirm booking')}
                      </Button>
                    </div>
                  </Card>
                )}
              </>
            ) : null}
          </>
        )}
        {store.data?.showPoweredBy && <p className="pt-4 text-center text-xs text-muted">{t('المتجر مقدم من تسنّد', 'Powered by TASANAD')}</p>}
      </main>
    </div>
  );
}
