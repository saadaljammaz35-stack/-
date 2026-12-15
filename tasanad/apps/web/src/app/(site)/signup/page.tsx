'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { useI18n } from '@/i18n';
import { api, isApiError, safeReturnPath } from '@/lib/api';
import { applyServerErrors } from '@/lib/forms';
import { Alert, Button, Card, Field, Input } from '@/components/ui';

const schema = z.object({
  fullName: z.string().trim().min(2),
  email: z.string().trim().email(),
  phone: z.string().trim().regex(/^(?:\+?966|0)?5\d{8}$/),
  password: z.string().min(10).regex(/[A-Za-z]/).regex(/\d/),
  acceptTerms: z.boolean().refine((v) => v),
  /** اختياري: كود شريك تسنّد. إذا جاء من رابط شريك فالخادم يعرف الإحالة من الكوكي بدون هذا الحقل. */
  referralCode: z.string().trim().max(40).optional(),
});
type Form = z.infer<typeof schema>;

function SignupForm() {
  const { t, locale } = useI18n();
  const router = useRouter();
  const params = useSearchParams();
  const next = safeReturnPath(params.get('next'), '/app');
  const [formError, setFormError] = useState<string | null>(null);
  const { register, handleSubmit, setError, formState } = useForm<Form>({ resolver: zodResolver(schema), defaultValues: { acceptTerms: false } });
  const err = formState.errors;

  const onSubmit = handleSubmit(async (v) => {
    setFormError(null);
    try {
      const { referralCode, ...rest } = v;
      const r = await api<{ phone: string }>('/auth/register', { body: { ...rest, ...(referralCode ? { referralCode } : {}), acceptTerms: true, locale } });
      router.push(`/verify?phone=${encodeURIComponent(r.phone)}&next=${encodeURIComponent(next)}`);
    } catch (e) {
      if (isApiError(e, 'INVALID_REFERRAL_CODE')) {
        setError('referralCode', { type: 'server', message: e.text(locale) });
        return;
      }
      setFormError(applyServerErrors(e, setError, locale, ['fullName', 'email', 'phone', 'password', 'referralCode']));
    }
  });

  return (
    <div className="mx-auto max-w-md px-4 py-12">
      <h1 className="text-2xl font-bold">{t('أنشئ حسابك', 'Create your account')}</h1>
      <p className="mt-1 text-sm text-muted">{t('بنرسل لك رمز تحقق على جوالك.', 'We will send a verification code to your phone.')}</p>
      <Card className="mt-6">
        <form onSubmit={onSubmit} noValidate className="space-y-4">
          {formError && <Alert tone="danger">{formError}</Alert>}
          <Field label={t('الاسم الكامل', 'Full name')} htmlFor="fullName" error={err.fullName && t('اكتب اسمك', 'Enter your name')}>
            <Input id="fullName" autoComplete="name" aria-invalid={!!err.fullName} {...register('fullName')} />
          </Field>
          <Field label={t('رقم الجوال', 'Mobile number')} htmlFor="phone" hint={t('مثال: 05XXXXXXXX', 'e.g. 05XXXXXXXX')} error={err.phone && t('رقم جوال سعودي يبدأ بـ 05', 'A Saudi mobile starting with 05')}>
            <Input id="phone" dir="ltr" inputMode="tel" autoComplete="tel" aria-invalid={!!err.phone} {...register('phone')} />
          </Field>
          <Field label={t('البريد الإلكتروني', 'Email')} htmlFor="email" error={err.email && t('البريد غير صحيح', 'Invalid email')}>
            <Input id="email" dir="ltr" type="email" autoComplete="email" aria-invalid={!!err.email} {...register('email')} />
          </Field>
          <Field label={t('كلمة المرور', 'Password')} htmlFor="password" hint={t('١٠ خانات على الأقل، حروف وأرقام', 'At least 10 characters with letters and digits')} error={err.password && t('١٠ خانات على الأقل، حروف وأرقام', 'At least 10 characters with letters and digits')}>
            <Input id="password" dir="ltr" type="password" autoComplete="new-password" aria-invalid={!!err.password} {...register('password')} />
          </Field>
          <Field
            label={t('كود الإحالة (اختياري)', 'Referral code (optional)')}
            htmlFor="referralCode"
            hint={t('إذا عرّفك أحد شركاء تسنّد علينا، اكتب كوده', 'If a Tasanad partner referred you, enter their code')}
            error={err.referralCode && (err.referralCode.message || t('الكود غير صحيح', 'Invalid code'))}
          >
            <Input id="referralCode" dir="ltr" autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={40} aria-invalid={!!err.referralCode} {...register('referralCode')} data-testid="signup-referral" />
          </Field>
          <label className="flex items-start gap-3 text-sm">
            <input type="checkbox" className="mt-0.5 size-5 accent-[var(--primary)]" {...register('acceptTerms')} />
            <span>
              {t('أوافق على ', 'I agree to the ')}
              <Link href="/policies" className="font-semibold underline" target="_blank">
                {t('سياسات تسنّد', 'TASANAD policies')}
              </Link>
            </span>
          </label>
          {err.acceptTerms && <p className="text-xs font-medium text-danger" role="alert">{t('لازم توافق على السياسات', 'You must accept the policies')}</p>}
          <Button type="submit" className="w-full" size="lg" loading={formState.isSubmitting} data-testid="signup-submit">
            {t('أنشئ الحساب', 'Create account')}
          </Button>
        </form>
      </Card>
      <p className="mt-4 text-center text-sm text-muted">
        {t('عندك حساب؟ ', 'Have an account? ')}
        <Link href={`/login?next=${encodeURIComponent(next)}`} className="font-semibold text-text underline">
          {t('سجّل دخولك', 'Log in')}
        </Link>
      </p>
    </div>
  );
}

export default function SignupPage() {
  return (
    <Suspense>
      <SignupForm />
    </Suspense>
  );
}
