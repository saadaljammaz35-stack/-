'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { parseSarToHalalas, halalasToDecimalString } from '@tasanad/domain';
import { useI18n } from '@/i18n';
import { api, ApiError } from '@/lib/api';
import { Alert, Button, Card, ErrorState, Field, Input, Loading, Num, PageHeader, Select } from '@/components/ui';

interface Settings {
  'platform.vat': { mode: 'NONE' | 'EXCLUSIVE' | 'INCLUSIVE'; rateBp: number };
  'commission.policy': { feePerOrder: number; kioskElectronic: boolean; tableQrElectronic: boolean; mixedPayment: 'NONE' | 'IF_ANY_ONLINE' };
  'partners.program': { rateBp: number; durationMonths: number; minPayout: number; includeOneTimeFees: boolean; holdDays: number };
  'support.contacts': { whatsapp: string | null; email: string | null };
  'onboarding.sla': { minBusinessDays: number; maxBusinessDays: number };
  'subscription.policy': { graceDays: number; retentionDays: number };
}
type Key = keyof Settings;

function useSave<K extends Key>(key: K) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: Settings[K]) => api(`/os/settings/${key}`, { method: 'PUT', body: v }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['os-settings'] });
      void qc.invalidateQueries({ queryKey: ['public-config'] });
    },
  });
}

function SaveRow({ m, onSave }: { m: ReturnType<typeof useSave>; onSave: () => void }) {
  const { t, locale } = useI18n();
  return (
    <div className="mt-4 flex flex-wrap items-center gap-3">
      <Button loading={m.isPending} onClick={onSave}>
        {t('احفظ', 'Save')}
      </Button>
      {m.isSuccess && <span className="text-sm font-semibold text-success">{t('انحفظ ✓', 'Saved ✓')}</span>}
      {m.isError && <span className="text-sm font-semibold text-danger">{m.error instanceof ApiError ? m.error.text(locale) : 'Error'}</span>}
    </div>
  );
}

function Toggle({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode }) {
  return (
    <label className="flex items-center gap-3 text-sm">
      <input type="checkbox" className="size-5 accent-[var(--primary)]" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {children}
    </label>
  );
}

function sarInput(h: number) {
  return halalasToDecimalString(h);
}
function toHalalas(v: string): number | null {
  try {
    return parseSarToHalalas(v);
  } catch {
    return null;
  }
}

export default function OsSettings() {
  const { t } = useI18n();
  const q = useQuery({ queryKey: ['os-settings'], queryFn: () => api<Settings>('/os/settings') });
  if (q.isPending) return <Loading />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  return (
    <div className="space-y-6">
      <PageHeader title={t('إعدادات المنصة', 'Platform settings')} subtitle={t('كل تغيير يُسجل في سجل العمليات.', 'Every change is written to the audit log.')} />
      <SupportForm value={q.data['support.contacts']} />
      <CommissionForm value={q.data['commission.policy']} />
      <VatForm value={q.data['platform.vat']} />
      <SlaForm value={q.data['onboarding.sla']} />
      <PartnersForm value={q.data['partners.program']} />
      <Card title={t('سياسة الاشتراك', 'Subscription policy')}>
        <p className="text-sm">
          {t('مهلة السماح: ', 'Grace period: ')}
          <Num>{q.data['subscription.policy'].graceDays}</Num> {t('يوم', 'days')} · {t('مدة حفظ البيانات بعد الإيقاف: ', 'Data retention after suspension: ')}
          <Num>{q.data['subscription.policy'].retentionDays}</Num> {t('يوم', 'days')}
        </p>
        <p className="mt-2 text-xs text-muted">{t('قيم ثابتة بقرار المؤسس ولا تتغير من هنا.', 'Fixed by founder decision; not editable here.')}</p>
      </Card>
    </div>
  );
}

