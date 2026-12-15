'use client';

import { useMutation } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { useI18n, useLabel } from '@/i18n';
import { ApiError } from '@/lib/api';
import type { LedgerEntry, PartnerBalances, PartnerProgram, PartnerReferral, PartnerStats, Payout } from '@/lib/partners';
import { conversionText, PAYOUT_TONE, percentText, REFERRAL_TONE } from '@/lib/partners';
import { Alert, Badge, Button, ButtonLink, Empty, Field, Input, Modal, Money, Num, Stat, Table, Td } from './ui';

/** الزيارات والتسجيلات والمشتركون ونسبة التحويل: أرقام حقيقية من الخادم. */
export function PartnerStatsRow({ stats }: { stats: PartnerStats }) {
  const { t, locale, number } = useI18n();
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" data-testid="partner-stats">
      <Stat label={t('الزيارات', 'Visits')} value={<Num>{number(stats.visits)}</Num>} hint={t('زيارة واحدة لكل متصفح في اليوم', 'One per browser per day')} />
      <Stat label={t('التسجيلات', 'Sign-ups')} value={<Num>{number(stats.signups)}</Num>} hint={t('حسابات موثّقة بالجوال', 'Phone-verified accounts')} />
      <Stat label={t('المشتركون', 'Subscribers')} value={<Num>{number(stats.subscribers)}</Num>} hint={t('دفعوا اشتراكهم الأول', 'Paid their first subscription')} />
      <Stat label={t('نسبة التحويل', 'Conversion rate')} value={<Num>{conversionText(stats.conversionRate, locale)}</Num>} hint={t('المشتركون ÷ الزيارات', 'Subscribers ÷ visits')} />
    </div>
  );
}

export function PartnerBalancesRow({ balances, holdDays }: { balances: PartnerBalances; holdDays?: number }) {
  const { t, number } = useI18n();
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" data-testid="partner-balances">
      <Stat
        label={t('عمولات معلّقة', 'Pending')}
        value={<Money value={balances.pending} />}
        hint={holdDays !== undefined ? t(`تصير متاحة بعد ${number(holdDays)} يوم من الدفع`, `Available ${number(holdDays)} days after payment`) : undefined}
      />
      <Stat
        label={t('متاح للسحب', 'Available')}
        value={<Money value={balances.available} className={balances.available < 0 ? 'text-danger' : undefined} />}
        hint={balances.available < 0 ? t('سالب بسبب استرداد بعد الصرف: يُخصم من عمولاتك القادمة', 'Negative after a refund: offset against future commissions') : undefined}
      />
      <Stat label={t('قيد الصرف', 'In progress')} value={<Money value={balances.inProgress} />} />
      <Stat label={t('المسحوب', 'Paid out')} value={<Money value={balances.paid} />} />
    </div>
  );
}

