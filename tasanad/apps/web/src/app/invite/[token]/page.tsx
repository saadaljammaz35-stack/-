'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { normalizeDigits } from '@tasanad/domain';
import { useI18n } from '@/i18n';
import { api, ApiError } from '@/lib/api';
import { useMe, usePublicConfig } from '@/lib/session';
import { Logo } from '@/components/brand';
import { Prefs } from '@/components/prefs';
import { Alert, Button, ButtonLink, Card, ErrorState, Field, Input, Loading } from '@/components/ui';

interface InviteView {
  tenantName: string;
  fullName: string;
  role: string;
  roleLabel: { ar: string; en: string };
  jobTitle: string | null;
  phoneMasked: string;
  expiresAt: string;
  accountExists: boolean;
  signedInAsInvitee: boolean;
}

/**
 * صفحة دعوة الموظف (عامة برمز غير قابل للتخمين).
 * - رقم جديد: رمز تحقق على جوال الدعوة ثم الاسم وكلمة المرور.
 * - رقم له حساب: يسجّل دخوله بحسابه ثم يقبل (رمز الدعوة وحده ما يفتح دخولًا لحساب قائم).
 */
export default function InvitePage() {
  const { token } = useParams<{ token: string }>();
  const { t } = useI18n();
  const me = useMe();
  const q = useQuery<InviteView>({ queryKey: ['invite', token], queryFn: () => api(`/invitations/${encodeURIComponent(token)}`), retry: false });
  const invalid = q.error instanceof ApiError && q.error.code === 'INVITE_INVALID';

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-3 sm:px-6">
        <Logo height={30} />
        <Prefs compact />
      </header>
      <main className="mx-auto w-full max-w-md flex-1 px-4 py-10">
        {q.isPending || me.isPending ? (
          <Loading />
        ) : invalid ? (
          <Card>
            <h1 className="text-xl font-bold">{t('الرابط غير صالح', 'This link is not valid')}</h1>
            <p className="mt-2 text-sm text-muted">
              {t('يمكن انتهت صلاحيته أو استُخدم أو أُلغي. اطلب من مديرك رابط جديد.', 'It may have expired, been used or been revoked. Ask your manager for a new link.')}
            </p>
            <div className="mt-5">
              <ButtonLink href="/" variant="secondary">
                {t('الصفحة الرئيسية', 'Home')}
              </ButtonLink>
            </div>
          </Card>
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : (
          <Invitation token={token} inv={q.data} signedInName={me.data?.user.fullName ?? null} />
        )}
      </main>
    </div>
  );
}

function Invitation({ token, inv, signedInName }: { token: string; inv: InviteView; signedInName: string | null }) {
  const { t, date } = useI18n();
  const cfg = usePublicConfig();
  return (
    <div className="space-y-5">
      <div>
        <p className="text-sm text-muted">{t(`حيّاك ${inv.fullName}`, `Welcome, ${inv.fullName}`)}</p>
        <h1 className="mt-1 text-2xl font-bold" data-testid="invite-title">
          {t(`${inv.tenantName} يدعوك تنضم لفريقه`, `${inv.tenantName} invites you to join their team`)}
        </h1>
      </div>
      <Card>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
          <dt className="text-muted">{t('الدور', 'Role')}</dt>
          <dd className="font-semibold" data-testid="invite-role">
            {t(inv.roleLabel.ar, inv.roleLabel.en)}
            {inv.jobTitle && <span className="font-normal text-muted"> · {inv.jobTitle}</span>}
          </dd>
          <dt className="text-muted">{t('الجوال', 'Mobile')}</dt>
          <dd>
            <bdi className="num">{inv.phoneMasked}</bdi>
          </dd>
          <dt className="text-muted">{t('صالحة حتى', 'Valid until')}</dt>
          <dd>{date(inv.expiresAt, true)}</dd>
        </dl>
      </Card>
      {inv.accountExists ? (
        inv.signedInAsInvitee ? (
          <JoinExisting token={token} />
        ) : signedInName ? (
          <OtherAccount token={token} name={signedInName} masked={inv.phoneMasked} />
        ) : (
          <Card>
            <p className="text-sm">
              {t('عندك حساب في تسنّد بهذا الرقم. سجّل دخولك وبترجع لهذي الصفحة عشان تقبل الدعوة.', 'You already have a Tasanad account with this number. Sign in and you’ll come back here to accept.')}
            </p>
            <div className="mt-4">
              <ButtonLink href={`/login?next=${encodeURIComponent(`/invite/${token}`)}`} data-testid="invite-login">
                {t('سجّل دخولك', 'Sign in')}
              </ButtonLink>
            </div>
          </Card>
        )
      ) : (
        <NewAccount token={token} inv={inv} signedInName={signedInName} />
      )}
      {cfg.data?.devOutbox && (
        <Alert tone="warning" title={t('بيئة تطوير', 'Development environment')}>
          {t('الرسائل ما تنرسل فعليًا هنا. ', 'Messages are not actually sent here. ')}
          <Link href="/dev/outbox" target="_blank" className="font-bold underline">
            {t('افتح صندوق الرسائل التجريبي', 'Open the test outbox')}
          </Link>
        </Alert>
      )}
    </div>
  );
}

function useFinish() {
  const qc = useQueryClient();
  const router = useRouter();
  return async () => {
    await qc.invalidateQueries();
    router.replace('/app');
  };
}

