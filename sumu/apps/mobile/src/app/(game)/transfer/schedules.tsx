import { ApiError, ERRORS, isErrorCode, type TransferScheduleDto } from '@sumu/contracts';
import { civilAt, civilDateKey, formatMinor, instantOf, RIYADH } from '@sumu/economy';
import { colors, space } from '@sumu/ui';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSelectedAccount } from '../../../features/account.ts';
import { MoneyField, useAmount } from '../../../features/MoneyField.tsx';
import { beneficiaryName } from '../../../features/names.ts';
import { useAct } from '../../../features/useAct.ts';
import { api } from '../../../lib/api.ts';
import { useServerNow } from '../../../lib/clock.ts';
import { counted, dayTitle, hourOf, money, when } from '../../../lib/format.ts';
import { perform } from '../../../lib/perform.ts';
import { useBeneficiaries, useRead } from '../../../lib/queries.ts';
import { showToast } from '../../../lib/toast.ts';
import { t } from '../../../strings/index.ts';
import { ActionSheet } from '../../../ui/ActionSheet.tsx';
import { AvatarImage } from '../../../ui/Avatar.tsx';
import { Button } from '../../../ui/Button.tsx';
import { ConfirmSheet } from '../../../ui/ConfirmSheet.tsx';
import { Item } from '../../../ui/Item.tsx';
import { Load } from '../../../ui/Load.tsx';
import { Notice } from '../../../ui/Notice.tsx';
import { Options } from '../../../ui/Options.tsx';
import { Card, Detail, Section, ToggleRow } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Segments } from '../../../ui/Segments.tsx';
import { Empty } from '../../../ui/States.tsx';
import { Stepper } from '../../../ui/Stepper.tsx';
import { Tag, type TagTone } from '../../../ui/Tag.tsx';
import { Txt } from '../../../ui/Txt.tsx';

const EVERY = ['once', 'daily', 'weekly', 'monthly'] as const;
const TIMES = { one: 'مرة', two: 'مرتين', few: 'مرات', many: 'مرة' };
const TONE: Readonly<Record<TransferScheduleDto['status'], TagTone>> = {
  active: 'mint',
  done: 'gray',
  cancelled: 'gray',
  stopped: 'red',
};

/** التحويل المؤجل والدوري: كل موعد بنتيجته، والإلغاء متاح إلى وقت التنفيذ. */
export default function Schedules() {
  const query = useRead('transferSchedules', {});
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  return (
    <Screen
      testID="schedules"
      title={t.schedules.title}
      fallback="/transfer"
      background={colors.bankPaper}
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
      footer={
        <Button
          testID="new-schedule"
          icon="calendar"
          label={t.schedules.create}
          onPress={() => setCreating(true)}
        />
      }
    >
      <Load query={query}>
        {({ schedules }) => {
          const active = schedules.filter(({ status }) => status === 'active');
          const past = schedules.filter(({ status }) => status !== 'active');
          const open = schedules.find(({ id }) => id === openId);
          return (
            <View style={styles.body}>
              {schedules.length === 0 ? (
                <Empty icon="calendar" title={t.schedules.empty} body={t.schedules.emptyBody} />
              ) : null}
              {[
                { title: t.schedules.active, rows: active },
                { title: t.schedules.past, rows: past },
              ].map(({ title, rows }) =>
                rows.length === 0 ? null : (
                  <Section key={title} title={title}>
                    <Card>
                      {rows.map((row, index) => (
                        <Row
                          key={row.id}
                          row={row}
                          onPress={() => setOpenId(row.id)}
                          last={index === rows.length - 1}
                        />
                      ))}
                    </Card>
                  </Section>
                ),
              )}
              <Txt v="label" c="inkSoft">
                {t.schedules.rules}
              </Txt>
              {open === undefined ? null : (
                <ScheduleSheet row={open} onClose={() => setOpenId(null)} />
              )}
            </View>
          );
        }}
      </Load>
      {creating ? <NewSchedule onClose={() => setCreating(false)} /> : null}
    </Screen>
  );
}

const missReason = (code: string | null): string =>
  isErrorCode(code) ? ERRORS[code].ar : ERRORS.INTERNAL.ar;

