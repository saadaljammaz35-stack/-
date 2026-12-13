'use client';

import Link from 'next/link';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { normalizeDigits } from '@tasanad/domain';
import { useI18n } from '@/i18n';
import { api, ApiError, safeReturnPath } from '@/lib/api';
import { usePublicConfig } from '@/lib/session';
import { Alert, Button, Card, Field, Input } from '@/components/ui';

function VerifyForm() {
  const { t, locale } = useI18n();
  const router = useRouter();
  const qc = useQueryClient();
  const params = useSearchParams();
  const phone = params.get('phone') ?? '';
  const next = safeReturnPath(params.get('next'), '/app');
  const cfg = usePublicConfig();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const c = normalizeDigits(code);
    if (!/^\d{6}$/.test(c)) return setError(t('الرمز ٦ أرقام', 'The code is 6 digits'));
    setBusy(true);
    try {
      await api('/auth/verify-otp', { body: { phone, code: c, purpose: 'VERIFY_PHONE' } });
      await qc.invalidateQueries({ queryKey: ['me'] });
      router.replace(next);
    } catch (err) {
      setError(err instanceof ApiError ? err.text(locale) : t('صار خطأ', 'Error'));
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    setError(null);
    setNotice(null);
    try {
      await api('/auth/resend-otp', { body: { phone, purpose: 'VERIFY_PHONE' } });
      setNotice(t('أرسلنا رمز جديد.', 'A new code was sent.'));
    } catch (err) {
      setError(err instanceof ApiError ? err.text(locale) : t('صار خطأ', 'Error'));
    }
  }

  if (!phone) {
    return (
      <div className="mx-auto max-w-md px-4 py-12">
        <Alert tone="warning">{t('ما فيه رقم جوال للتحقق. ابدأ من التسجيل.', 'No phone number to verify. Start from sign up.')}</Alert>
        <Link href="/signup" className="mt-4 inline-block font-semibold underline">
          {t('التسجيل', 'Sign up')}
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-md px-4 py-12">
      <h1 className="text-2xl font-bold">{t('تحقق من جوالك', 'Verify your phone')}</h1>
      <p className="mt-1 text-sm text-muted">
        {t('اكتب الرمز اللي وصلك على ', 'Enter the code sent to ')}
        <bdi className="num font-semibold text-text">{phone}</bdi>
      </p>
      <Card className="mt-6">
        <form onSubmit={submit} className="space-y-4" noValidate>
          {error && <Alert tone="danger">{error}</Alert>}
          {notice && <Alert tone="success">{notice}</Alert>}
          <Field label={t('رمز التحقق', 'Verification code')} htmlFor="code">
            <Input
              id="code"
              dir="ltr"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              className="num text-center text-2xl tracking-[0.5em]"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              data-testid="otp-code"
            />
          </Field>
          <Button type="submit" className="w-full" size="lg" loading={busy} data-testid="otp-submit">
            {t('تحقق', 'Verify')}
          </Button>
          <button type="button" onClick={resend} className="w-full text-sm font-semibold underline">
            {t('ما وصلني رمز، أرسل مرة ثانية', 'Resend code')}
          </button>
        </form>
      </Card>
      {cfg.data?.devOutbox && (
        <div className="mt-4">
          <Alert tone="warning" title={t('بيئة تطوير', 'Development environment')}>
            {t('الرسائل ما تنرسل فعليًا هنا. ', 'Messages are not actually sent here. ')}
            <Link href="/dev/outbox" target="_blank" className="font-bold underline">
              {t('افتح صندوق الرسائل التجريبي', 'Open the test outbox')}
            </Link>
          </Alert>
        </div>
      )}
    </div>
  );
}

export default function VerifyPage() {
  return (
    <Suspense>
      <VerifyForm />
    </Suspense>
  );
}
