'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { formatSar, halalasToDecimalString, isValidSaudiIban, normalizeIban, parseSarToHalalas } from '@tasanad/domain';
import { useI18n } from '@/i18n';
import { api, ApiError, isApiError } from '@/lib/api';
import { usePartnerMe, type JoinedPartner } from '@/lib/partners';
import { NotJoined, PartnerBalancesRow, PayoutsTable } from '@/components/partners';
import { Alert, Button, Card, ErrorState, Field, Input, Loading, Money, PageHeader } from '@/components/ui';

export default function PartnerPayouts() {
  const { t } = useI18n();
  const q = usePartnerMe();
  if (q.isPending) return <Loading />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data.partner) return <NotJoined />;
  const d = q.data as JoinedPartner;
  return (
    <div className="space-y-6">
      <PageHeader
        title={t('السحب والحساب البنكي', 'Payouts & bank account')}
        subtitle={t(
          'تطلب السحب من رصيدك المتاح، يراجعه فريق تسنّد ويعتمده، ثم يحوّله لحسابك البنكي ويوصلك إشعار بمرجع التحويل.',
          'Request a payout from your available balance; the Tasanad team reviews and approves it, then transfers it to your bank account and notifies you with the transfer reference.',
        )}
      />
      <PartnerBalancesRow balances={d.balances} holdDays={d.program.holdDays} />
      <div className="grid gap-4 lg:grid-cols-2">
        <RequestCard data={d} />
        <AccountCard data={d} />
      </div>
      <Card title={t('طلبات السحب', 'Payout requests')}>
        <PayoutsTable payouts={d.payouts} />
      </Card>
    </div>
  );
}

function RequestCard({ data }: { data: JoinedPartner }) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const { balances, program, partner } = data;
  const [amountText, setAmountText] = useState(() => (balances.available > 0 ? halalasToDecimalString(balances.available) : ''));
  let amount: number | null = null;
  try {
    amount = amountText.trim() ? parseSarToHalalas(amountText) : null;
  } catch {
    amount = null;
  }
  const m = useMutation({
    mutationFn: () => api<{ amount: number }>('/partners/me/payouts', { body: amount !== null ? { amount } : {} }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['partner-me'] }),
  });

  const blocked =
    partner.status !== 'ACTIVE'
      ? t('حسابك في البرنامج موقوف.', 'Your partner account is suspended.')
      : !partner.payoutAccount
        ? t('أضف حسابك البنكي أول.', 'Add your bank account first.')
        : balances.inProgress > 0
          ? t('عندك طلب سحب قيد المراجعة، تقدر تطلب بعد ما يُحوّل أو يُرفض.', 'You have a payout in progress; you can request again once it is transferred or rejected.')
          : balances.available < program.minPayout
            ? t(`المتاح أقل من الحد الأدنى للسحب (${formatSar(program.minPayout, 'ar')}).`, `Your available balance is below the minimum payout (${formatSar(program.minPayout, 'en')}).`)
            : null;
  const amountError =
    amountText.trim() && (amount === null || amount < program.minPayout || amount > balances.available)
      ? t(`مبلغ بين ${formatSar(program.minPayout, 'ar')} و ${formatSar(Math.max(0, balances.available), 'ar')}`, `Between ${formatSar(program.minPayout, 'en')} and ${formatSar(Math.max(0, balances.available), 'en')}`)
      : undefined;

  return (
    <Card title={t('طلب سحب', 'Request a payout')}>
      {m.isSuccess ? (
        <Alert tone="success" title={t('انرسل طلب السحب', 'Payout request sent')}>
          <Money value={m.data.amount} />
          {t(' · يراجعه فريق تسنّد ويعتمده قبل التحويل، ويوصلك إشعار واتساب لما يتحول.', ' · The Tasanad team reviews and approves it before the transfer; you get a WhatsApp notice once it is sent.')}
        </Alert>
      ) : (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!blocked && !amountError && amount !== null) m.mutate();
          }}
        >
          <p className="text-sm">
            {t('المتاح للسحب: ', 'Available: ')}
            <Money value={balances.available} className="font-bold" />
            <span className="text-muted">
              {' · '}
              {t('الحد الأدنى: ', 'Minimum: ')}
              <Money value={program.minPayout} />
            </span>
          </p>
          {blocked ? (
            <Alert tone="info">{blocked}</Alert>
          ) : (
            <Field label={t('المبلغ (ر.س)', 'Amount (SAR)')} htmlFor="payout-amount" error={amountError}>
              <Input id="payout-amount" dir="ltr" inputMode="decimal" value={amountText} onChange={(e) => setAmountText(e.target.value)} data-testid="payout-amount" />
            </Field>
          )}
          {m.isError && <Alert tone="danger">{m.error instanceof ApiError ? m.error.text(locale) : t('صار خطأ غير متوقع', 'Something went wrong')}</Alert>}
          <Button type="submit" disabled={!!blocked || !!amountError || amount === null} loading={m.isPending} data-testid="payout-request">
            {t('اطلب السحب', 'Request payout')}
          </Button>
        </form>
      )}
    </Card>
  );
}

