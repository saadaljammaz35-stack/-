'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { canTransitionOnboarding, ONBOARDING_STAGES, type OnboardingStage } from '@tasanad/domain';
import { useI18n, useLabel } from '@/i18n';
import { api, ApiError } from '@/lib/api';
import { useMe } from '@/lib/session';
import { Alert, Badge, Button, Card, ErrorState, Field, Loading, Money, Num, PageHeader, Progress, Table, Td, Textarea } from '@/components/ui';

interface ImportError {
  rowNumber: number;
  field: string;
  messageAr: string;
  messageEn: string;
}
interface Detail {
  id: string;
  stage: OnboardingStage;
  businessData: Record<string, unknown> | null;
  submittedAt: string | null;
  etaFrom: string | null;
  etaTo: string | null;
  missingInfoNote: string | null;
  deliveredAt: string | null;
  internalNotes: string | null;
  progress: number;
  tasks: { key: string; titleAr: string; titleEn: string; owner: string; doneAt: string | null }[];
  branches: { id: string; code: string; nameAr: string; city: string; district: string | null; phone: string | null; isMain: boolean }[];
  files: { id: string; purpose: string; originalName: string; sizeBytes: number; createdAt: string }[];
  history: { fromStage: string | null; toStage: string; note: string | null; createdAt: string }[];
  tenant: { id: string; nameAr: string; slug: string; status: string; ownerName: string; ownerPhone: string; ownerEmail: string };
  invoice: { invoiceNo: string; total: number; status: string; paidAt: string | null } | null;
  batches: { id: string; status: string; totalRows: number; validRows: unknown[]; errors: ImportError[]; importedCount: number | null }[];
  subscription: { planCode: string; branchCount: number; cameraCount: number; withApplication: boolean };
}

