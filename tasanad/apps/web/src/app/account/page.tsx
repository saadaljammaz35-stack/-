'use client';

import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { useI18n } from '@/i18n';
import { api, ApiError, safeReturnPath } from '@/lib/api';
import { useMe, type Me } from '@/lib/session';
import { describeUserAgent } from '@/lib/user-agent';
import { Logo } from '@/components/brand';
import { Prefs } from '@/components/prefs';
import { Alert, Badge, Button, Card, ErrorState, Field, Input, Loading } from '@/components/ui';

interface SessionRow {
  id: string;
  createdAt: string;
  lastSeenAt: string;
  ip: string | null;
  userAgent: string | null;
  current: boolean;
}

function ChangePassword({ onChanged }: { onChanged: () => void }) {
  const { t, locale, number } = useI18n();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<number | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setDone(null);
    if (!current || !next) return setError(t('اكتب كلمة المرور الحالية والجديدة', 'Enter the current and the new password'));
    if (next !== confirm) return setError(t('كلمتا المرور الجديدة مو متطابقتين', 'The new passwords do not match'));
    setBusy(true);
    try {
      const r = await api<{ ok: true; sessionsRevoked: number }>('/auth/password/change', { body: { currentPassword: current, newPassword: next } });
      setCurrent('');
      setNext('');
      setConfirm('');
      setDone(r.sessionsRevoked);
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.text(locale) : t('صار خطأ', 'Error'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title={t('تغيير كلمة المرور', 'Change password')}>
      <form onSubmit={submit} className="space-y-4" noValidate>
        {error && <Alert tone="danger">{error}</Alert>}
        {done !== null && (
          <div data-testid="password-changed">
            <Alert tone="success" title={t('تغيّرت كلمة المرور', 'Password changed')}>
              {done > 0 ? (
                <>
                  {t('وسجّلنا خروجك من ', 'We signed you out of ')}
                  <bdi className="num">{number(done)}</bdi>
                  {t(' جهاز ثاني. هذا الجهاز باقي مسجّل.', ' other device(s). This device stays signed in.')}
                </>
              ) : (
                t('ما كان فيه أجهزة ثانية مسجّل دخولها. هذا الجهاز باقي مسجّل.', 'No other devices were signed in. This device stays signed in.')
              )}
            </Alert>
          </div>
        )}
        <Field label={t('كلمة المرور الحالية', 'Current password')} htmlFor="current-password">
          <Input id="current-password" dir="ltr" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} data-testid="current-password" />
        </Field>
        <Field label={t('كلمة المرور الجديدة', 'New password')} hint={t('١٠ أحرف على الأقل، فيها حروف وأرقام', 'At least 10 characters with letters and digits')} htmlFor="new-password">
          <Input id="new-password" dir="ltr" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} data-testid="new-password" />
        </Field>
        <Field label={t('أكّد كلمة المرور الجديدة', 'Confirm the new password')} htmlFor="confirm-password">
          <Input id="confirm-password" dir="ltr" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} data-testid="confirm-password" />
        </Field>
        <p className="text-xs text-muted">
          {t('بعد التغيير نسجّل خروجك من كل الأجهزة الثانية، ونرسل لك رسالة تنبيه.', 'After the change we sign you out of every other device and text you a notice.')}
        </p>
        <Button type="submit" loading={busy} data-testid="change-password-submit">
          {t('غيّر كلمة المرور', 'Change password')}
        </Button>
      </form>
    </Card>
  );
}

/** عدد الأجهزة الظاهرة قبل «عرض الكل». */
const SESSIONS_SHOWN = 8;

