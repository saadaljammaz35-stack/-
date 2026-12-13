'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useI18n, useLabel } from '@/i18n';
import { api, ApiError, fileToBase64 } from '@/lib/api';
import { useMe, usePublicConfig } from '@/lib/session';
import { Alert, Badge, Button, Card, ErrorState, Field, Input, Loading, Money, Num, PageHeader, Progress, Select, Table, Td, Textarea } from '@/components/ui';

interface Task {
  key: string;
  titleAr: string;
  titleEn: string;
  owner: 'MERCHANT' | 'TASANAD';
  doneAt: string | null;
}
interface Hours {
  weekday: number;
  opensAt: string | null;
  closesAt: string | null;
  closed: boolean;
}
interface BranchRow {
  id?: string;
  code?: string;
  nameAr: string;
  nameEn?: string | null;
  city: string;
  district?: string | null;
  address?: string | null;
  phone?: string | null;
  hours: Hours[];
}
interface ImportError {
  rowNumber: number;
  field: string;
  messageAr: string;
  messageEn: string;
}
interface ImportBatch {
  id: string;
  fileId: string;
  status: string;
  totalRows: number;
  validCount: number;
  errors: ImportError[];
  importedCount: number | null;
  createdAt: string;
}
interface OnboardingState {
  id: string;
  stage: string;
  businessData: Record<string, unknown> | null;
  submittedAt: string | null;
  etaFrom: string | null;
  etaTo: string | null;
  missingInfoNote: string | null;
  deliveredAt: string | null;
  editable: boolean;
  progress: number;
  tasks: Task[];
  branches: BranchRow[];
  files: { id: string; purpose: string; originalName: string; mime: string; sizeBytes: number; createdAt: string }[];
  imports: ImportBatch[];
  subscription: { planCode: string; branchCount: number; cameraCount: number; withApplication: boolean };
}

const WEEKDAYS: [string, string][] = [
  ['الأحد', 'Sun'],
  ['الاثنين', 'Mon'],
  ['الثلاثاء', 'Tue'],
  ['الأربعاء', 'Wed'],
  ['الخميس', 'Thu'],
  ['الجمعة', 'Fri'],
  ['السبت', 'Sat'],
];

function useOnboarding() {
  return useQuery<OnboardingState>({ queryKey: ['onboarding'], queryFn: () => api<OnboardingState>('/onboarding'), refetchInterval: 30_000 });
}

function errText(e: unknown, locale: 'ar' | 'en') {
  return e instanceof ApiError ? e.text(locale) : locale === 'ar' ? 'صار خطأ' : 'Error';
}

