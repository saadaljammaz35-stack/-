import type { LoanDetailsDto } from '@sumu/contracts';
import { colors, space } from '@sumu/ui';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { LOAN_TONE, LOAN_TOUCH } from '../../../../features/loans.tsx';
import { useAct } from '../../../../features/useAct.ts';
import { api } from '../../../../lib/api.ts';
import { useServerNow } from '../../../../lib/clock.ts';
import { dateOnly, days, money, percent, when } from '../../../../lib/format.ts';
import { useRead } from '../../../../lib/queries.ts';
import { t } from '../../../../strings/index.ts';
import { ActionSheet } from '../../../../ui/ActionSheet.tsx';
import { Button } from '../../../../ui/Button.tsx';
import { Field } from '../../../../ui/Field.tsx';
import { Hero, HeroText } from '../../../../ui/Hero.tsx';
import { Load } from '../../../../ui/Load.tsx';
import { Money } from '../../../../ui/Money.tsx';
import { Notice } from '../../../../ui/Notice.tsx';
import { Options } from '../../../../ui/Options.tsx';
import { Progress } from '../../../../ui/Progress.tsx';
import { Card, Detail, NavRow, Section } from '../../../../ui/Rows.tsx';
import { Screen } from '../../../../ui/Screen.tsx';
import { Stepper } from '../../../../ui/Stepper.tsx';
import { Tag } from '../../../../ui/Tag.tsx';
import { Txt } from '../../../../ui/Txt.tsx';

type Open = 'pay' | 'settle' | 'reschedule' | 'dispute' | null;
interface Props {
  readonly loan: LoanDetailsDto;
  readonly onClose: () => void;
}

export default function LoanScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const query = useRead('loan', { params: { id } });
  return (
    <Screen
      testID="loan"
      title={query.data?.title ?? t.financing.title}
      fallback="/bank/finance"
      background={colors.bankPaper}
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
    >
      <Load query={query}>{(loan) => <Page loan={loan} />}</Load>
    </Screen>
  );
}

