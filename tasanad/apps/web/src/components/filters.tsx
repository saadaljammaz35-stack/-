'use client';

import { useMemo } from 'react';
import { useI18n } from '@/i18n';
import { useDashboard } from '@/lib/merchant';
import { useMe } from '@/lib/session';
import { Input, Select } from './ui';

/** الفروع المسموحة للمستخدم الحالي فقط (الخادم يتحقق مرة ثانية). */
export function useAllowedBranches() {
  const me = useMe();
  const dash = useDashboard();
  const allowed = me.data?.active?.branchIds ?? null;
  return useMemo(() => (dash.data?.branches ?? []).filter((b) => !allowed || allowed.includes(b.id)), [dash.data, allowed]);
}

export function BranchFilter({ value, onChange, allowAll = true }: { value: string; onChange: (v: string) => void; allowAll?: boolean }) {
  const { t } = useI18n();
  const branches = useAllowedBranches();
  return (
    <Select aria-label={t('الفرع', 'Branch')} className="h-10 w-44" value={value} onChange={(e) => onChange(e.target.value)}>
      {allowAll && <option value="">{t('كل الفروع', 'All branches')}</option>}
      {branches.map((b) => (
        <option key={b.id} value={b.id}>
          {b.nameAr}
        </option>
      ))}
    </Select>
  );
}

export function DateRange({ from, to, onChange }: { from: string; to: string; onChange: (from: string, to: string) => void }) {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Input type="date" aria-label={t('من', 'From')} className="h-10 w-40" value={from} max={to || undefined} onChange={(e) => onChange(e.target.value, to)} dir="ltr" />
      <span className="text-muted" aria-hidden>
        –
      </span>
      <Input type="date" aria-label={t('إلى', 'To')} className="h-10 w-40" value={to} min={from || undefined} onChange={(e) => onChange(from, e.target.value)} dir="ltr" />
    </div>
  );
}

export function Pager({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const { t, number } = useI18n();
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  return (
    <div className="mt-4 flex items-center justify-between gap-3 text-sm">
      <span className="text-muted">
        {t('صفحة', 'Page')} <bdi className="num">{number(page)}</bdi> / <bdi className="num">{number(pages)}</bdi>
      </span>
      <div className="flex gap-2">
        <button type="button" className="rounded-lg border border-border px-3 py-1.5 disabled:opacity-40" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          {t('السابق', 'Previous')}
        </button>
        <button type="button" className="rounded-lg border border-border px-3 py-1.5 disabled:opacity-40" disabled={page >= pages} onClick={() => onPage(page + 1)}>
          {t('التالي', 'Next')}
        </button>
      </div>
    </div>
  );
}