export default function OnboardingPage() {
  const { t, date } = useI18n();
  const label = useLabel();
  const q = useOnboarding();
  if (q.isPending) return <Loading />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const s = q.data;
  const mine = s.tasks.filter((x) => x.owner === 'MERCHANT');
  const ours = s.tasks.filter((x) => x.owner === 'TASANAD');

  return (
    <div className="space-y-6">
      <PageHeader title={t('تجهيز نظامك', 'Setting up your system')} subtitle={t('سنة اشتراكك تبدأ من يوم التسليم.', 'Your subscription year starts on delivery day.')} />

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm text-muted">{t('المرحلة الحالية', 'Current stage')}</p>
            <p className="mt-1 text-xl font-bold" data-testid="onboarding-stage">
              {label('onboardingStage', s.stage)}
            </p>
          </div>
          <div className="text-end">
            <p className="text-sm text-muted">{t('نسبة الإنجاز', 'Progress')}</p>
            <p className="mt-1 text-xl font-bold">
              <Num>{s.progress}%</Num>
            </p>
          </div>
        </div>
        <div className="mt-4">
          <Progress value={s.progress} label={t('نسبة الإنجاز', 'Progress')} />
        </div>
        {s.etaFrom && s.etaTo && s.stage !== 'DELIVERED' && (
          <p className="mt-3 text-sm text-muted">
            {t('التسليم المتوقع بين ', 'Expected delivery between ')}
            <span className="font-semibold text-text">{date(s.etaFrom)}</span>
            {t(' و ', ' and ')}
            <span className="font-semibold text-text">{date(s.etaTo)}</span>
          </p>
        )}
        {s.stage === 'MISSING_INFORMATION' && s.missingInfoNote && (
          <div className="mt-4">
            <Alert tone="warning" title={t('فريق التجهيز يحتاج منك:', 'Our setup team needs:')}>
              <p className="whitespace-pre-wrap">{s.missingInfoNote}</p>
            </Alert>
          </div>
        )}
        {s.stage === 'DELIVERED' && (
          <div className="mt-4">
            <Alert tone="success" title={t('سلّمناك النظام', 'Your system has been delivered')}>
              {t('تاريخ التسليم: ', 'Delivered on: ')}
              {date(s.deliveredAt)}
            </Alert>
          </div>
        )}
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <TaskList title={t('المطلوب منك', 'Your steps')} tasks={mine} />
        <TaskList title={t('علينا في تسنّد', 'Our steps')} tasks={ours} />
      </div>

      {s.editable ? (
        <>
          <BusinessForm state={s} />
          <BranchesForm state={s} />
          <FilesSection state={s} />
          <SubmitBar />
        </>
      ) : (
        s.stage !== 'DELIVERED' && (
          <Alert tone="info">
            {t('استلمنا بياناتك ونشتغل عليها. إذا احتجنا شي بنرجع لك هنا وبرسالة.', 'We have your details and are working on them. If we need anything we will ask here and by message.')}
          </Alert>
        )
      )}
    </div>
  );
}

function TaskList({ title, tasks }: { title: string; tasks: Task[] }) {
  const { t, date } = useI18n();
  return (
    <Card title={title}>
      <ul className="space-y-2.5">
        {tasks.map((task) => (
          <li key={task.key} className="flex items-start gap-3 text-sm">
            <span
              aria-hidden
              className={`mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full text-xs ${task.doneAt ? 'bg-success text-white' : 'border border-border'}`}
            >
              {task.doneAt ? '✓' : ''}
            </span>
            <span className="flex-1">
              {t(task.titleAr, task.titleEn)}
              <span className="sr-only">{task.doneAt ? t(' — تم', ' — done') : t(' — لم يتم', ' — pending')}</span>
            </span>
            {task.doneAt && <span className="text-xs text-muted">{date(task.doneAt)}</span>}
          </li>
        ))}
      </ul>
    </Card>
  );
}