function Row({
  row,
  onPress,
  last,
}: {
  readonly row: TransferScheduleDto;
  readonly onPress: () => void;
  readonly last: boolean;
}) {
  const now = useServerNow();
  return (
    <Item
      testID="schedule-row"
      leading={<AvatarImage avatar={row.to.avatar} size={44} />}
      title={row.to.displayName}
      subtitle={
        row.nextAt === null
          ? row.timesDone === 0
            ? t.schedules.never
            : t.schedules.done(counted(row.timesDone, TIMES))
          : `${t.schedules.every[row.every]}، ${when(row.nextAt, now)}`
      }
      minor={row.amountMinor}
      currency={row.currency}
      onPress={onPress}
      last={last}
    />
  );
}

function ScheduleSheet({
  row,
  onClose,
}: {
  readonly row: TransferScheduleDto;
  readonly onClose: () => void;
}) {
  const router = useRouter();
  const now = useServerNow();
  const [asking, setAsking] = useState(false);
  const cancel = async () => {
    await perform(
      `schedule-cancel:${row.id}`,
      () => api('cancelSchedule', { params: { id: row.id } }),
      ['balance'],
    );
    showToast({ tone: 'success', title: t.schedules.cancelled });
  };
  const { last } = row;
  const receipt = last?.transferId ?? null;
  return (
    <>
      <ActionSheet
        open={!asking}
        testID="schedule-sheet"
        title={row.to.displayName}
        onClose={onClose}
        {...(row.status === 'active'
          ? {
              action: {
                label: t.schedules.cancel,
                danger: true,
                onPress: () => setAsking(true),
              },
            }
          : {})}
        {...(receipt === null
          ? {}
          : {
              secondary: {
                label: t.schedules.receipt,
                onPress: () => {
                  onClose();
                  router.push({ pathname: '/transfers/[id]', params: { id: receipt } });
                },
              },
            })}
      >
        <Card>
          <Detail label={t.pay.amount} value={money(row.amountMinor, row.currency)} strong />
          <Detail label={t.schedules.repeat} value={t.schedules.every[row.every]} />
          {row.nextAt === null ? null : (
            <Detail label={t.schedules.active} value={when(row.nextAt, now)} />
          )}
          <Detail
            label={t.schedules.times}
            value={
              row.timesLeft === null
                ? t.schedules.open
                : t.schedules.left(counted(row.timesLeft, TIMES))
            }
          />
          <Detail label={t.schedules.done('')} value={counted(row.timesDone, TIMES)} last />
        </Card>
        <Tag text={t.schedules.status[row.status]} tone={TONE[row.status]} />
        {last === null ? null : (
          <Notice
            tone={last.transferId === null ? 'warning' : 'info'}
            text={
              last.transferId === null
                ? t.schedules.lastMissed(when(last.dueAt, now), missReason(last.rejectionCode))
                : t.schedules.lastPosted(when(last.dueAt, now))
            }
          />
        )}
      </ActionSheet>
      <ConfirmSheet
        open={asking}
        title={t.schedules.cancelTitle}
        body={t.schedules.cancelBody}
        action={t.schedules.cancel}
        danger
        onConfirm={cancel}
        onClose={() => setAsking(false)}
      />
    </>
  );
}