function Page({ loan }: { readonly loan: LoanDetailsDto }) {
  const router = useRouter();
  const now = useServerNow();
  const [open, setOpen] = useState<Open>(null);
  const [all, setAll] = useState(false);
  const close = () => setOpen(null);
  const show = (minor: string) => money(minor, loan.currency);
  const live = loan.closedAt === null;
  const next = loan.instalments.filter(({ status }) => status !== 'paid' && status !== 'waived');
  const listed = all ? loan.instalments : (live ? next : loan.instalments).slice(0, 6);
  const collateral = loan.collateral;
  return (
    <View style={styles.body}>
      <Hero
        label={live ? t.financing.left : t.financing.paid}
        side={<Tag text={t.financing.status[loan.status]} tone="dark" />}
      >
        <Money
          testID="loan-left"
          minor={live ? loan.leftMinor : loan.paidMinor}
          currency={loan.currency}
          decimals="auto"
          size={34}
          currencySize={17}
          color={colors.offWhite}
          spokenLabel={live ? t.financing.left : t.financing.paid}
        />
        <Progress
          value={loan.daysPaid / loan.days}
          label={t.financing.progress(loan.daysPaid, loan.days)}
          color={colors.goldBright}
          track="rgba(253, 248, 242, 0.2)"
        />
        <HeroText>{`${loan.bank}، ${t.financing.progress(loan.daysPaid, loan.days)}`}</HeroText>
      </Hero>
      {loan.overdueMinor === '0' ? null : (
        <Notice
          tone="danger"
          icon="alert"
          title={`${t.financing.overdue} ${show(loan.overdueMinor)}`}
          text={
            loan.defaultsAt === null
              ? t.financing.status[loan.status]
              : t.financing.defaultsAt(when(loan.defaultsAt, now))
          }
        />
      )}
      {loan.dispute === null ? null : (
        <Notice
          icon="scales"
          title={loan.dispute.reply === null ? t.financing.status.disputed : t.financing.reply}
          text={loan.dispute.reply ?? loan.dispute.note}
        />
      )}
      {!live ? null : (
        <Card>
          <NavRow
            testID="pay-loan"
            icon="calendar"
            title={t.financing.payNext}
            subtitle={
              loan.nextDueAt === null
                ? t.financing.nextHint
                : `${t.financing.next} ${when(loan.nextDueAt, now)}`
            }
            value={show(loan.instalmentMinor)}
            onPress={() => setOpen('pay')}
          />
          <NavRow
            testID="settle-loan"
            icon="check"
            title={t.financing.settle}
            subtitle={t.financing.settleHint}
            value={show(loan.payoffMinor)}
            onPress={() => setOpen('settle')}
            last={loan.reschedule === null && !loan.canDispute}
          />
          {loan.reschedule === null ? null : (
            <NavRow
              testID="reschedule-loan"
              icon="refresh"
              title={t.financing.reschedule}
              subtitle={t.financing.rescheduleHint(percent(loan.reschedule.extraDailyPpm, 2))}
              onPress={() => setOpen('reschedule')}
              last={!loan.canDispute}
            />
          )}
          {loan.canDispute ? (
            <NavRow
              testID="dispute-loan"
              icon="scales"
              title={t.financing.dispute}
              subtitle={t.financing.disputeHint}
              onPress={() => setOpen('dispute')}
              last
            />
          ) : null}
        </Card>
      )}
      <Section title={t.financing.contract}>
        <Card>
          <Detail label={t.financing.principal} value={show(loan.principalMinor)} />
          <Detail label={t.financing.profit} value={show(loan.profitMinor)} />
          {loan.downMinor === '0' ? null : (
            <Detail label={t.financing.down} value={show(loan.downMinor)} />
          )}
          <Detail label={t.financing.total} value={show(loan.totalMinor)} strong />
          <Detail label={t.financing.paid} value={show(loan.paidMinor)} />
          {loan.waivedMinor === '0' ? null : (
            <Detail label={t.financing.saves} value={show(loan.waivedMinor)} />
          )}
          {loan.lateFeeMinor === '0' ? null : (
            <Detail label={t.financing.lateFee} value={show(loan.lateFeeMinor)} />
          )}
          <Detail label={t.financing.signedAt} value={dateOnly(loan.signedAt)} />
          <Detail
            label={t.financing.reference}
            value={loan.reference}
            latin
            last={collateral === null}
          />
          {collateral === null ? null : (
            <NavRow
              icon={collateral.kind === 'property' ? 'building' : 'car'}
              title={t.financing.collateral}
              subtitle={collateral.title}
              onPress={() =>
                router.push(
                  collateral.kind === 'property'
                    ? { pathname: '/property/[id]', params: { id: collateral.id } }
                    : { pathname: '/garage/[id]', params: { id: collateral.id } },
                )
              }
              last
            />
          )}
        </Card>
      </Section>
      <Section title={t.financing.schedule}>
        <Card>
          {listed.map((item, index) => (
            <Detail
              key={item.no}
              label={`${item.no}. ${dateOnly(item.dueAt)}`}
              last={index === listed.length - 1}
            >
              <View style={styles.row}>
                <Tag
                  text={t.financing.instalmentStatus[item.status]}
                  tone={item.status === 'paid' ? 'mint' : item.status === 'late' ? 'red' : 'gray'}
                />
                <Txt w="semibold" c="inkStrong">
                  {show((BigInt(item.amountMinor) + BigInt(item.lateFeeMinor)).toString())}
                </Txt>
              </View>
            </Detail>
          ))}
        </Card>
        {loan.instalments.length <= listed.length && !all ? null : (
          <Button
            kind="quiet"
            label={all ? t.common.less : t.common.showAll}
            onPress={() => setAll(!all)}
          />
        )}
      </Section>
      {open === 'pay' ? <Pay loan={loan} onClose={close} /> : null}
      {open === 'settle' ? <Settle loan={loan} onClose={close} /> : null}
      {open === 'reschedule' && loan.reschedule !== null ? (
        <Reschedule loan={loan} choices={loan.reschedule} onClose={close} />
      ) : null}
      {open === 'dispute' ? <Dispute loan={loan} onClose={close} /> : null}
    </View>
  );
}