export function LedgerTable({ ledger }: { ledger: LedgerEntry[] }) {
  const { t, date, locale } = useI18n();
  const label = useLabel();
  if (ledger.length === 0) return <Empty title={t('ما فيه عمليات للحين', 'No activity yet')} />;
  return (
    <Table head={[t('التاريخ', 'Date'), t('العملية', 'Entry'), t('الإحالة', 'Referral'), t('التفاصيل', 'Details'), t('المبلغ', 'Amount')]}>
      {ledger.map((e) => (
        <tr key={`${e.type}-${e.id}`} data-testid="ledger-row">
          <Td>{date(e.at, true)}</Td>
          <Td>{label('partnerLedger', e.type)}</Td>
          <Td>{e.referralNo ? <Num>#{e.referralNo}</Num> : '—'}</Td>
          <Td className="text-muted">
            {e.type === 'EARNED' && e.base !== null && e.rateBp !== null && (
              <>
                {percentText(e.rateBp, locale)} × <Money value={e.base} />
                {e.availableAt && (
                  <span className="block text-xs">
                    {new Date(e.availableAt).getTime() > Date.now() ? t('متاحة في ', 'Available on ') : t('صارت متاحة في ', 'Available since ')}
                    {date(e.availableAt)}
                  </span>
                )}
              </>
            )}
            {e.type === 'REVERSED' && t('استرداد من اشتراك التاجر', 'Merchant subscription refund')}
            {e.type === 'PAYOUT' && e.payoutStatus && <Badge tone={PAYOUT_TONE[e.payoutStatus]}>{label('payoutStatus', e.payoutStatus)}</Badge>}
          </Td>
          <Td>
            <Money value={e.amount} className={e.amount < 0 ? 'text-danger' : 'text-success'} />
          </Td>
        </tr>
      ))}
    </Table>
  );
}

/** طلبات السحب. `full` في لوحة المؤسس فقط (الآيبان كامل ومرجع التحويل). */
export function PayoutsTable({ payouts }: { payouts: Payout[] }) {
  const { t, date } = useI18n();
  const label = useLabel();
  if (payouts.length === 0) return <Empty title={t('ما فيه طلبات سحب', 'No payout requests')} />;
  return (
    <Table head={[t('الطلب', 'Requested'), t('المبلغ', 'Amount'), t('الحساب', 'Account'), t('الحالة', 'Status'), t('التفاصيل', 'Details')]}>
      {payouts.map((p) => (
        <tr key={p.id} data-testid="payout-row">
          <Td>{date(p.requestedAt, true)}</Td>
          <Td>
            <Money value={p.amount} />
          </Td>
          <Td>
            <span className="num block text-xs" dir="ltr">
              {p.iban}
            </span>
            <span className="text-xs text-muted">{p.beneficiaryName}</span>
          </Td>
          <Td>
            <Badge tone={PAYOUT_TONE[p.status]}>{label('payoutStatus', p.status)}</Badge>
          </Td>
          <Td className="text-xs text-muted">
            {p.status === 'PAID' && (
              <>
                {t('حُوّل في ', 'Transferred on ')}
                {date(p.paidAt)}
                {p.transferRef && (
                  <span className="num block" dir="ltr">
                    {p.transferRef}
                  </span>
                )}
              </>
            )}
            {p.status === 'REJECTED' && p.rejectReason}
            {p.status === 'APPROVED' && (
              <>
                {t('اعتُمد في ', 'Approved on ')}
                {date(p.decidedAt)}
              </>
            )}
          </Td>
        </tr>
      ))}
    </Table>
  );
}

/** إحالات الشريك كما يراها هو: رقم تسلسلي فقط، بدون اسم التاجر أو نشاطه. */
export function PartnerReferralsTable({ referrals }: { referrals: PartnerReferral[] }) {
  const { t, date, locale } = useI18n();
  const label = useLabel();
  if (referrals.length === 0) return <Empty title={t('ما فيه إحالات للحين', 'No referrals yet')}>{t('شارك رابطك أو كودك، وتظهر هنا كل إحالة موثّقة.', 'Share your link or code; every verified referral shows here.')}</Empty>;
  return (
    <Table head={[t('الإحالة', 'Referral'), t('التسجيل', 'Signed up'), t('المصدر', 'Source'), t('الحالة', 'Status'), t('نافذة العمولة', 'Commission window'), t('العمولة', 'Commission')]}>
      {referrals.map((r) => (
        <tr key={r.no} data-testid="referral-row">
          <Td>
            <Num>#{r.no}</Num>
          </Td>
          <Td>{date(r.createdAt)}</Td>
          <Td>{label('referralSource', r.source)}</Td>
          <Td>
            <Badge tone={REFERRAL_TONE[r.status]}>{label('referralStatus', r.status)}</Badge>
            {r.rejectReason && <span className="block text-xs text-muted">{label('referralReject', r.rejectReason)}</span>}
          </Td>
          <Td className="text-xs">
            {r.qualifiedAt && r.windowEndsAt ? (
              <>
                {date(r.qualifiedAt)} – {date(r.windowEndsAt)}
                {r.rateBp !== null && <span className="block text-muted">{percentText(r.rateBp, locale)}</span>}
              </>
            ) : (
              '—'
            )}
          </Td>
          <Td>
            <Money value={r.earned} />
          </Td>
        </tr>
      ))}
    </Table>
  );
}

/**
 * نافذة إجراء يحتاج نصًا مكتوبًا (سبب، مرجع تحويل). الإجراء يُرسل للخادم فقط عند التأكيد،
 * والخطأ يظهر داخل النافذة بدون إغلاقها.
 */
export function TextActionModal({
  title,
  label,
  hint,
  minLength = 3,
  maxLength = 300,
  confirmLabel,
  danger,
  inputDir,
  testId,
  children,
  onSubmit,
  onDone,
  onClose,
}: {
  title: ReactNode;
  label: string;
  hint?: string;
  minLength?: number;
  maxLength?: number;
  confirmLabel: string;
  danger?: boolean;
  inputDir?: 'ltr';
  testId: string;
  children?: ReactNode;
  onSubmit: (text: string) => Promise<unknown>;
  onDone: () => void;
  onClose: () => void;
}) {
  const { t, locale } = useI18n();
  const [text, setText] = useState('');
  const m = useMutation({ mutationFn: () => onSubmit(text.trim()), onSuccess: onDone });
  const valid = text.trim().length >= minLength;
  return (
    <Modal open onClose={onClose} title={title}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid && !m.isPending) m.mutate();
        }}
      >
        {children}
        <Field label={label} hint={hint} htmlFor={`${testId}-input`}>
          <Input id={`${testId}-input`} data-testid={`${testId}-input`} dir={inputDir} value={text} onChange={(e) => setText(e.target.value)} maxLength={maxLength} autoFocus />
        </Field>
        {m.isError && <Alert tone="danger">{m.error instanceof ApiError ? m.error.text(locale) : t('صار خطأ غير متوقع', 'Something went wrong')}</Alert>}
        <div className="flex gap-2">
          <Button type="submit" variant={danger ? 'danger' : 'primary'} disabled={!valid} loading={m.isPending} data-testid={`${testId}-confirm`}>
            {confirmLabel}
          </Button>
          <Button type="button" variant="ghost" onClick={onClose}>
            {t('إلغاء', 'Cancel')}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** زر نسخ. إذا رفض المتصفح الحافظة يطلب النسخ اليدوي (النص نفسه قابل للتحديد). */