export default function OsOnboardingDetail() {
  const { id } = useParams<{ id: string }>();
  const { t, locale, date } = useI18n();
  const label = useLabel();
  const qc = useQueryClient();
  const me = useMe();
  const canDeliver = !!me.data?.platformPermissions.includes('os.onboarding.deliver');
  const q = useQuery({ queryKey: ['os-onboarding-detail', id], queryFn: () => api<Detail>(`/os/onboarding/${id}`) });
  const [note, setNote] = useState('');
  const [notes, setNotes] = useState('');
  const [msg, setMsg] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  useEffect(() => {
    if (q.data) setNotes(q.data.internalNotes ?? '');
  }, [q.data]);

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['os-onboarding-detail', id] });
    void qc.invalidateQueries({ queryKey: ['os-onboarding'] });
  };
  const onErr = (e: unknown) => setMsg({ tone: 'danger', text: e instanceof ApiError ? e.text(locale) : t('صار خطأ', 'Error') });
  const transition = useMutation({
    mutationFn: (to: string) => api(`/os/onboarding/${id}/transition`, { body: { to, note: note.trim() || null } }),
    onSuccess: () => {
      setNote('');
      setMsg({ tone: 'success', text: t('تم نقل المرحلة', 'Stage updated') });
      refresh();
    },
    onError: onErr,
  });
  const task = useMutation({ mutationFn: (v: { key: string; done: boolean }) => api(`/os/onboarding/${id}/tasks/${v.key}`, { body: { done: v.done } }), onSuccess: refresh, onError: onErr });
  const saveNotes = useMutation({ mutationFn: () => api(`/os/onboarding/${id}/notes`, { method: 'PUT', body: { notes } }), onSuccess: () => setMsg({ tone: 'success', text: t('حُفظت الملاحظات', 'Notes saved') }), onError: onErr });
  const importBatch = useMutation({
    mutationFn: (batchId: string) => api<{ imported: number }>(`/os/onboarding/${id}/import/${batchId}`, { method: 'POST' }),
    onSuccess: () => {
      setMsg({ tone: 'success', text: t('تم استيراد الصفوف الصالحة', 'Valid rows imported') });
      refresh();
    },
    onError: onErr,
  });
  const deliver = useMutation({
    mutationFn: () => api<{ startsAt: string; endsAt: string }>(`/os/onboarding/${id}/deliver`, { method: 'POST' }),
    onSuccess: (r) => {
      setMsg({ tone: 'success', text: t(`تم التسليم. الاشتراك من ${date(r.startsAt)} إلى ${date(r.endsAt)}`, `Delivered. Subscription ${date(r.startsAt)} → ${date(r.endsAt)}`) });
      refresh();
    },
    onError: onErr,
  });

  if (q.isPending) return <Loading />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data;
  const nextStages = ONBOARDING_STAGES.filter((s) => s !== 'DELIVERED' && canTransitionOnboarding(d.stage, s));
  const bd = (d.businessData ?? {}) as Record<string, unknown>;

  return (
    <div className="space-y-6">
      <PageHeader title={d.tenant.nameAr} subtitle={<span className="num">{d.tenant.slug}</span>} actions={<Badge tone="info">{label('onboardingStage', d.stage)}</Badge>} />
      {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title={t('المالك', 'Owner')}>
          <p className="font-semibold">{d.tenant.ownerName}</p>
          <p className="num text-sm">{d.tenant.ownerPhone}</p>
          <p className="num text-sm">{d.tenant.ownerEmail}</p>
        </Card>
        <Card title={t('الاشتراك والدفع', 'Subscription & payment')}>
          <p className="text-sm">
            {d.subscription.planCode} · <Num>{d.subscription.branchCount}</Num> {t('فرع', 'branches')} · <Num>{d.subscription.cameraCount}</Num> {t('كاميرا', 'cameras')}
          </p>
          {d.invoice && (
            <p className="mt-2 text-sm">
              <span className="num">{d.invoice.invoiceNo}</span> · <Money value={d.invoice.total} /> · {d.invoice.status}
            </p>
          )}
        </Card>
        <Card title={t('الإنجاز', 'Progress')}>
          <Progress value={d.progress} />
          <p className="mt-2 text-sm">
            <Num>{d.progress}%</Num> · {t('المتوقع', 'ETA')}: {date(d.etaFrom)} – {date(d.etaTo)}
          </p>
        </Card>
      </div>

      <Card title={t('نقل المرحلة', 'Move stage')}>
        <Field label={t('ملاحظة (إلزامية عند طلب معلومات ناقصة — تظهر للتاجر)', 'Note (required for missing info — shown to merchant)')} htmlFor="note">
          <Textarea id="note" value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <div className="mt-3 flex flex-wrap gap-2">
          {nextStages.map((s) => (
            <Button key={s} variant={s === 'MISSING_INFORMATION' ? 'secondary' : 'primary'} loading={transition.isPending && transition.variables === s} disabled={transition.isPending} onClick={() => transition.mutate(s)} data-testid={`to-${s}`}>
              {t('إلى: ', 'To: ')}
              {label('onboardingStage', s)}
            </Button>
          ))}
          {d.stage === 'READY_FOR_DELIVERY' && canDeliver && (
            <Button variant="accent" loading={deliver.isPending} onClick={() => deliver.mutate()} data-testid="deliver">
              {t('اعتماد التسليم وبدء السنة', 'Deliver and start the year')}
            </Button>
          )}
          {nextStages.length === 0 && d.stage !== 'READY_FOR_DELIVERY' && <p className="text-sm text-muted">{t('ما فيه انتقالات متاحة من هذي المرحلة.', 'No transitions available from this stage.')}</p>}
        </div>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={t('المهام', 'Tasks')}>
          <ul className="space-y-2">
            {d.tasks.map((k) => (
              <li key={k.key} className="flex items-center gap-3 text-sm">
                <input
                  type="checkbox"
                  className="size-5 accent-[var(--primary)]"
                  checked={!!k.doneAt}
                  disabled={task.isPending}
                  onChange={(e) => task.mutate({ key: k.key, done: e.target.checked })}
                  aria-label={t(k.titleAr, k.titleEn)}
                />
                <span className="flex-1">{t(k.titleAr, k.titleEn)}</span>
                <Badge>{k.owner === 'MERCHANT' ? t('التاجر', 'Merchant') : t('تسنّد', 'TASANAD')}</Badge>
              </li>
            ))}
          </ul>
        </Card>
        <Card title={t('ملاحظات داخلية (لا تظهر للتاجر)', 'Internal notes (hidden from merchant)')}>
          <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} aria-label={t('ملاحظات داخلية', 'Internal notes')} />
          <Button className="mt-3" variant="secondary" loading={saveNotes.isPending} onClick={() => saveNotes.mutate()}>
            {t('احفظ', 'Save')}
          </Button>
        </Card>
      </div>

      <Card title={t('بيانات النشاط', 'Business data')}>
        {Object.keys(bd).length === 0 ? (
          <p className="text-sm text-muted">{t('التاجر ما عبّى البيانات للحين.', 'Not filled yet.')}</p>
        ) : (
          <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
            {Object.entries(bd).map(([k, v]) => (
              <div key={k} className="flex justify-between gap-3 border-b border-border py-1.5">
                <dt className="text-muted">{k}</dt>
                <dd className="font-semibold break-all">{v === null || v === '' ? '—' : String(v)}</dd>
              </div>
            ))}
          </dl>
        )}
      </Card>

      <Card title={t('الفروع', 'Branches')}>
        <Table head={[t('الرمز', 'Code'), t('الاسم', 'Name'), t('المدينة', 'City'), t('الحي', 'District')]}>
          {d.branches.map((b) => (
            <tr key={b.id}>
              <Td><Num>{b.code}</Num></Td>
              <Td>{b.nameAr} {b.isMain && <Badge tone="brand">{t('رئيسي', 'Main')}</Badge>}</Td>
              <Td>{b.city}</Td>
              <Td>{b.district ?? '—'}</Td>
            </tr>
          ))}
        </Table>
      </Card>

      <Card title={t('ملفات المنتجات', 'Product files')}>
        {d.batches.length === 0 ? (
          <p className="text-sm text-muted">{t('ما فيه ملفات منتجات.', 'No product files.')}</p>
        ) : (
          <div className="space-y-4">
            {d.batches.map((b) => (
              <div key={b.id} className="rounded-xl border border-border p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-sm">
                    {t('الصفوف', 'Rows')}: <Num>{b.totalRows}</Num> · {t('صالحة', 'valid')}: <Num>{b.validRows.length}</Num> · {t('أخطاء', 'errors')}: <Num>{b.errors.length}</Num>
                    {b.importedCount != null && (
                      <>
                        {' '}
                        · {t('تم استيراد', 'imported')}: <Num>{b.importedCount}</Num>
                      </>
                    )}
                  </p>
                  {b.status !== 'IMPORTED' && (
                    <Button size="sm" loading={importBatch.isPending} disabled={b.validRows.length === 0 || (d.stage !== 'IMPORTING_PRODUCTS' && d.stage !== 'CONFIGURING')} onClick={() => importBatch.mutate(b.id)} data-testid="import-batch">
                      {t('استورد الصفوف الصالحة', 'Import valid rows')}
                    </Button>
                  )}
                </div>
                {b.errors.length > 0 && (
                  <details className="mt-2">
                    <summary className="cursor-pointer text-sm font-semibold">{t('الأخطاء', 'Errors')}</summary>
                    <ul className="mt-2 space-y-1 text-xs">
                      {b.errors.slice(0, 50).map((e, i) => (
                        <li key={i}>
                          <Num>#{e.rowNumber}</Num> · {e.field}: {locale === 'ar' ? e.messageAr : e.messageEn}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
            ))}
          </div>
        )}
        {d.files.length > 0 && (
          <ul className="mt-4 space-y-1 text-sm">
            {d.files.map((f) => (
              <li key={f.id} className="flex justify-between gap-2">
                <span className="truncate">{f.originalName}</span>
                <span className="text-xs text-muted">{f.purpose}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title={t('السجل', 'History')}>
        <ol className="space-y-2 text-sm">
          {d.history.map((h, i) => (
            <li key={i} className="flex flex-wrap justify-between gap-2 border-b border-border pb-2">
              <span>
                {h.fromStage ? label('onboardingStage', h.fromStage) : '—'} {t('←', '→')} {label('onboardingStage', h.toStage)}
                {h.note && <span className="block text-xs text-muted">{h.note}</span>}
              </span>
              <span className="text-xs text-muted">{date(h.createdAt, true)}</span>
            </li>
          ))}
        </ol>
      </Card>
    </div>
  );
}