function BusinessForm({ state }: { state: OnboardingState }) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const me = useMe();
  const cfg = usePublicConfig();
  const bd = (state.businessData ?? {}) as Record<string, string | boolean | null | undefined>;
  const [f, setF] = useState(() => ({
    nameAr: (bd.nameAr as string) ?? '',
    nameEn: (bd.nameEn as string) ?? '',
    businessTypeCode: (bd.businessTypeCode as string) ?? '',
    contactPhone: (bd.contactPhone as string) ?? '',
    contactEmail: (bd.contactEmail as string) ?? '',
    whatsapp: (bd.whatsapp as string) ?? '',
    city: (bd.city as string) ?? '',
    vatRegistered: (bd.vatRegistered as boolean) ?? false,
    vatNumber: (bd.vatNumber as string) ?? '',
    pricesIncludeVat: (bd.pricesIncludeVat as boolean) ?? true,
    commercialRegistration: (bd.commercialRegistration as string) ?? '',
    brandPrimary: (bd.brandPrimary as string) ?? '#501D2D',
    brandSecondary: (bd.brandSecondary as string) ?? '#FF692E',
    desiredDomain: (bd.desiredDomain as string) ?? '',
    notes: (bd.notes as string) ?? '',
  }));
  // تعبئة أولية من الحساب ونوع النشاط المختار عند الدفع
  const membership = me.data?.memberships.find((m) => m.tenantId === me.data?.activeTenantId);
  useEffect(() => {
    if (!me.data) return;
    setF((p) => ({
      ...p,
      nameAr: p.nameAr || membership?.nameAr || '',
      businessTypeCode: p.businessTypeCode || membership?.businessType || '',
      contactPhone: p.contactPhone || me.data!.user.phone,
      contactEmail: p.contactEmail || me.data!.user.email || '',
    }));
  }, [me.data, membership?.nameAr, membership?.businessType]);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((p) => ({ ...p, [k]: v }));

  const m = useMutation({
    mutationFn: () =>
      api('/onboarding/business', {
        method: 'PUT',
        body: {
          ...f,
          nameEn: f.nameEn || null,
          whatsapp: f.whatsapp || null,
          vatNumber: f.vatRegistered ? f.vatNumber || null : null,
          commercialRegistration: f.commercialRegistration || null,
          desiredDomain: f.desiredDomain || null,
          notes: f.notes || null,
        },
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['onboarding'] }),
  });

  return (
    <Card title={t('١. بيانات النشاط', '1. Business details')}>
      <form
        className="grid gap-4 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate();
        }}
        noValidate
      >
        <Field label={t('اسم النشاط بالعربي', 'Name (Arabic)')} htmlFor="b-nameAr">
          <Input id="b-nameAr" value={f.nameAr} onChange={(e) => set('nameAr', e.target.value)} />
        </Field>
        <Field label={t('اسم النشاط بالإنجليزي (اختياري)', 'Name (English, optional)')} htmlFor="b-nameEn">
          <Input id="b-nameEn" dir="ltr" value={f.nameEn} onChange={(e) => set('nameEn', e.target.value)} />
        </Field>
        <Field label={t('نوع النشاط', 'Business type')} htmlFor="b-type">
          <Select id="b-type" value={f.businessTypeCode} onChange={(e) => set('businessTypeCode', e.target.value)}>
            <option value="">{t('اختر…', 'Choose…')}</option>
            {cfg.data?.businessTypes.map((b) => (
              <option key={b.code} value={b.code}>
                {t(b.nameAr, b.nameEn)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('المدينة', 'City')} htmlFor="b-city">
          <Input id="b-city" value={f.city} onChange={(e) => set('city', e.target.value)} />
        </Field>
        <Field label={t('جوال التواصل', 'Contact phone')} htmlFor="b-phone">
          <Input id="b-phone" dir="ltr" inputMode="tel" value={f.contactPhone} onChange={(e) => set('contactPhone', e.target.value)} />
        </Field>
        <Field label={t('بريد التواصل', 'Contact email')} htmlFor="b-email">
          <Input id="b-email" dir="ltr" type="email" value={f.contactEmail} onChange={(e) => set('contactEmail', e.target.value)} />
        </Field>
        <Field label={t('واتساب (اختياري)', 'WhatsApp (optional)')} htmlFor="b-wa">
          <Input id="b-wa" dir="ltr" inputMode="tel" value={f.whatsapp} onChange={(e) => set('whatsapp', e.target.value)} />
        </Field>
        <Field label={t('السجل التجاري (اختياري)', 'Commercial registration (optional)')} htmlFor="b-cr">
          <Input id="b-cr" dir="ltr" value={f.commercialRegistration} onChange={(e) => set('commercialRegistration', e.target.value)} />
        </Field>
        <div className="flex flex-col gap-3 sm:col-span-2">
          <label className="flex items-center gap-3 text-sm">
            <input type="checkbox" className="size-5 accent-[var(--primary)]" checked={f.vatRegistered} onChange={(e) => set('vatRegistered', e.target.checked)} />
            {t('منشأتي مسجلة في ضريبة القيمة المضافة', 'My business is VAT registered')}
          </label>
          {f.vatRegistered && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('الرقم الضريبي', 'VAT number')} htmlFor="b-vat">
                <Input id="b-vat" dir="ltr" inputMode="numeric" value={f.vatNumber} onChange={(e) => set('vatNumber', e.target.value)} />
              </Field>
              <label className="flex items-center gap-3 self-end pb-3 text-sm">
                <input type="checkbox" className="size-5 accent-[var(--primary)]" checked={f.pricesIncludeVat} onChange={(e) => set('pricesIncludeVat', e.target.checked)} />
                {t('أسعاري شاملة الضريبة', 'My prices include VAT')}
              </label>
            </div>
          )}
        </div>
        <Field label={t('اللون الأساسي لعلامتك', 'Brand primary colour')} htmlFor="b-c1">
          <Input id="b-c1" type="color" className="h-11 p-1" value={f.brandPrimary} onChange={(e) => set('brandPrimary', e.target.value.toUpperCase())} />
        </Field>
        <Field label={t('اللون الثانوي', 'Secondary colour')} htmlFor="b-c2">
          <Input id="b-c2" type="color" className="h-11 p-1" value={f.brandSecondary} onChange={(e) => set('brandSecondary', e.target.value.toUpperCase())} />
        </Field>
        <Field label={t('اسم الرابط المفضل لمتجرك (اختياري)', 'Preferred store link name (optional)')} htmlFor="b-domain" hint={t('حروف إنجليزية وأرقام وشرطة', 'Letters, digits and dashes')}>
          <Input id="b-domain" dir="ltr" value={f.desiredDomain} onChange={(e) => set('desiredDomain', e.target.value)} />
        </Field>
        <div className="sm:col-span-2">
          <Field label={t('ملاحظات لفريق التجهيز (اختياري)', 'Notes for the setup team (optional)')} htmlFor="b-notes">
            <Textarea id="b-notes" value={f.notes} onChange={(e) => set('notes', e.target.value)} />
          </Field>
        </div>
        <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
          <Button type="submit" loading={m.isPending} data-testid="save-business">
            {t('احفظ بيانات النشاط', 'Save business details')}
          </Button>
          {m.isSuccess && <span className="text-sm font-semibold text-success">{t('انحفظت ✓', 'Saved ✓')}</span>}
          {m.isError && <span className="text-sm font-semibold text-danger">{errText(m.error, locale)}</span>}
        </div>
      </form>
    </Card>
  );
}