export function CopyButton({ text, label, testId }: { text: string; label?: string; testId?: string }) {
  const { t } = useI18n();
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  return (
    <Button
      type="button"
      size="sm"
      variant="secondary"
      data-testid={testId}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setState('copied');
        } catch {
          setState('failed');
        }
        setTimeout(() => setState('idle'), 2500);
      }}
    >
      {state === 'copied' ? t('انسخ ✓', 'Copied ✓') : state === 'failed' ? t('انسخه يدويًا', 'Copy it manually') : (label ?? t('انسخ', 'Copy'))}
    </Button>
  );
}

/** ملخص الشروط من إعدادات المؤسس الحالية (ما فيه أرقام ثابتة في الواجهة). */
export function ProgramTerms({ program }: { program: PartnerProgram }) {
  const { t, number } = useI18n();
  return (
    <ul className="list-disc space-y-1.5 ps-5 text-sm" data-testid="program-terms">
      <li>
        {t(
          `عمولتك ${percentText(program.rateBp, 'ar')} من الاشتراكات اللي يدفعها التاجر فعليًا، لمدة ${number(program.durationMonths)} شهر من أول دفعة له.`,
          `You earn ${percentText(program.rateBp, 'en')} of the subscription amounts the merchant actually pays, for ${number(program.durationMonths)} months from their first payment.`,
        )}
      </li>
      <li>
        {t('تُحسب على المبلغ قبل الضريبة، وإذا استُرد شيء من المبلغ تُعكس عمولته.', 'Calculated before VAT; if any amount is refunded, its commission is reversed.')}{' '}
        {program.includeOneTimeFees
          ? t('الرسوم لمرة وحدة (مثل رسوم التطبيق) داخلة في الحساب.', 'One-time fees (like the app fee) are included.')
          : t('الرسوم لمرة وحدة (مثل رسوم التطبيق) ما تدخل.', 'One-time fees (like the app fee) are not included.')}
      </li>
      <li>
        {t(
          `العمولة تصير متاحة للسحب بعد ${number(program.holdDays)} يوم من الدفع، والحد الأدنى للسحب `,
          `A commission becomes withdrawable ${number(program.holdDays)} days after payment. Minimum payout: `,
        )}
        <Money value={program.minPayout} />
        {t('. كل طلب سحب يراجعه فريق تسنّد ويعتمده قبل التحويل البنكي.', '. Every payout is reviewed and approved by the Tasanad team before the bank transfer.')}
      </li>
      <li>
        {t(
          `الإحالة تنحسب لآخر رابط شريك ضغطه التاجر خلال ${number(program.cookieDays)} يوم، والكود اللي يكتبه وقت التسجيل له الأولوية. التاجر ينحسب مرة وحدة ولشريك واحد.`,
          `A referral goes to the last partner link the merchant clicked within ${number(program.cookieDays)} days; a code typed at sign-up takes priority. Each merchant counts once, for one partner.`,
        )}
      </li>
      <li>{t('ما تنحسب الإحالة الذاتية ولا العملاء الحاليين.', 'Self-referrals and existing customers do not count.')}</li>
    </ul>
  );
}

/** لصفحات البوابة الفرعية إذا فتحها من لم ينضم بعد. */
export function NotJoined() {
  const { t } = useI18n();
  return (
    <Empty title={t('ما انضميت لبرنامج الشركاء للحين', 'You have not joined the partner programme yet')}>
      <ButtonLink href="/partner" size="sm" className="mt-2">
        {t('انضم الحين', 'Join now')}
      </ButtonLink>
    </Empty>
  );
}