function Pay({ loan, onClose }: Props) {
  const act = useAct();
  const left = loan.instalments.filter(({ status }) => status === 'due' || status === 'late');
  const [count, setCount] = useState(
    Math.max(1, left.filter(({ status }) => status === 'late').length),
  );
  const total = left
    .slice(0, count)
    .reduce(
      (sum, item) =>
        sum +
        BigInt(item.amountMinor) -
        BigInt(item.paidMinor) +
        (item.status === 'late' ? BigInt(item.lateFeeMinor) : 0n),
      0n,
    );
  const pay = async () => {
    const done = await act.run(
      `pay-loan:${loan.id}:${loan.daysPaid}:${count}`,
      (options) =>
        api('payLoan', { params: { id: loan.id }, body: { instalments: count } }, options),
      { touch: LOAN_TOUCH, done: t.financing.paidDone, inline: true },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      testID="pay-loan-sheet"
      title={t.financing.payNext}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{
        label: t.financing.pay(money(total.toString(), loan.currency)),
        disabled: left.length === 0,
        onPress: () => void pay(),
      }}
    >
      <Stepper
        testID="instalments"
        label={t.financing.payCount}
        value={count}
        min={1}
        max={Math.max(1, left.length)}
        onChange={setCount}
      />
      <Txt v="label" c="inkSoft">
        {t.financing.nextHint}
      </Txt>
    </ActionSheet>
  );
}

function Settle({ loan, onClose }: Props) {
  const act = useAct();
  const saved = BigInt(loan.leftMinor) - BigInt(loan.payoffMinor);
  const settle = async () => {
    const body = { payoffMinor: loan.payoffMinor };
    const done = await act.run(
      `settle:${loan.id}:${loan.payoffMinor}`,
      (options) => api('settleLoan', { params: { id: loan.id }, body }, options),
      { touch: LOAN_TOUCH, done: t.financing.settled, inline: true },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      testID="settle-sheet"
      title={t.financing.settle}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{
        label: t.financing.settleFor(money(loan.payoffMinor, loan.currency)),
        onPress: () => void settle(),
      }}
    >
      <Txt c="inkSoft">{t.financing.settleHint}</Txt>
      <Card>
        <Detail label={t.financing.left} value={money(loan.leftMinor, loan.currency)} />
        <Detail
          label={t.financing.saves}
          value={money((saved > 0n ? saved : 0n).toString(), loan.currency)}
          strong
          last
        />
      </Card>
    </ActionSheet>
  );
}

function Reschedule({
  loan,
  choices,
  onClose,
}: Props & { readonly choices: NonNullable<LoanDetailsDto['reschedule']> }) {
  const act = useAct();
  const [length, setLength] = useState(choices.days[0] ?? 7);
  const run = async () => {
    const done = await act.run(
      `reschedule:${loan.id}:${length}`,
      (options) =>
        api('rescheduleLoan', { params: { id: loan.id }, body: { days: length } }, options),
      { touch: LOAN_TOUCH, done: t.financing.rescheduled, inline: true },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      testID="reschedule-sheet"
      title={t.financing.reschedule}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{ label: t.financing.reschedule, onPress: () => void run() }}
    >
      <Txt c="inkSoft">{t.financing.rescheduleHint(percent(choices.extraDailyPpm, 2))}</Txt>
      <Options
        label={t.financing.period}
        testID="reschedule-days"
        value={length}
        onChange={setLength}
        options={choices.days.map((value) => ({ value, label: days(value) }))}
      />
    </ActionSheet>
  );
}

function Dispute({ loan, onClose }: Props) {
  const act = useAct();
  const [note, setNote] = useState('');
  const send = async () => {
    const done = await act.run(
      `dispute-loan:${loan.id}`,
      () => api('disputeLoan', { params: { id: loan.id }, body: { note: note.trim() } }),
      { touch: LOAN_TOUCH, done: t.financing.disputed, inline: true },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      testID="dispute-loan-sheet"
      title={t.financing.dispute}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{
        label: t.financing.dispute,
        disabled: note.trim().length < 3,
        onPress: () => void send(),
      }}
    >
      <Field
        testID="note"
        label={t.government.note}
        hint={t.financing.disputeHint}
        value={note}
        onChangeText={setNote}
        maxLength={300}
        multiline
      />
      <Tag text={t.financing.status[loan.status]} tone={LOAN_TONE[loan.status]} />
    </ActionSheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.xl, paddingTop: space.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
});
