'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { SLOT_INTERVALS, type BookingSettings } from '@tasanad/domain';
import { useI18n } from '@/i18n';
import { api, ApiError } from '@/lib/api';
import { useCan, useMe, usePublicConfig } from '@/lib/session';
import { durationText } from '@/lib/bookings';
import { BookingsTabs } from '@/components/bookings';
import { CopyButton } from '@/components/gift-cards';
import { Alert, Button, Card, ErrorState, Field, Input, Loading, PageHeader, Select } from '@/components/ui';

const LEAD = [0, 15, 30, 60, 120, 180, 360, 720, 1440, 2880];
const CUTOFF = [0, 60, 120, 180, 360, 720, 1440, 2880];
const REMINDER = [60, 120, 180, 360, 720, 1440, 2880];

export default function BookingSettingsPage() {
  const { t, locale, number } = useI18n();
  const can = useCan();
  const me = useMe();
  const qc = useQueryClient();
  const dur = (m: number) => durationText(m, locale, number);
  const smsConnected = usePublicConfig().data?.messaging?.smsConnected === true;
  const q = useQuery<BookingSettings>({ queryKey: ['booking-settings'], queryFn: () => api('/bookings/settings') });
  const [f, setF] = useState<BookingSettings | null>(null);
  useEffect(() => {
    if (q.data && !f) setF(q.data);
  }, [q.data, f]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const editable = can('settings.manage');
  const slug = me.data?.memberships.find((m) => m.tenantId === me.data?.activeTenantId)?.slug;
  const storeUrl = slug && typeof window !== 'undefined' ? `${window.location.origin}/store/${slug}/book` : null;
  const maxDaysOk = !!f && Number.isInteger(f.maxDaysAhead) && f.maxDaysAhead >= 1 && f.maxDaysAhead <= 365;

  async function save() {
    if (!f) return;
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const r = await api<BookingSettings>('/bookings/settings', { method: 'PUT', body: f });
      setF(r);
      qc.setQueryData(['booking-settings'], r);
      void qc.invalidateQueries({ queryKey: ['booking-slots'] });
      setSaved(true);
    } catch (e) {
      setError(e instanceof ApiError ? e.text(locale) : t('صار خطأ', 'Something went wrong'));
    } finally {
      setBusy(false);
    }
  }

  const option = (v: number) => (
    <option key={v} value={v}>
      {dur(v)}
    </option>
  );

  return (
    <>
      <PageHeader title={t('الحجوزات', 'Bookings')} subtitle={t('سياسة الحجز من المتجر: متى يحجز العميل، وإلى متى يقدر يلغي.', 'Online booking policy: when customers can book and until when they can cancel.')} />
      <BookingsTabs />
      {q.isPending || !f ? (
        q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : <Loading />
      ) : (
        <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
          <Card title={t('سياسة الحجز', 'Booking policy')}>
            <fieldset disabled={!editable || busy} className="space-y-5">
              <label className="flex items-start gap-3 text-sm">
                <input type="checkbox" className="mt-0.5 size-5 accent-[var(--primary)]" checked={f.onlineEnabled} onChange={(e) => setF({ ...f, onlineEnabled: e.target.checked })} data-testid="settings-online" />
                <span>
                  <span className="block font-semibold">{t('الحجز من المتجر الإلكتروني', 'Online booking from the store')}</span>
                  <span className="text-xs text-muted">{t('إذا أوقفته، الحجز يبقى متاح من اللوحة فقط.', 'When off, bookings can still be made from the dashboard.')}</span>
                </span>
              </label>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label={t('الفاصل بين الأوقات المعروضة', 'Interval between listed times')} htmlFor="st-interval" hint={t('مثلًا 15 دقيقة: 10:00، 10:15، 10:30…', 'E.g. 15 minutes: 10:00, 10:15, 10:30…')}>
                  <Select id="st-interval" value={f.slotIntervalMin} onChange={(e) => setF({ ...f, slotIntervalMin: Number(e.target.value) })}>
                    {SLOT_INTERVALS.map(option)}
                  </Select>
                </Field>
                <Field label={t('أقل مدة قبل الموعد', 'Minimum notice')} htmlFor="st-lead" hint={t('ما يقدر العميل يحجز موعد أقرب من كذا.', 'Customers cannot book closer than this.')}>
                  <Select id="st-lead" value={f.minLeadMin} onChange={(e) => setF({ ...f, minLeadMin: Number(e.target.value) })}>
                    {(LEAD.includes(f.minLeadMin) ? LEAD : [...LEAD, f.minLeadMin].sort((a, b) => a - b)).map(option)}
                  </Select>
                </Field>
                <Field label={t('أبعد موعد (بالأيام)', 'Book up to (days ahead)')} htmlFor="st-days" error={!maxDaysOk ? t('من 1 إلى 365 يوم', '1 to 365 days') : undefined}>
                  <Input id="st-days" type="number" min={1} max={365} dir="ltr" value={Number.isNaN(f.maxDaysAhead) ? '' : f.maxDaysAhead} onChange={(e) => setF({ ...f, maxDaysAhead: e.target.valueAsNumber })} />
                </Field>
                <Field label={t('الإلغاء من رابط العميل متاح حتى', 'Customers can cancel online up to')} htmlFor="st-cutoff" hint={t('قبل الموعد بهذي المدة. بعدها يتواصل العميل مع المحل.', 'Before the appointment. After that the customer contacts you.')}>
                  <Select id="st-cutoff" value={f.cancelCutoffMin} onChange={(e) => setF({ ...f, cancelCutoffMin: Number(e.target.value) })}>
                    {(CUTOFF.includes(f.cancelCutoffMin) ? CUTOFF : [...CUTOFF, f.cancelCutoffMin].sort((a, b) => a - b)).map(option)}
                  </Select>
                </Field>
                <Field
                  label={t('رسالة تذكير قبل الموعد', 'Reminder before the appointment')}
                  htmlFor="st-reminder"
                  hint={smsConnected ? undefined : t('تنجدول مع كل حجز، وما تنرسل فعليًا إلا بعد ربط مزود الرسائل (غير مربوط حاليًا).', 'Scheduled with each booking, but only sent once a messaging provider is connected (not connected yet).')}
                >
                  <Select id="st-reminder" value={f.reminderMin ?? ''} onChange={(e) => setF({ ...f, reminderMin: e.target.value ? Number(e.target.value) : null })}>
                    <option value="">{t('بدون تذكير', 'No reminder')}</option>
                    {(f.reminderMin === null || REMINDER.includes(f.reminderMin) ? REMINDER : [...REMINDER, f.reminderMin].sort((a, b) => a - b)).map(option)}
                  </Select>
                </Field>
              </div>
            </fieldset>
            {!editable && (
              <p className="mt-4 text-xs text-muted">{t('تعديل السياسة لصاحب المنشأة أو المدير العام.', 'Only the owner or general manager can change the policy.')}</p>
            )}
            {error && (
              <div className="mt-4">
                <Alert tone="danger">{error}</Alert>
              </div>
            )}
            {saved && (
              <div className="mt-4">
                <Alert tone="success">{t('انحفظت الإعدادات', 'Settings saved')}</Alert>
              </div>
            )}
            {editable && (
              <div className="mt-5 flex justify-end">
                <Button onClick={save} loading={busy} disabled={!maxDaysOk} data-testid="settings-save">
                  {t('احفظ', 'Save')}
                </Button>
              </div>
            )}
          </Card>
          <Card title={t('رابط الحجز للعملاء', 'Customer booking link')}>
            {f.onlineEnabled && storeUrl ? (
              <div className="space-y-3">
                <bdi dir="ltr" className="block font-mono text-xs break-all">
                  {storeUrl}
                </bdi>
                <CopyButton value={storeUrl} label={t('انسخ الرابط', 'Copy link')} />
                <p className="text-xs text-muted">{t('يظهر زر «احجز موعد» في المتجر إذا فيه موظف ظاهر للعملاء يقدّم خدمة.', 'The “Book an appointment” button shows in your store when a visible staff member offers a service.')}</p>
              </div>
            ) : (
              <p className="text-sm text-muted">{t('الحجز من المتجر موقوف.', 'Online booking is off.')}</p>
            )}
          </Card>
        </div>
      )}
    </>
  );
}
