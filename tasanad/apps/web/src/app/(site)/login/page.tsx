'use client';

import Link from 'next/link';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { useI18n } from '@/i18n';
import { api, ApiError, safeReturnPath } from '@/lib/api';
import type { Me } from '@/lib/session';
import { Alert, Button, Card, Field, Input } from '@/components/ui';

function LoginForm() {
  const { t, locale } = useI18n();
  const router = useRouter();
  const qc = useQueryClient();
  const params = useSearchParams();
  const next = params.get('next');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!identifier.trim() || !password) return setError(t('اكتب جوالك أو بريدك وكلمة المرور', 'Enter your phone or email and password'));
    setBusy(true);
    try {
      const r = await api<{ otpRequired?: boolean; phone?: string }>('/auth/login', { body: { identifier: identifier.trim(), password } });
      if (r.otpRequired && r.phone) {
        router.push(`/verify?phone=${encodeURIComponent(r.phone)}&next=${encodeURIComponent(safeReturnPath(next, '/app'))}`);
        return;
      }
      const me = await qc.fetchQuery<Me>({ queryKey: ['me'], queryFn: () => api<Me>('/auth/me'), staleTime: 0 });
      router.replace(safeReturnPath(next, me.user.platformRole ? '/os' : '/app'));
    } catch (err) {
      setError(err instanceof ApiError ? err.text(locale) : t('صار خطأ', 'Error'));
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-md px-4 py-12">
      <h1 className="text-2xl font-bold">{t('تسجيل الدخول', 'Log in')}</h1>
      <Card className="mt-6">
        <form onSubmit={submit} className="space-y-4" noValidate>
          {error && <Alert tone="danger">{error}</Alert>}
          <Field label={t('الجوال أو البريد', 'Phone or email')} htmlFor="identifier">
            <Input id="identifier" dir="ltr" autoComplete="username" value={identifier} onChange={(e) => setIdentifier(e.target.value)} data-testid="login-identifier" />
          </Field>
          <Field label={t('كلمة المرور', 'Password')} htmlFor="password">
            <Input id="password" dir="ltr" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} data-testid="login-password" />
          </Field>
          <div className="-mt-2 text-end text-sm">
            <Link href={next ? `/forgot?next=${encodeURIComponent(next)}` : '/forgot'} className="font-semibold underline" data-testid="forgot-link">
              {t('نسيت كلمة المرور؟', 'Forgot your password?')}
            </Link>
          </div>
          <Button type="submit" className="w-full" size="lg" loading={busy} data-testid="login-submit">
            {t('دخول', 'Log in')}
          </Button>
        </form>
      </Card>
      <p className="mt-4 text-center text-sm text-muted">
        {t('ما عندك حساب؟ ', 'No account? ')}
        <Link href="/signup" className="font-semibold text-text underline">
          {t('أنشئ حسابك', 'Create one')}
        </Link>
      </p>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