function defaultHours(): Hours[] {
  return WEEKDAYS.map((_, i) => ({ weekday: i, opensAt: '08:00', closesAt: '23:00', closed: false }));
}

function BranchesForm({ state }: { state: OnboardingState }) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const max = state.subscription.branchCount;
  const [rows, setRows] = useState<BranchRow[]>(() =>
    state.branches.length
      ? state.branches.map((b) => ({ ...b, hours: b.hours?.length ? b.hours : defaultHours() }))
      : [{ nameAr: '', city: '', district: '', address: '', phone: '', hours: defaultHours() }],
  );
  const update = (i: number, patch: Partial<BranchRow>) => setRows((r) => r.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const setHours = (i: number, w: number, patch: Partial<Hours>) =>
    setRows((r) => r.map((x, j) => (j === i ? { ...x, hours: x.hours.map((h) => (h.weekday === w ? { ...h, ...patch } : h)) } : x)));

  const m = useMutation({
    mutationFn: () =>
      api('/onboarding/branches', {
        method: 'PUT',
        body: {
          branches: rows.map((b) => ({
            ...(b.code ? { code: b.code } : {}),
            nameAr: b.nameAr.trim(),
            nameEn: b.nameEn || null,
            city: b.city.trim(),
            district: b.district || null,
            address: b.address || null,
            phone: b.phone || null,
            hours: b.hours.map((h) => (h.closed ? { ...h, opensAt: null, closesAt: null } : h)),
          })),
        },
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['onboarding'] }),
  });

  return (
    <Card
      title={t('٢. الفروع', '2. Branches')}
      actions={
        <span className="text-sm text-muted">
          {t('اشتراكك يشمل ', 'Your plan includes ')}
          <Num>{max}</Num>
          {t(' فرع', ' branch(es)')}
        </span>
      }
    >
      <div className="space-y-6">
        {rows.map((b, i) => (
          <fieldset key={i} className="rounded-xl border border-border p-4">
            <legend className="px-2 text-sm font-bold">
              {t('فرع', 'Branch')} <Num>{i + 1}</Num>
              {i === 0 && <span className="ms-2 text-muted">({t('الرئيسي', 'main')})</span>}
            </legend>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <Field label={t('اسم الفرع', 'Branch name')} htmlFor={`br-${i}-name`}>
                <Input id={`br-${i}-name`} value={b.nameAr} onChange={(e) => update(i, { nameAr: e.target.value })} />
              </Field>
              <Field label={t('المدينة', 'City')} htmlFor={`br-${i}-city`}>
                <Input id={`br-${i}-city`} value={b.city} onChange={(e) => update(i, { city: e.target.value })} />
              </Field>
              <Field label={t('الحي', 'District')} htmlFor={`br-${i}-district`}>
                <Input id={`br-${i}-district`} value={b.district ?? ''} onChange={(e) => update(i, { district: e.target.value })} />
              </Field>
              <Field label={t('العنوان', 'Address')} htmlFor={`br-${i}-addr`}>
                <Input id={`br-${i}-addr`} value={b.address ?? ''} onChange={(e) => update(i, { address: e.target.value })} />
              </Field>
              <Field label={t('جوال الفرع', 'Branch phone')} htmlFor={`br-${i}-phone`}>
                <Input id={`br-${i}-phone`} dir="ltr" inputMode="tel" value={b.phone ?? ''} onChange={(e) => update(i, { phone: e.target.value })} />
              </Field>
            </div>
            <details className="mt-4">
              <summary className="cursor-pointer text-sm font-semibold">{t('أوقات الدوام', 'Opening hours')}</summary>
              <div className="mt-3 space-y-2">
                {b.hours.map((h) => (
                  <div key={h.weekday} className="flex flex-wrap items-center gap-3 text-sm">
                    <span className="w-20 font-semibold">{t(WEEKDAYS[h.weekday]![0], WEEKDAYS[h.weekday]![1])}</span>
                    <Input type="time" dir="ltr" className="h-9 w-32" disabled={h.closed} value={h.opensAt ?? ''} onChange={(e) => setHours(i, h.weekday, { opensAt: e.target.value })} aria-label={t('يفتح', 'Opens')} />
                    <span>–</span>
                    <Input type="time" dir="ltr" className="h-9 w-32" disabled={h.closed} value={h.closesAt ?? ''} onChange={(e) => setHours(i, h.weekday, { closesAt: e.target.value })} aria-label={t('يقفل', 'Closes')} />
                    <label className="flex items-center gap-2">
                      <input type="checkbox" checked={h.closed} onChange={(e) => setHours(i, h.weekday, { closed: e.target.checked })} />
                      {t('مغلق', 'Closed')}
                    </label>
                  </div>
                ))}
              </div>
            </details>
            {rows.length > 1 && (
              <button type="button" className="mt-3 text-sm font-semibold text-danger underline" onClick={() => setRows((r) => r.filter((_, j) => j !== i))}>
                {t('احذف هذا الفرع', 'Remove this branch')}
              </button>
            )}
          </fieldset>
        ))}
        <div className="flex flex-wrap items-center gap-3">
          {rows.length < max && (
            <Button type="button" variant="secondary" onClick={() => setRows((r) => [...r, { nameAr: '', city: r[0]?.city ?? '', hours: defaultHours() }])}>
              {t('أضف فرع', 'Add branch')}
            </Button>
          )}
          <Button type="button" loading={m.isPending} onClick={() => m.mutate()} data-testid="save-branches">
            {t('احفظ الفروع', 'Save branches')}
          </Button>
          {m.isSuccess && <span className="text-sm font-semibold text-success">{t('انحفظت ✓', 'Saved ✓')}</span>}
          {m.isError && <span className="text-sm font-semibold text-danger">{errText(m.error, locale)}</span>}
        </div>
      </div>
    </Card>
  );
}