function Sessions() {
  const { t, locale, date, number } = useI18n();
  const sessions = useQuery<SessionRow[]>({ queryKey: ['auth-sessions'], queryFn: () => api('/auth/sessions') });
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const others = sessions.data?.filter((s) => !s.current) ?? [];
  // هذا الجهاز أولًا، ثم البقية بآخر نشاط (ترتيب الخادم)
  const ordered = [...(sessions.data?.filter((s) => s.current) ?? []), ...others];
  const visible = showAll ? ordered : ordered.slice(0, SESSIONS_SHOWN);

  async function run(key: string, fn: () => Promise<string>) {
    setBusy(key);
    setError(null);
    setNotice(null);
    try {
      setNotice(await fn());
      await sessions.refetch();
    } catch (err) {
      setError(err instanceof ApiError ? err.text(locale) : t('صار خطأ', 'Error'));
    } finally {
      setBusy(null);
    }
  }

  const revokeOne = (s: SessionRow) =>
    run(s.id, async () => {
      await api(`/auth/sessions/${s.id}`, { method: 'DELETE' });
      return t('سجّلنا خروج الجهاز.', 'The device was signed out.');
    });
  const revokeOthers = () =>
    run('others', async () => {
      const r = await api<{ ok: true; revoked: number }>('/auth/sessions/revoke-others', { method: 'POST' });
      return `${t('سجّلنا خروج الأجهزة الثانية: ', 'Signed out other devices: ')}${number(r.revoked)}`;
    });

  return (
    <Card
      title={t('الأجهزة المسجّل دخولها', 'Signed-in devices')}
      actions={
        <Button size="sm" variant="secondary" disabled={others.length === 0 || !!busy} loading={busy === 'others'} onClick={revokeOthers} data-testid="revoke-others">
          {t('خروج من الأجهزة الأخرى', 'Sign out other devices')}
        </Button>
      }
    >
      {error && <Alert tone="danger">{error}</Alert>}
      {notice && (
        <div data-testid="sessions-notice">
          <Alert tone="success">{notice}</Alert>
        </div>
      )}
      {sessions.isPending ? (
        <Loading />
      ) : sessions.isError ? (
        <ErrorState error={sessions.error} onRetry={() => sessions.refetch()} />
      ) : (
        <ul className="divide-y divide-border" data-testid="sessions">
          {visible.map((s) => {
            const d = describeUserAgent(s.userAgent);
            return (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 py-3" data-testid="session-row" data-current={s.current ? 'true' : 'false'}>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 font-semibold">
                    <span>
                      {d.browser ?? t('متصفح غير معروف', 'Unknown browser')}
                      {' · '}
                      {d.os ?? t('نظام غير معروف', 'Unknown system')}
                    </span>
                    {s.current && <Badge tone="success">{t('هذا الجهاز', 'This device')}</Badge>}
                  </div>
                  <div className="mt-1 text-xs text-muted">
                    {t('آخر نشاط: ', 'Last active: ')}
                    {date(s.lastSeenAt, true)}
                    {' · '}
                    {t('دخول: ', 'Signed in: ')}
                    {date(s.createdAt, true)}
                    {s.ip && (
                      <>
                        {' · '}
                        <bdi className="num">{s.ip}</bdi>
                      </>
                    )}
                  </div>
                </div>
                {!s.current && (
                  <Button size="sm" variant="ghost" disabled={!!busy} loading={busy === s.id} onClick={() => revokeOne(s)} data-testid="revoke-session">
                    {t('خروج', 'Sign out')}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {ordered.length > visible.length && (
        <button type="button" onClick={() => setShowAll(true)} className="mt-2 text-sm font-semibold underline" data-testid="sessions-show-all">
          {t('عرض كل الأجهزة', 'Show all devices')} (<bdi className="num">{number(ordered.length)}</bdi>)
        </button>
      )}
      {sessions.data && others.length === 0 && <p className="mt-2 text-sm text-muted">{t('ما فيه أجهزة ثانية مسجّل دخولها.', 'No other devices are signed in.')}</p>}
      <p className="mt-3 text-xs text-muted">{t('إذا شفت جهاز ما تعرفه: سجّل خروجه وغيّر كلمة المرور.', 'If you see a device you do not recognise, sign it out and change your password.')}</p>
    </Card>
  );
}

function AccountView({ me }: { me: Me }) {
  const { t } = useI18n();
  const qc = useQueryClient();
  const params = useSearchParams();
  const home = me.user.platformRole ? '/os' : '/app';
  const back = safeReturnPath(params.get('back'), home);

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-20 border-b border-border bg-bg/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-3xl items-center justify-between gap-3 px-4">
          <Logo height={26} href={home} />
          <div className="flex items-center gap-2">
            <Link href={back} className="rounded-lg px-3 py-2 text-sm font-semibold hover:bg-surface-2" data-testid="account-back">
              {t('رجوع للوحة', 'Back to dashboard')}
            </Link>
            <Prefs compact />
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-3xl space-y-6 px-4 py-8">
        <div>
          <h1 className="text-2xl font-bold">{t('حسابي', 'My account')}</h1>
          <p className="mt-1 text-sm text-muted">{t('كلمة المرور والأجهزة المسجّل دخولها في حسابك.', 'Your password and the devices signed in to your account.')}</p>
        </div>
        <Card title={t('بياناتك', 'Your details')}>
          <dl className="grid gap-3 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-muted">{t('الاسم', 'Name')}</dt>
              <dd className="font-semibold">{me.user.fullName}</dd>
            </div>
            <div>
              <dt className="text-muted">{t('الجوال', 'Phone')}</dt>
              <dd className="font-semibold">
                <bdi className="num">{me.user.phone}</bdi>
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-muted">{t('البريد', 'Email')}</dt>
              <dd className="break-all font-semibold">{me.user.email ? <bdi dir="ltr">{me.user.email}</bdi> : '—'}</dd>
            </div>
          </dl>
        </Card>
        <ChangePassword onChanged={() => void qc.invalidateQueries({ queryKey: ['auth-sessions'] })} />
        <Sessions />
      </main>
    </div>
  );
}

function AccountPage() {
  const me = useMe();
  const router = useRouter();
  useEffect(() => {
    if (me.data === null) router.replace('/login?next=/account');
  }, [me.data, router]);
  if (me.isPending || me.data === null) {
    return (
      <div className="p-8">
        <Loading />
      </div>
    );
  }
  if (me.isError) {
    return (
      <div className="p-8">
        <ErrorState error={me.error} onRetry={() => me.refetch()} />
      </div>
    );
  }
  return <AccountView me={me.data} />;
}

export default function Page() {
  return (
    <Suspense>
      <AccountPage />
    </Suspense>
  );
}
