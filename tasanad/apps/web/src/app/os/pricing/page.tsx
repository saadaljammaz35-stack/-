'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { parseSarToHalalas } from '@tasanad/domain';
import { useI18n } from '@/i18n';
import { api, ApiError } from '@/lib/api';
import { useMe } from '@/lib/session';
import { Alert, Badge, Button, Card, ErrorState, Field, Input, Loading, Money, Num, PageHeader, Select, Table, Td } from '@/components/ui';

interface Version {
  id: string;
  planCode: string;
  version: number;
  annualPrice: number;
  additionalBranchDiscountBp: number;
  additionalBranchPrice: number;
  applicationFee: number;
  cameraAnnualPrice: number;
  isHighlighted: boolean;
  effectiveFrom: string;
  changeNote: string;
  createdAt: string;
}

function h(v: string): number | null {
  try {
    return parseSarToHalalas(v);
  } catch {
    return null;
  }
}

/** نسخ الأسعار لا تُعدّل ولا تُحذف: أي تغيير ينشئ نسخة جديدة، والمشتركون الحاليون يبقون على نسختهم. */
export default function OsPricing() {
  const { t, locale, date } = useI18n();
  const qc = useQueryClient();
  const me = useMe();
  const canEdit = !!me.data?.platformPermissions.includes('os.pricing.manage');
  const q = useQuery({ queryKey: ['os-pricing'], queryFn: () => api<Version[]>('/os/pricing') });
  const [f, setF] = useState({ planCode: 'LAUNCH', annualPrice: '', discountPct: '50', applicationFee: '0', cameraAnnualPrice: '199', isHighlighted: false, changeNote: '' });
  const m = useMutation({
    mutationFn: () =>
      api('/os/pricing', {
        body: {
          planCode: f.planCode,
          annualPrice: h(f.annualPrice),
          additionalBranchDiscountBp: Math.round(Number(f.discountPct) * 100),
          applicationFee: h(f.applicationFee),
          cameraAnnualPrice: h(f.cameraAnnualPrice),
          isHighlighted: f.isHighlighted,
          changeNote: f.changeNote,
        },
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['os-pricing'] }),
  });
  if (q.isPending) return <Loading />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  return (
    <div className="space-y-6">
      <PageHeader title={t('نسخ الأسعار', 'Price versions')} subtitle={t('السجل كامل ولا يُحذف. المشتركون الحاليون يبقون على نسختهم حتى التجديد.', 'Full history, never deleted. Existing subscribers keep their version until renewal.')} />
      <Table head={[t('الباقة', 'Plan'), t('النسخة', 'Version'), t('السنوي', 'Annual'), t('فرع إضافي', 'Extra branch'), t('التطبيق', 'App'), t('الكاميرا', 'Camera'), t('من تاريخ', 'Effective'), t('الملاحظة', 'Note')]}>
        {q.data.map((v) => (
          <tr key={v.id}>
            <Td>
              {v.planCode} {v.isHighlighted && <Badge tone="brand">★</Badge>}
            </Td>
            <Td><Num>{v.version}</Num></Td>
            <Td><Money value={v.annualPrice} /></Td>
            <Td><Money value={v.additionalBranchPrice} /></Td>
            <Td><Money value={v.applicationFee} /></Td>
            <Td><Money value={v.cameraAnnualPrice} /></Td>
            <Td>{date(v.effectiveFrom)}</Td>
            <Td className="max-w-64 truncate">{v.changeNote}</Td>
          </tr>
        ))}
      </Table>
      {canEdit && (
        <Card title={t('نسخة أسعار جديدة', 'New price version')}>
          <Alert tone="warning">{t('الأسعار الرسمية الحالية قرار مؤسس. لا تنشئ نسخة جديدة إلا بقرار واضح.', 'Current official prices are a founder decision. Only create a new version deliberately.')}</Alert>
          <div className="mt-4 grid gap-4 sm:grid-cols-3">
            <Field label={t('الباقة', 'Plan')} htmlFor="pv-plan">
              <Select id="pv-plan" value={f.planCode} onChange={(e) => setF({ ...f, planCode: e.target.value })}>
                <option value="LAUNCH">LAUNCH</option>
                <option value="GROWTH">GROWTH</option>
                <option value="PIONEER">PIONEER</option>
              </Select>
            </Field>
            <Field label={t('السعر السنوي (ر.س)', 'Annual price (SAR)')} htmlFor="pv-annual">
              <Input id="pv-annual" dir="ltr" inputMode="decimal" value={f.annualPrice} onChange={(e) => setF({ ...f, annualPrice: e.target.value })} />
            </Field>
            <Field label={t('خصم الفرع الإضافي ٪', 'Extra-branch discount %')} htmlFor="pv-disc">
              <Input id="pv-disc" dir="ltr" inputMode="decimal" value={f.discountPct} onChange={(e) => setF({ ...f, discountPct: e.target.value })} />
            </Field>
            <Field label={t('رسوم التطبيق (ر.س)', 'App fee (SAR)')} htmlFor="pv-app">
              <Input id="pv-app" dir="ltr" inputMode="decimal" value={f.applicationFee} onChange={(e) => setF({ ...f, applicationFee: e.target.value })} />
            </Field>
            <Field label={t('الكاميرا سنويًا (ر.س)', 'Camera yearly (SAR)')} htmlFor="pv-cam">
              <Input id="pv-cam" dir="ltr" inputMode="decimal" value={f.cameraAnnualPrice} onChange={(e) => setF({ ...f, cameraAnnualPrice: e.target.value })} />
            </Field>
            <Field label={t('سبب التغيير', 'Reason for change')} htmlFor="pv-note">
              <Input id="pv-note" value={f.changeNote} onChange={(e) => setF({ ...f, changeNote: e.target.value })} />
            </Field>
          </div>
          <label className="mt-4 flex items-center gap-3 text-sm">
            <input type="checkbox" className="size-5 accent-[var(--primary)]" checked={f.isHighlighted} onChange={(e) => setF({ ...f, isHighlighted: e.target.checked })} />
            {t('الأكثر طلبًا', 'Most popular')}
          </label>
          {m.isError && (
            <div className="mt-3">
              <Alert tone="danger">{m.error instanceof ApiError ? m.error.text(locale) : 'Error'}</Alert>
            </div>
          )}
          {m.isSuccess && (
            <div className="mt-3">
              <Alert tone="success">{t('أُنشئت النسخة', 'Version created')}</Alert>
            </div>
          )}
          <Button className="mt-4" loading={m.isPending} disabled={h(f.annualPrice) === null || f.changeNote.trim().length < 3} onClick={() => m.mutate()}>
            {t('أنشئ النسخة', 'Create version')}
          </Button>
        </Card>
      )}
    </div>
  );
}