function SupportForm({ value }: { value: Settings['support.contacts'] }) {
  const { t } = useI18n();
  const m = useSave('support.contacts');
  const [wa, setWa] = useState(value.whatsapp ?? '');
  const [email, setEmail] = useState(value.email ?? '');
  useEffect(() => {
    setWa(value.whatsapp ?? '');
    setEmail(value.email ?? '');
  }, [value]);
  return (
    <Card title={t('وسائل التواصل مع الدعم', 'Support contacts')}>
      <p className="mb-4 text-sm text-muted">{t('تظهر للتجار وفي الموقع. اتركها فاضية إذا ما عندك رقم أو بريد رسمي للحين.', 'Shown to merchants and on the site. Leave empty until you have official ones.')}</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('واتساب', 'WhatsApp')} htmlFor="s-wa" hint="+9665XXXXXXXX">
          <Input id="s-wa" dir="ltr" value={wa} onChange={(e) => setWa(e.target.value)} />
        </Field>
        <Field label={t('البريد', 'Email')} htmlFor="s-email">
          <Input id="s-email" dir="ltr" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
      </div>
      <SaveRow m={m as never} onSave={() => m.mutate({ whatsapp: wa.trim() || null, email: email.trim() || null })} />
    </Card>
  );
}

function CommissionForm({ value }: { value: Settings['commission.policy'] }) {
  const { t } = useI18n();
  const m = useSave('commission.policy');
  const [fee, setFee] = useState(sarInput(value.feePerOrder));
  const [v, setV] = useState(value);
  const fh = toHalalas(fee);
  return (
    <Card title={t('سياسة العمولة', 'Commission policy')}>
      <p className="mb-4 text-sm text-muted">
        {t('الطلبات الأونلاين المدفوعة إلكترونيًا فقط. نقطة البيع والدفع عند الاستلام بدون عمولة دائمًا، ولا تتكرر العمولة على نفس الطلب.', 'Online orders paid electronically only. POS and pay-at-pickup are always free, and a fee is never charged twice per order.')}
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('العمولة لكل طلب (ر.س)', 'Fee per order (SAR)')} htmlFor="c-fee" error={fh === null ? t('مبلغ غير صحيح', 'Invalid amount') : undefined}>
          <Input id="c-fee" dir="ltr" inputMode="decimal" value={fee} onChange={(e) => setFee(e.target.value)} />
        </Field>
        <Field label={t('الدفع المختلط (جزء إلكتروني وجزء نقدي)', 'Mixed payment')} htmlFor="c-mixed">
          <Select id="c-mixed" value={v.mixedPayment} onChange={(e) => setV({ ...v, mixedPayment: e.target.value as 'NONE' | 'IF_ANY_ONLINE' })}>
            <option value="NONE">{t('بدون عمولة', 'No fee')}</option>
            <option value="IF_ANY_ONLINE">{t('عمولة إذا فيه أي جزء إلكتروني', 'Fee if any part is online')}</option>
          </Select>
        </Field>
      </div>
      <div className="mt-4 space-y-2">
        <Toggle checked={v.kioskElectronic} onChange={(x) => setV({ ...v, kioskElectronic: x })}>
          {t('احتساب العمولة على طلبات الكشك المدفوعة إلكترونيًا', 'Charge on electronically paid kiosk orders')}
        </Toggle>
        <Toggle checked={v.tableQrElectronic} onChange={(x) => setV({ ...v, tableQrElectronic: x })}>
          {t('احتساب العمولة على طلبات الطاولة المدفوعة إلكترونيًا', 'Charge on electronically paid table-QR orders')}
        </Toggle>
      </div>
      <SaveRow m={m as never} onSave={() => fh !== null && m.mutate({ ...v, feePerOrder: fh })} />
    </Card>
  );
}

function VatForm({ value }: { value: Settings['platform.vat'] }) {
  const { t } = useI18n();
  const m = useSave('platform.vat');
  const [mode, setMode] = useState(value.mode);
  const [rate, setRate] = useState(String(value.rateBp / 100));
  const bp = Math.round(Number(rate) * 100);
  return (
    <Card title={t('ضريبة القيمة المضافة على اشتراكات تسنّد', 'VAT on TASANAD subscriptions')}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('طريقة الاحتساب', 'Mode')} htmlFor="v-mode">
          <Select id="v-mode" value={mode} onChange={(e) => setMode(e.target.value as Settings['platform.vat']['mode'])}>
            <option value="NONE">{t('بدون ضريبة', 'No VAT')}</option>
            <option value="EXCLUSIVE">{t('تُضاف على السعر', 'Added on top')}</option>
            <option value="INCLUSIVE">{t('شاملة في السعر', 'Included in price')}</option>
          </Select>
        </Field>
        <Field label={t('النسبة ٪', 'Rate %')} htmlFor="v-rate">
          <Input id="v-rate" dir="ltr" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} />
        </Field>
      </div>
      <SaveRow m={m as never} onSave={() => Number.isFinite(bp) && m.mutate({ mode, rateBp: bp })} />
    </Card>
  );
}

