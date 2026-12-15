'use client';

import { useParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { riyadhDateOf } from '@tasanad/domain';
import { useI18n } from '@/i18n';
import { api, ApiError } from '@/lib/api';
import { brandStyle } from '@/lib/brand-color';
import { durationText, serviceName, staffName, useBookingFormat, type BookingStatus } from '@/lib/bookings';
import { BookingStatusBadge, TimeText } from '@/components/bookings';
import { Prefs } from '@/components/prefs';
import { Alert, Button, ButtonLink, Card, ErrorState, Loading, Money, Num } from '@/components/ui';

interface CustomerBooking {
  bookingNo: string;
  status: BookingStatus;
  serviceNameAr: string;
  serviceNameEn: string | null;
  durationMinutes: number;
  price: number;
  resourceNameAr: string;
  resourceNameEn: string | null;
  customerName: string;
  startsAt: string;
  endsAt: string;
  cancelledAt: string | null;
  cancelledByType: 'CUSTOMER' | 'STAFF' | null;
  branchName: string;
  branchAddress: string | null;
  branchDistrict: string | null;
  lat: number | null;
  lng: number | null;
  storeNameAr: string;
  storeNameEn: string | null;
  slug: string | null;
  brand: { primary?: string } | null;
  showPoweredBy: boolean;
  canCancel: boolean;
  cancelCutoffMin: number;
}

/**
 * صفحة الحجز للعميل (عامة؛ الرمز في الرابط هو المفتاح).
 * لا تعرض جوال العميل ولا ملاحظات الموظفين، والصفحة لا تُرسل Referer.
 */
export default function CustomerBookingPage() {
  const { token } = useParams<{ token: string }>();
  const { t, locale, number } = useI18n();
  const f = useBookingFormat();
  const qc = useQueryClient();
  const q = useQuery<CustomerBooking>({ queryKey: ['customer-booking', token], queryFn: () => api(`/booking/${encodeURIComponent(token)}`), retry: false, refetchInterval: 60_000 });
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const notFound = q.error instanceof ApiError && q.error.status === 404;
  const b = q.data;
  const storeName = b ? (locale === 'ar' ? b.storeNameAr : b.storeNameEn ?? b.storeNameAr) : '';

  async function cancel() {
    setBusy(true);
    setError(null);
    try {
      const r = await api<CustomerBooking>(`/booking/${encodeURIComponent(token)}/cancel`, { body: {} });
      qc.setQueryData(['customer-booking', token], r);
      setConfirming(false);
    } catch (e) {
      setError(e instanceof ApiError ? e.text(locale) : t('صار خطأ، حاول مرة ثانية', 'Something went wrong, please try again'));
      void q.refetch();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-dvh bg-bg" style={brandStyle(b?.brand)}>
      <header className="border-b border-border bg-surface">
        <div className="mx-auto flex max-w-xl items-center justify-between gap-3 px-4 py-3">
          <p className="truncate text-lg font-bold">{storeName || t('حجزك', 'Your booking')}</p>
          <Prefs compact />
        </div>
      </header>
      <main className="mx-auto max-w-xl space-y-4 px-4 py-6">
        {q.isPending ? (
          <Loading />
        ) : notFound ? (
          <Card>
            <h1 className="text-xl font-bold">{t('ما لقينا الحجز', 'Booking not found')}</h1>
            <p className="mt-2 text-sm text-muted">{t('تأكد إنك فتحت الرابط كامل كما وصلك.', 'Make sure you opened the full link as you received it.')}</p>
          </Card>
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : b ? (
          <>
            <h1 className="text-2xl font-bold">
              {t('هلا ', 'Hello ')}
              {b.customerName}
            </h1>
            <StatusAlert b={b} />
            <Card>
              <div className="mb-3 flex items-center justify-between gap-3">
                <p className="text-sm text-muted">
                  {t('رقم الحجز', 'Booking no.')} <Num className="font-bold text-text">{b.bookingNo}</Num>
                </p>
                <span data-testid="customer-booking-status">
                  <BookingStatusBadge status={b.status} />
                </span>
              </div>
              <dl className="space-y-2 text-sm">
                <Line k={t('الخدمة', 'Service')}>{serviceName(locale, b)}</Line>
                <Line k={t('الموظف', 'Staff member')}>{staffName(locale, b)}</Line>
                <Line k={t('اليوم', 'Day')}>{f.day(riyadhDateOf(new Date(b.startsAt).getTime()))}</Line>
                <Line k={t('الوقت', 'Time')}>
                  <TimeText>{f.range(b.startsAt, b.endsAt)}</TimeText>
                </Line>
                <Line k={t('المدة', 'Duration')}>{durationText(b.durationMinutes, locale, number)}</Line>
                <Line k={t('السعر', 'Price')}>
                  <Money value={b.price} />
                </Line>
                <Line k={t('الفرع', 'Branch')}>
                  {b.branchName}
                  {(b.branchDistrict || b.branchAddress) && <span className="block text-xs text-muted">{[b.branchDistrict, b.branchAddress].filter(Boolean).join('، ')}</span>}
                </Line>
              </dl>
              <p className="mt-4 rounded-xl bg-surface-2 px-3 py-2 text-sm">{t('الدفع في المحل عند الموعد.', 'You pay at the business at your appointment.')}</p>
              {b.lat != null && b.lng != null && (
                <a href={`https://www.google.com/maps/search/?api=1&query=${b.lat},${b.lng}`} target="_blank" rel="noopener noreferrer" className="mt-3 inline-block text-sm font-semibold underline">
                  {t('موقع الفرع على الخريطة', 'Branch location on the map')}
                </a>
              )}
            </Card>

            {b.status === 'CONFIRMED' && (
              <Card>
                {b.canCancel ? (
                  confirming ? (
                    <div className="space-y-3">
                      <p className="text-sm font-semibold">{t('متأكد تبي تلغي الموعد؟', 'Are you sure you want to cancel?')}</p>
                      <div className="flex flex-wrap gap-2">
                        <Button variant="danger" onClick={cancel} loading={busy} data-testid="customer-cancel-confirm">
                          {t('إيه، ألغِ الحجز', 'Yes, cancel it')}
                        </Button>
                        <Button variant="secondary" onClick={() => setConfirming(false)} disabled={busy}>
                          {t('لا، خلّه', 'No, keep it')}
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <Button variant="secondary" onClick={() => setConfirming(true)} data-testid="customer-cancel">
                        {t('إلغاء الحجز', 'Cancel booking')}
                      </Button>
                      {b.cancelCutoffMin > 0 && (
                        <p className="text-xs text-muted">
                          {t(`الإلغاء من هنا متاح حتى قبل الموعد بـ${durationText(b.cancelCutoffMin, 'ar', number)}.`, `Online cancellation is available up to ${durationText(b.cancelCutoffMin, 'en', number)} before the appointment.`)}
                        </p>
                      )}
                    </div>
                  )
                ) : (
                  <p className="text-sm text-muted">{t('فات وقت الإلغاء من الرابط. إذا تبي تلغي أو تغيّر الموعد تواصل مع المحل.', 'Online cancellation has closed. To cancel or change, please contact the business.')}</p>
                )}
                {error && (
                  <div className="mt-3">
                    <Alert tone="danger">{error}</Alert>
                  </div>
                )}
              </Card>
            )}

            {b.slug && b.status !== 'CONFIRMED' && b.status !== 'CHECKED_IN' && (
              <ButtonLink href={`/store/${b.slug}/book`} className="w-full" size="lg">
                {t('احجز موعد جديد', 'Book a new appointment')}
              </ButtonLink>
            )}
            <p className="text-center text-xs text-muted">{t('احتفظ بالرابط لنفسك: أي شخص معه الرابط يقدر يلغي الحجز.', 'Keep this link private: anyone with it can cancel the booking.')}</p>
            {b.showPoweredBy && <p className="text-center text-xs text-muted">{t('مقدم من تسنّد', 'Powered by TASANAD')}</p>}
          </>
        ) : null}
      </main>
    </div>
  );
}

function StatusAlert({ b }: { b: CustomerBooking }) {
  const { t } = useI18n();
  switch (b.status) {
    case 'CONFIRMED':
      return <Alert tone="success" title={t('حجزك مؤكد', 'Your booking is confirmed')}>{t('ننتظرك في الموعد. احرص توصل قبل وقتك بدقايق.', 'We look forward to seeing you. Please arrive a few minutes early.')}</Alert>;
    case 'CHECKED_IN':
      return <Alert tone="info" title={t('وصلت، حياك الله', 'You have checked in — welcome')} />;
    case 'COMPLETED':
      return <Alert tone="success" title={t('اكتمل موعدك، نشكرك', 'Your appointment is complete — thank you')} />;
    case 'NO_SHOW':
      return <Alert tone="warning" title={t('فاتك الموعد', 'You missed this appointment')}>{t('تقدر تحجز موعد جديد متى ما ناسبك.', 'You can book a new appointment any time.')}</Alert>;
    case 'CANCELLED':
      return (
        <Alert tone="warning" title={t('الحجز ملغي', 'This booking is cancelled')}>
          {b.cancelledByType === 'CUSTOMER' ? t('ألغيت الحجز من الرابط.', 'You cancelled this booking.') : t('ألغاه المحل. للاستفسار تواصل معهم.', 'The business cancelled it. Please contact them with any questions.')}
        </Alert>
      );
  }
}

function Line({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-muted">{k}</dt>
      <dd className="text-end font-semibold">{children}</dd>
    </div>
  );
}