function JoinExisting({ token }: { token: string }) {
  const { t, locale } = useI18n();
  const finish = useFinish();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function join() {
    setBusy(true);
    setError(null);
    try {
      await api(`/invitations/${encodeURIComponent(token)}/accept`, { body: {} });
      await finish();
    } catch (e) {
      setError(e instanceof ApiError ? e.text(locale) : t('صار خطأ', 'Error'));
      setBusy(false);
    }
  }
  return (
    <Card>
      <p className="text-sm">{t('أنت داخل بحساب الرقم المدعو. اضغط انضم وبتنتقل للمنشأة مباشرة.', 'You are signed in with the invited number. Join to switch to this business.')}</p>
      {error && (
        <div className="mt-3">
          <Alert tone="danger">{error}</Alert>
        </div>
      )}
      <Button className="mt-4 w-full" size="lg" loading={busy} onClick={join} data-testid="invite-join">
        {t('انضم للفريق', 'Join the team')}
      </Button>
    </Card>
  );
}

function OtherAccount({ token, name, masked }: { token: string; name: string; masked: string }) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  async function logout() {
    setBusy(true);
    try {
      await api('/auth/logout', { method: 'POST' });
    } finally {
      qc.clear();
      setBusy(false);
    }
  }
  return (
    <Card>
      <Alert tone="warning">
        {t(`أنت داخل بحساب ${name}، والدعوة لرقم ثاني (${masked}). سجّل خروج وادخل بحساب الرقم المدعو.`, `You are signed in as ${name}, but this invitation is for another number (${masked}). Sign out, then sign in with the invited number.`)}
      </Alert>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button variant="secondary" loading={busy} onClick={logout} data-testid="invite-logout">
          {t('سجّل خروج', 'Sign out')}
        </Button>
        <ButtonLink href={`/login?next=${encodeURIComponent(`/invite/${token}`)}`} variant="ghost">
          {t('صفحة الدخول', 'Sign-in page')}
        </ButtonLink>
      </div>
    </Card>
  );
}

function NewAccount({ token, inv, signedInName }: { token: string; inv: InviteView; signedInName: string | null }) {
  const { t, locale } = useI18n();
  const finish = useFinish();
  const [fullName, setFullName] = useState(inv.fullName);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState<'otp' | 'join' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  function problem(): string | null {
    if (fullName.trim().length < 2) return t('اكتب اسمك', 'Enter your name');
    if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return t('البريد غير صحيح', 'Invalid email');
    if (password.length < 10 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) return t('كلمة المرور ١٠ خانات على الأقل، حروف وأرقام', 'Password needs at least 10 characters with letters and digits');
    return null;
  }

  async function sendCode() {
    setError(null);
    setNotice(null);
    setBusy('otp');
    try {
      await api(`/invitations/${encodeURIComponent(token)}/otp`, { method: 'POST' });
      setSent(true);
      setNotice(t(`طلبنا رمز التحقق لجوالك ${inv.phoneMasked}.`, `We requested a verification code for ${inv.phoneMasked}.`));
    } catch (e) {
      setError(e instanceof ApiError ? e.text(locale) : t('صار خطأ', 'Error'));
    } finally {
      setBusy(null);
    }
  }

  async function join(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const p = problem();
    if (p) return setError(p);
    const c = normalizeDigits(code).trim();
    if (!/^\d{6}$/.test(c)) return setError(t('الرمز ٦ أرقام', 'The code is 6 digits'));
    setBusy('join');
    try {
      await api(`/invitations/${encodeURIComponent(token)}/accept`, { body: { code: c, fullName: fullName.trim(), password, email: email.trim() || null } });
      await finish();
    } catch (err) {
      setError(err instanceof ApiError ? err.text(locale) : t('صار خطأ', 'Error'));
      setBusy(null);
    }
  }

  return (
    <Card>
      {signedInName && (
        <div className="mb-4">
          <Alert tone="info">{t(`أنت داخل حاليًا بحساب ${signedInName}. إنشاء الحساب الجديد بيبدّل جلستك له.`, `You are signed in as ${signedInName}. Creating the new account switches your session to it.`)}</Alert>
        </div>
      )}
      <form onSubmit={join} className="space-y-4" noValidate>
        <Field label={t('اسمك', 'Your name')} htmlFor="fullName">
          <Input id="fullName" autoComplete="name" value={fullName} maxLength={120} onChange={(e) => setFullName(e.target.value)} data-testid="accept-name" />
        </Field>
        <Field label={t('البريد (اختياري)', 'Email (optional)')} htmlFor="email">
          <Input id="email" dir="ltr" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label={t('كلمة المرور', 'Password')} htmlFor="password" hint={t('١٠ خانات على الأقل، حروف وأرقام', 'At least 10 characters with letters and digits')}>
          <Input id="password" dir="ltr" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} data-testid="accept-password" />
        </Field>
        {notice && <Alert tone="success">{notice}</Alert>}
        {error && <Alert tone="danger">{error}</Alert>}
        {sent ? (
          <>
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
                data-testid="accept-code"
              />
            </Field>
            <Button type="submit" className="w-full" size="lg" loading={busy === 'join'} disabled={!!busy} data-testid="accept-submit">
              {t('انضم للفريق', 'Join the team')}
            </Button>
            <button type="button" onClick={sendCode} disabled={!!busy} className="w-full text-sm font-semibold underline disabled:opacity-60">
              {t('ما وصلني رمز، أرسل مرة ثانية', 'Resend code')}
            </button>
          </>
        ) : (
          <Button
            type="button"
            className="w-full"
            size="lg"
            loading={busy === 'otp'}
            onClick={() => {
              const p = problem();
              if (p) return setError(p);
              void sendCode();
            }}
            data-testid="accept-send-code"
          >
            {t('أرسل رمز التحقق', 'Send verification code')}
          </Button>
        )}
      </form>
    </Card>
  );
}