function NewSchedule({ onClose }: { readonly onClose: () => void }) {
  const router = useRouter();
  const act = useAct();
  const now = useServerNow();
  const { account } = useSelectedAccount();
  const beneficiaries = useBeneficiaries();
  const people = (beneficiaries.data?.beneficiaries ?? []).filter(({ available }) => available);
  const currency = account?.currency ?? 'SAR';
  const amount = useAmount(currency);
  const [who, setWho] = useState<string | null>(null);
  const [every, setEvery] = useState<(typeof EVERY)[number]>('monthly');
  const [ahead, setAhead] = useState(1);
  const [hour, setHour] = useState(9);
  const [limited, setLimited] = useState(false);
  const [times, setTimes] = useState(6);
  /** رسوم رد بها الخادم وتحتاج موافقة صريحة. */
  const [feeMinor, setFeeMinor] = useState('0');
  const at = firstAt(now, ahead, hour);
  const passed = at.getTime() - now.getTime() < 60_000;
  const save = async () => {
    if (account === undefined || who === null || amount.minor === null) return;
    const body = {
      fromAccountId: account.id,
      beneficiaryId: who,
      amountMinor: amount.minor.toString(),
      currency,
      every,
      firstAt: at.toISOString(),
      times: every === 'once' || !limited ? null : times,
      maxFeeMinor: feeMinor,
    };
    const done = await act.run(
      `schedule:${JSON.stringify(body)}`,
      async (options) => {
        try {
          return await api('scheduleTransfer', { body }, options);
        } catch (error) {
          const fee = error instanceof ApiError ? error.details['feeMinor'] : undefined;
          if (typeof fee === 'string') setFeeMinor(fee);
          throw error;
        }
      },
      { touch: ['balance'], done: t.schedules.saved, inline: true },
    );
    if (done !== undefined) onClose();
  };
  if (beneficiaries.data !== undefined && people.length === 0) {
    return (
      <ActionSheet
        open
        testID="schedule-new"
        title={t.schedules.create}
        onClose={onClose}
        action={{
          label: t.schedules.addPerson,
          onPress: () => {
            onClose();
            router.push('/transfer/add');
          },
        }}
      >
        <Txt c="inkSoft">{t.schedules.noPeople}</Txt>
      </ActionSheet>
    );
  }
  return (
    <ActionSheet
      open
      testID="schedule-new"
      title={t.schedules.create}
      onClose={onClose}
      busy={act.busy !== null}
      error={feeMinor === '0' ? act.error : null}
      action={{
        label: feeMinor === '0' ? t.schedules.save : t.schedules.feeAgree,
        disabled: who === null || amount.minor === null || passed,
        onPress: () => void save(),
      }}
    >
      <Options
        testID="schedule-to"
        label={t.schedules.who}
        value={who}
        onChange={setWho}
        options={people.map((person) => ({
          value: person.id,
          label: beneficiaryName(person),
          hint: t.transfer.playerNo(person.player.publicNo),
        }))}
      />
      <MoneyField
        testID="schedule-amount"
        label={t.pay.amount}
        input={amount}
        presets={[100_00n, 500_00n, 1_000_00n].map((minor) => ({
          minor,
          label: formatMinor(minor, currency, { decimals: 'auto' }),
        }))}
      />
      <Segments
        label={t.schedules.repeat}
        value={every}
        onChange={setEvery}
        options={EVERY.map((value) => ({ value, label: t.schedules.every[value] }))}
      />
      <Stepper
        testID="schedule-day"
        label={t.schedules.day}
        value={ahead}
        min={0}
        max={90}
        onChange={setAhead}
        format={() => dayName(at, now)}
      />
      <Stepper
        testID="schedule-hour"
        label={t.schedules.hour}
        value={hour}
        min={0}
        max={23}
        onChange={setHour}
        format={hourOf}
      />
      {every === 'once' ? null : (
        <>
          <ToggleRow
            title={t.schedules.limited}
            subtitle={t.schedules.limitedHint}
            value={limited}
            onChange={setLimited}
            last
          />
          {limited ? (
            <Stepper
              testID="schedule-times"
              label={t.schedules.times}
              value={times}
              min={2}
              max={60}
              onChange={setTimes}
            />
          ) : null}
        </>
      )}
      {passed ? (
        <Notice tone="warning" text={t.schedules.passed} />
      ) : (
        <Txt v="label" c="inkSoft">
          {t.schedules.next(when(at.toISOString(), now))}
        </Txt>
      )}
      {feeMinor === '0' ? null : (
        <Notice tone="warning" text={t.schedules.feeNow(money(feeMinor, currency))} />
      )}
    </ActionSheet>
  );
}

/** «بكرة» و«السبت 3 يناير» بدل رقم الأيام. */
function dayName(at: Date, now: Date): string {
  const days = Math.round(
    (Date.parse(`${civilDateKey(at, RIYADH)}T12:00:00Z`) -
      Date.parse(`${civilDateKey(now, RIYADH)}T12:00:00Z`)) /
      86_400_000,
  );
  return days === 1 ? 'بكرة' : dayTitle(at.toISOString(), now);
}

/** الموعد بتوقيت الرياض، مثل كل مواعيد اللعبة. */
function firstAt(now: Date, ahead: number, hour: number): Date {
  const day = civilAt(new Date(now.getTime() + ahead * 86_400_000), RIYADH);
  return instantOf({ ...day, hour, minute: 0, second: 0 }, RIYADH);
}

const styles = StyleSheet.create({ body: { gap: space.lg } });
