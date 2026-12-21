'use client';

import Link from 'next/link';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { normalizeDigits } from '@tasanad/domain';
import { useI18n } from '@/i18n';
import { api, ApiError, safeReturnPath } from '@/lib/api';
import { usePublicConfig, type Me } from '@/lib/session';
import { Alert, Button, Card, Field, Input } from '@/components/ui';

interface ForgotReply {
  ok: true;
  expiresInSec: number;
  resendAfterSec: number;
}

/** الثواني الباقية حتى وقت معيّن (يتحدث كل ثانية). */
function useSecondsUntil(at: number): number {
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (!at) return;
    const tick = () => {
      const s = Math.max(0, Math.ceil((at - Date.now()) / 1000));
      setLeft(s);
      if (s === 0) clearInterval(id);
    };
    const id = setInterval(tick, 1000);
    tick();
    return () => clearInterval(id);
  }, [at]);
  return left;
}

/**
 * استعادة كلمة المرور برمز الجوال: المعرّف (جوال أو بريد) ← الرمز وكلمة المرور الجديدة.
 * الخادم يرد نفس الرد سواء الحساب موجود أو لا، فالصفحة ما تقول «أرسلنا» بشكل مؤكد.
 */
function ForgotForm() {
  const { t, locale, number } = useI18n();
  const router = useRouter();
  const qc = useQueryClient();
  const params = useSearchParams();
  const next = params.get('next');
  const cfg = usePublicConfig();
  const [step, setStep] = useState<'request' | 'reset'>('request');
  const [identifier, setIdentifier] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [resendAt, setResendAt] = useState(0);
  const wait = useSecondsUntil(resendAt);
  const id = normalizeDigits(identifier).trim();
  const errorText = (err: unknown) => (err instanceof ApiError ? err.text(locale) : t('صار خطأ', 'Error'));

  async function request(again: boolean) {
    setError(null);
    setNotice(null);
    if (id.length < 3) return setError(t('اكتب جوالك أو بريدك', 'Enter your phone or email'));
    setBusy(true);
    try {
      const r = await api<ForgotReply>('/auth/password/forgot', { body: { identifier: id } });
      setResendAt(Date.now() + r.resendAfterSec * 1000);
      setStep('reset');
      if (again) setNotice(t('طلبنا رمز جديد. استخدم آخر رمز يوصلك.', 'We requested a new code. Use the latest one you receive.'));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function reset(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const c = normalizeDigits(code).trim();
    if (!/^\d{6}$/.test(c)) return setError(t('الرمز ٦ أرقام', 'The code is 6 digits'));
    if (!password) return setError(t('اكتب كلمة المرور الجديدة', 'Enter the new password'));
    if (password !== confirm) return setError(t('كلمتا المرور مو متطابقتين', 'The passwords do not match'));
    setBusy(true);
    try {
      await api('/auth/password/reset', { body: { identifier: id, code: c, password } });
      const me = await qc.fetchQuery<Me>({ queryKey: ['me'], queryFn: () => api<Me>('/auth/me'), staleTime: 0 });
      router.replace(safeReturnPath(next, me.user.platformRole ? '/os' : '/app'));
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-md px-4 py-12">
      <h1 className="text-2xl font-bold">{t('استعادة كلمة المرور', 'Reset your password')}</h1>
      {step === 'request' ? (
        <>
          <p className="mt-1 text-sm text-muted">
            {t('اكتب جوالك أو بريدك، ونرسل رمز من ٦ أرقام للجوال المسجّل في حسابك.', 'Enter your phone or email and we will text a 6-digit code to the phone on your account.')}
          </p>
          <Card className="mt-6">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void request(false);
              }}
              className="space-y-4"
              noValidate
            >
              {error && <Alert tone="danger">{error}</Alert>}
              <Field label={t('الجوال أو البريد', 'Phone or email')} htmlFor="identifier">
                <Input id="identifier" dir="ltr" autoComplete="username" value={identifier} onChange={(e) => setIdentifier(e.target.value)} data-testid="forgot-identifier" />
              </Field>
              <Button type="submit" className="w-full" size="lg" loading={busy} data-testid="forgot-submit">
                {t('أرسل الرمز', 'Send code')}
              </Button>
            </form>
          </Card>
        </>
      ) : (
        <>
          <p className="mt-1 text-sm text-muted" data-testid="forgot-sent">
            {t('إذا فيه حساب بهذي البيانات، أرسلنا رمز للجوال المسجّل فيه. الرمز صالح ٥ دقائق.', 'If an account matches, we texted a code to its phone. The code is valid for 5 minutes.')}
          </p>
          <Card className="mt-6">
            <form onSubmit={reset} className="space-y-4" noValidate>
              {error && <Alert tone="danger">{error}</Alert>}
              {notice && <Alert tone="success">{notice}</Alert>}
              <Field label={t('رمز الاستعادة', 'Reset code')} htmlFor="code">
                <Input
                  id="code"
                  dir="ltr"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  className="num text-center text-2xl tracking-[0.5em]"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  data-testid="reset-code"
                />
              </Field>
              <Field label={t('كلمة المرور الجديدة', 'New password')} hint={t('١٠ أحرف على الأقل، فيها حروف وأرقام', 'At least 10 characters with letters and digits')} htmlFor="new-password">
                <Input id="new-password" dir="ltr" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} data-testid="reset-password" />
              </Field>
              <Field label={t('أكّد كلمة المرور', 'Confirm the password')} htmlFor="confirm-password">
                <Input id="confirm-password" dir="ltr" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} data-testid="reset-confirm" />
              </Field>
              <p className="text-xs text-muted">{t('بعد التغيير نسجّل خروجك من كل الأجهزة الثانية.', 'After the change we sign you out of every other device.')}</p>
              <Button type="submit" className="w-full" size="lg" loading={busy} data-testid="reset-submit">
                {t('غيّر كلمة المرور وادخل', 'Change password and log in')}
              </Button>
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                {wait > 0 ? (
                  <span className="text-muted" data-testid="resend-wait">
                    {t('تقدر تطلب رمز جديد بعد ', 'You can request a new code in ')}
                    <bdi className="num">{number(wait)}</bdi>
                    {t(' ثانية', 's')}
                  </span>
                ) : (
                  <button type="button" onClick={() => void request(true)} disabled={busy} className="font-semibold underline disabled:opacity-60" data-testid="resend-code">
                    {t('ما وصلني رمز، أرسل مرة ثانية', 'Resend code')}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setStep('request');
                    setCode('');
                    setError(null);
                    setNotice(null);
                  }}
                  className="font-semibold underline"
                >
                  {t('غيّر الجوال أو البريد', 'Use another phone or email')}
                </button>
              </div>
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
        </>
      )}
      <p className="mt-4 text-center text-sm text-muted">
        {t('تذكرت كلمة المرور؟ ', 'Remembered it? ')}
        <Link href={next ? `/login?next=${encodeURIComponent(next)}` : '/login'} className="font-semibold text-text underline">
          {t('سجّل دخولك', 'Log in')}
        </Link>
      </p>
    </div>
  );
}

export default function ForgotPage() {
  return (
    <Suspense>
      <ForgotForm />
    </Suspense>
  );
}