const PURPOSES = {
  PRODUCTS: { ar: 'ملف المنتجات (CSV أو Excel)', en: 'Products file (CSV or Excel)', accept: '.csv,.xlsx', max: 5 },
  MENU: { ar: 'المنيو (PDF أو صورة)', en: 'Menu (PDF or image)', accept: '.pdf,.png,.jpg,.jpeg', max: 8 },
  LOGO: { ar: 'الشعار (PNG أو JPG أو SVG)', en: 'Logo (PNG, JPG or SVG)', accept: '.png,.jpg,.jpeg,.svg', max: 2 },
} as const;
type Purpose = keyof typeof PURPOSES;

interface UploadPreview {
  batchId?: string;
  totalRows?: number;
  validCount?: number;
  errors?: ImportError[];
  sample?: { rowNumber: number; nameAr: string; category: string | null; price: number }[];
  manualReview?: boolean;
}

function downloadTemplate() {
  const csv = '﻿name_ar,name_en,category,price,cost,sku,barcode\nقهوة عربية,Arabic coffee,مشروبات ساخنة,12.00,3.50,AC-01,\n';
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'tasanad-products-template.csv';
  a.click();
  URL.revokeObjectURL(url);
}

function FilesSection({ state }: { state: OnboardingState }) {
  const { t, locale, date } = useI18n();
  const qc = useQueryClient();
  const [purpose, setPurpose] = useState<Purpose>('PRODUCTS');
  const [preview, setPreview] = useState<UploadPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  async function upload(file: File) {
    setError(null);
    setPreview(null);
    const cfg = PURPOSES[purpose];
    if (file.size > cfg.max * 1024 * 1024) return setError(t(`حجم الملف أكبر من ${cfg.max} ميجا`, `File is larger than ${cfg.max} MB`));
    setBusy(true);
    try {
      const contentBase64 = await fileToBase64(file);
      const r = await api<{ fileId: string; preview: UploadPreview | null }>('/onboarding/files', { body: { purpose, fileName: file.name, contentBase64 } });
      setPreview(r.preview);
      await qc.invalidateQueries({ queryKey: ['onboarding'] });
    } catch (e) {
      setError(errText(e, locale));
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  return (
    <Card
      title={t('٣. الملفات', '3. Files')}
      actions={
        <Button type="button" variant="ghost" size="sm" onClick={downloadTemplate}>
          {t('نزّل نموذج ملف المنتجات', 'Download products template')}
        </Button>
      }
    >
      <div className="flex flex-wrap items-end gap-3">
        <Field label={t('نوع الملف', 'File type')} htmlFor="f-purpose">
          <Select id="f-purpose" value={purpose} onChange={(e) => setPurpose(e.target.value as Purpose)} className="w-72 max-w-full">
            {(Object.keys(PURPOSES) as Purpose[]).map((p) => (
              <option key={p} value={p}>
                {t(PURPOSES[p].ar, PURPOSES[p].en)}
              </option>
            ))}
          </Select>
        </Field>
        <input ref={inputRef} type="file" accept={PURPOSES[purpose].accept} className="sr-only" id="f-input" data-testid="file-input" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
        <Button type="button" loading={busy} onClick={() => inputRef.current?.click()}>
          {t('اختر ملف وارفعه', 'Choose and upload')}
        </Button>
      </div>
      <p className="mt-2 text-xs text-muted">
        {t('ملف المنتجات لازم يحتوي على الأقل عمود الاسم (name_ar) والسعر (price). ما ندخل أي صف إلا بعد ما نراجعه.', 'The products file needs at least name_ar and price columns. No row is imported before review.')}
      </p>
      {error && (
        <div className="mt-4">
          <Alert tone="danger">{error}</Alert>
        </div>
      )}
      {preview && <ImportPreview preview={preview} />}

      {state.imports.length > 0 && (
        <div className="mt-6">
          <h3 className="mb-2 text-sm font-bold">{t('ملفات المنتجات المرفوعة', 'Uploaded product files')}</h3>
          <Table head={[t('التاريخ', 'Date'), t('الصفوف', 'Rows'), t('الصالحة', 'Valid'), t('الأخطاء', 'Errors'), t('الحالة', 'Status')]}>
            {state.imports.map((b) => (
              <tr key={b.id}>
                <Td>{date(b.createdAt, true)}</Td>
                <Td><Num>{b.totalRows}</Num></Td>
                <Td><Num>{b.validCount}</Num></Td>
                <Td><Num>{b.errors.length}</Num></Td>
                <Td>
                  <Badge tone={b.status === 'IMPORTED' ? 'success' : 'neutral'}>{b.status === 'IMPORTED' ? t('تم الاستيراد', 'Imported') : t('بانتظار المراجعة', 'Awaiting review')}</Badge>
                </Td>
              </tr>
            ))}
          </Table>
        </div>
      )}
      {state.files.length > 0 && (
        <div className="mt-6">
          <h3 className="mb-2 text-sm font-bold">{t('كل الملفات', 'All files')}</h3>
          <ul className="space-y-1 text-sm">
            {state.files.map((f) => (
              <li key={f.id} className="flex flex-wrap justify-between gap-2">
                <span className="truncate">{f.originalName}</span>
                <span className="text-xs text-muted">
                  {f.purpose} · <Num>{Math.ceil(f.sizeBytes / 1024)} KB</Num>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}

function ImportPreview({ preview }: { preview: UploadPreview }) {
  const { t, locale } = useI18n();
  if (preview.manualReview) {
    return (
      <div className="mt-4">
        <Alert tone="success">{t('وصلنا الملف، وفريق التجهيز بيراجعه يدويًا.', 'File received; our setup team will review it manually.')}</Alert>
      </div>
    );
  }
  const errors = preview.errors ?? [];
  return (
    <div className="mt-4 space-y-3" data-testid="import-preview">
      <Alert tone={errors.length ? 'warning' : 'success'} title={t('نتيجة فحص الملف', 'File check result')}>
        {t('إجمالي الصفوف: ', 'Total rows: ')}
        <Num>{preview.totalRows ?? 0}</Num> · {t('الصالحة: ', 'Valid: ')}
        <Num>{preview.validCount ?? 0}</Num> · {t('فيها أخطاء: ', 'With errors: ')}
        <Num>{errors.length}</Num>
        <p className="mt-1">{t('الصفوف اللي فيها أخطاء ما راح تدخل. صحّحها وارفع الملف من جديد إذا تبي.', 'Rows with errors will not be imported. Fix them and re-upload if you like.')}</p>
      </Alert>
      {errors.length > 0 && (
        <Table head={[t('الصف', 'Row'), t('الحقل', 'Field'), t('المشكلة', 'Problem')]}>
          {errors.slice(0, 100).map((e, i) => (
            <tr key={i}>
              <Td><Num>{e.rowNumber}</Num></Td>
              <Td><Num>{e.field}</Num></Td>
              <Td>{locale === 'ar' ? e.messageAr : e.messageEn}</Td>
            </tr>
          ))}
        </Table>
      )}
      {preview.sample && preview.sample.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm font-semibold">{t('عينة من الصفوف الصالحة', 'Sample of valid rows')}</summary>
          <div className="mt-2">
            <Table head={[t('الصف', 'Row'), t('الاسم', 'Name'), t('التصنيف', 'Category'), t('السعر', 'Price')]}>
              {preview.sample.map((r) => (
                <tr key={r.rowNumber}>
                  <Td><Num>{r.rowNumber}</Num></Td>
                  <Td>{r.nameAr}</Td>
                  <Td>{r.category ?? '—'}</Td>
                  <Td><Money value={r.price} /></Td>
                </tr>
              ))}
            </Table>
          </div>
        </details>
      )}
    </div>
  );
}

function SubmitBar() {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: () => api('/onboarding/submit', { method: 'POST' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['onboarding'] }),
  });
  return (
    <Card title={t('٤. أرسل لفريق التجهيز', '4. Send to the setup team')}>
      <p className="text-sm text-muted">{t('بعد الإرسال ما تقدر تعدل إلا إذا طلبنا منك معلومات ناقصة.', 'After sending, edits are only possible if we ask for missing information.')}</p>
      {m.isError && (
        <div className="mt-3">
          <Alert tone="danger">{errText(m.error, locale)}</Alert>
        </div>
      )}
      <Button className="mt-4" size="lg" loading={m.isPending} onClick={() => m.mutate()} data-testid="submit-onboarding">
        {t('أرسل البيانات', 'Send my details')}
      </Button>
    </Card>
  );
}