function SlaForm({ value }: { value: Settings['onboarding.sla'] }) {
  const { t } = useI18n();
  const m = useSave('onboarding.sla');
  const [min, setMin] = useState(String(value.minBusinessDays));
  const [max, setMax] = useState(String(value.maxBusinessDays));
  return (
    <Card title={t('مدة التجهيز (أيام عمل)', 'Setup time (business days)')}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('من', 'From')} htmlFor="sla-min">
          <Input id="sla-min" dir="ltr" inputMode="numeric" value={min} onChange={(e) => setMin(e.target.value)} />
        </Field>
        <Field label={t('إلى', 'To')} htmlFor="sla-max">
          <Input id="sla-max" dir="ltr" inputMode="numeric" value={max} onChange={(e) => setMax(e.target.value)} />
        </Field>
      </div>
      <SaveRow m={m as never} onSave={() => m.mutate({ minBusinessDays: parseInt(min, 10), maxBusinessDays: parseInt(max, 10) })} />
    </Card>
  );
}

function PartnersForm({ value }: { value: Settings['partners.program'] }) {
  const { t } = useI18n();
  const m = useSave('partners.program');
  const [rate, setRate] = useState(String(value.rateBp / 100));
  const [months, setMonths] = useState(String(value.durationMonths));
  const [minPayout, setMinPayout] = useState(sarInput(value.minPayout));
  const [oneTime, setOneTime] = useState(value.includeOneTimeFees);
  const [hold, setHold] = useState(String(value.holdDays));
  const mp = toHalalas(minPayout);
  const holdDays = /^\d{1,3}$/.test(hold.trim()) && Number(hold) <= 120 ? Number(hold) : null;
  return (
    <Card title={t('برنامج الشركاء', 'Partners programme')}>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Field label={t('النسبة ٪', 'Rate %')} htmlFor="p-rate">
          <Input id="p-rate" dir="ltr" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} />
        </Field>
        <Field label={t('المدة بالأشهر', 'Duration (months)')} htmlFor="p-months">
          <Input id="p-months" dir="ltr" inputMode="numeric" value={months} onChange={(e) => setMonths(e.target.value)} />
        </Field>
        <Field label={t('الحد الأدنى للصرف (ر.س)', 'Minimum payout (SAR)')} htmlFor="p-min" error={mp === null ? t('مبلغ غير صحيح', 'Invalid amount') : undefined}>
          <Input id="p-min" dir="ltr" inputMode="decimal" value={minPayout} onChange={(e) => setMinPayout(e.target.value)} />
        </Field>
        <Field
          label={t('فترة الانتظار (أيام)', 'Holding period (days)')}
          htmlFor="p-hold"
          hint={t('بعدها تصير العمولة متاحة للسحب، لتغطية الاسترداد', 'Before a commission becomes withdrawable, to cover refunds')}
          error={holdDays === null ? t('من ٠ إلى ١٢٠ يوم', '0 to 120 days') : undefined}
        >
          <Input id="p-hold" dir="ltr" inputMode="numeric" value={hold} onChange={(e) => setHold(e.target.value)} />
        </Field>
      </div>
      <div className="mt-4">
        <Toggle checked={oneTime} onChange={setOneTime}>
          {t('تشمل الرسوم لمرة وحدة (مثل رسوم التطبيق)', 'Include one-time fees (e.g. app fee)')}
        </Toggle>
      </div>
      <SaveRow
        m={m as never}
        onSave={() =>
          mp !== null &&
          holdDays !== null &&
          m.mutate({ rateBp: Math.round(Number(rate) * 100), durationMonths: parseInt(months, 10), minPayout: mp, includeOneTimeFees: oneTime, holdDays })
        }
      />
      <div className="mt-3">
        <Alert tone="info">
          {t(
            'التغيير يسري على الإحالات اللي تتأهل من الآن. كل إحالة مؤهلة تحتفظ بنسبتها ومدتها وقت تأهلها.',
            'Changes apply to referrals that qualify from now on. Each qualified referral keeps the rate and duration it qualified with.',
          )}
        </Alert>
      </div>
    </Card>
  );
}