function AccountCard({ data }: { data: JoinedPartner }) {
  const { t, locale, date } = useI18n();
  const qc = useQueryClient();
  const account = data.partner.payoutAccount;
  const [editing, setEditing] = useState(!account);
  const [iban, setIban] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<{ iban?: string; password?: string; form?: string }>({});
  const ibanOk = isValidSaudiIban(normalizeIban(iban));
  const m = useMutation({
    mutationFn: () => api<{ ibanMasked: string }>('/partners/me/payout-account', { method: 'PUT', body: { iban, name: name.trim(), password } }),
    onSuccess: () => {
      setEditing(false);
      setIban('');
      setName('');
      setPassword('');
      setErrors({});
      void qc.invalidateQueries({ queryKey: ['partner-me'] });
    },
    onError: (e) => {
      if (isApiError(e, 'INVALID_IBAN')) setErrors({ iban: e.text(locale) });
      else if (isApiError(e, 'WRONG_PASSWORD')) setErrors({ password: e.text(locale) });
      else setErrors({ form: e instanceof ApiError ? e.text(locale) : t('صار خطأ غير متوقع', 'Something went wrong') });
    },
  });

  return (
    <Card
      title={t('حساب استلام العمولات', 'Payout bank account')}
      actions={
        account &&
        !editing && (
          <Button size="sm" variant="secondary" onClick={() => setEditing(true)} data-testid="payout-account-edit">
            {t('غيّر الحساب', 'Change account')}
          </Button>
        )
      }
    >
      {account && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
          <dt className="text-muted">{t('المستفيد', 'Beneficiary')}</dt>
          <dd>{account.name}</dd>
          <dt className="text-muted">{t('الآيبان', 'IBAN')}</dt>
          <dd className="num" dir="ltr" data-testid="payout-account-iban">
            {account.ibanMasked}
          </dd>
          <dt className="text-muted">{t('آخر تحديث', 'Last changed')}</dt>
          <dd>{date(account.updatedAt, true)}</dd>
        </dl>
      )}
      {m.isSuccess && !editing && (
        <div className="mt-3">
          <Alert tone="success">{t('انحفظ الحساب، ووصلك تنبيه واتساب بالتغيير.', 'Account saved; a WhatsApp alert about the change was sent to you.')}</Alert>
        </div>
      )}
      {editing && (
        <form
          className={account ? 'mt-4 space-y-4 border-t border-border pt-4' : 'space-y-4'}
          onSubmit={(e) => {
            e.preventDefault();
            setErrors({});
            if (!ibanOk) return setErrors({ iban: t('رقم الآيبان غير صحيح، تأكد منه (يبدأ بـ SA وبعده ٢٢ رقم)', 'Invalid IBAN (SA followed by 22 digits)') });
            m.mutate();
          }}
        >
          <Field label={t('الآيبان', 'IBAN')} htmlFor="payout-iban" hint={t('حساب بنكي سعودي باسمك', 'A Saudi bank account in your name')} error={errors.iban}>
            <Input id="payout-iban" dir="ltr" autoComplete="off" spellCheck={false} placeholder="SA00 0000 0000 0000 0000 0000" value={iban} onChange={(e) => setIban(e.target.value)} maxLength={40} data-testid="payout-iban-input" />
          </Field>
          <Field label={t('اسم المستفيد كما في البنك', 'Beneficiary name as at the bank')} htmlFor="payout-name">
            <Input id="payout-name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} data-testid="payout-name-input" />
          </Field>
          <Field label={t('كلمة المرور الحالية', 'Current password')} htmlFor="payout-password" hint={t('لحمايتك من أي أحد يستخدم جلستك', 'Protects you if someone else uses your session')} error={errors.password}>
            <Input id="payout-password" dir="ltr" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} data-testid="payout-password-input" />
          </Field>
          <p className="text-xs text-muted">
            {t(
              'يوصلك تنبيه واتساب عند أي تغيير. ولو تغيّر الحساب قبل طلب سحب بأقل من ٧ أيام، يتأكد فريق تسنّد منك قبل التحويل.',
              'You get a WhatsApp alert on any change. If the account changes less than 7 days before a payout request, the Tasanad team confirms with you before transferring.',
            )}
          </p>
          {errors.form && <Alert tone="danger">{errors.form}</Alert>}
          <div className="flex gap-2">
            <Button type="submit" loading={m.isPending} disabled={!iban.trim() || name.trim().length < 3 || !password} data-testid="payout-account-save">
              {t('احفظ الحساب', 'Save account')}
            </Button>
            {account && (
              <Button type="button" variant="ghost" onClick={() => setEditing(false)}>
                {t('إلغاء', 'Cancel')}
              </Button>
            )}
          </div>
        </form>
      )}
    </Card>
  );
}
