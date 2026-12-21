'use client';

import { useId, useState } from 'react';
import { useI18n } from '@/i18n';
import { api, ApiError, fileToBase64 } from '@/lib/api';
import { Alert, Spinner } from './ui';

export interface UploadedFile {
  fileId: string;
  name: string;
  /** نفس الملف مرفوع من قبل (بصمته موجودة) */
  duplicate: boolean;
}

/**
 * رفع صورة فاتورة أو إيصال (PDF أو صورة). الملف يُرفع فور اختياره ويرجع معرّفه،
 * والخادم يتحقق من النوع والحجم الحقيقيين مهما قالت الواجهة.
 */
export function AttachmentInput({
  endpoint,
  maxBytes,
  value,
  onChange,
  label,
  testId,
}: {
  endpoint: string;
  maxBytes: number;
  value: UploadedFile | null;
  onChange: (f: UploadedFile | null) => void;
  label: string;
  testId?: string;
}) {
  const { t, locale } = useI18n();
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function pick(file: File | undefined) {
    if (!file) return;
    setError(null);
    if (file.size > maxBytes) {
      setError(t(`الملف أكبر من ${Math.round(maxBytes / 1024 / 1024)} ميجا`, `The file is larger than ${Math.round(maxBytes / 1024 / 1024)} MB`));
      return;
    }
    setBusy(true);
    try {
      const r = await api<{ fileId: string; duplicate: boolean }>(endpoint, { body: { fileName: file.name, contentBase64: await fileToBase64(file) } });
      onChange({ fileId: r.fileId, name: file.name, duplicate: r.duplicate });
    } catch (e) {
      setError(e instanceof ApiError ? e.text(locale) : t('تعذر رفع الملف', 'Could not upload the file'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-semibold">
        {label}
      </label>
      {value ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-surface-2 px-3 py-2 text-sm">
          <span className="min-w-0 truncate" data-testid={testId ? `${testId}-name` : undefined}>
            📎 {value.name}
          </span>
          <button type="button" className="text-xs font-bold underline" onClick={() => onChange(null)}>
            {t('شيل الملف', 'Remove')}
          </button>
        </div>
      ) : (
        <div className="flex items-center gap-3">
          <input
            id={id}
            type="file"
            accept="application/pdf,image/png,image/jpeg"
            disabled={busy}
            data-testid={testId}
            onChange={(e) => {
              void pick(e.target.files?.[0]);
              e.target.value = '';
            }}
            className="block w-full text-sm file:me-3 file:rounded-lg file:border-0 file:bg-surface-2 file:px-3 file:py-2 file:text-sm file:font-semibold"
          />
          {busy && <Spinner small />}
        </div>
      )}
      <p className="text-xs text-muted">{t('PDF أو صورة (PNG/JPG).', 'PDF or image (PNG/JPG).')}</p>
      {value?.duplicate && <Alert tone="warning">{t('هذا الملف نفسه مرفوع قبل. تأكد إنه مو مسجل مرتين.', 'This exact file was uploaded before. Make sure it isn’t recorded twice.')}</Alert>}
      {error && <Alert tone="danger">{error}</Alert>}
    </div>
  );
}
