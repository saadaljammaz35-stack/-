import type { EmployeeFileDto, PayslipDto } from '@sumu/contracts';
import type { DeductionCode } from '@sumu/economy';
import { colors, space } from '@sumu/ui';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { COMPANY_TOUCH } from '../../../../features/company.tsx';
import { shiftText } from '../../../../features/jobs.tsx';
import { MoneyField, useAmount } from '../../../../features/MoneyField.tsx';
import { type Act, useAct } from '../../../../features/useAct.ts';
import {
  allowanceOf,
  Attendance,
  Changes,
  ChangeSheet,
  dayName,
  LeaveItem,
  offerLine,
  ReviewItem,
  Slip,
} from '../../../../features/work.tsx';
import { api } from '../../../../lib/api.ts';
import { useServerNow } from '../../../../lib/clock.ts';
import { bps, dateOnly, money, percent, when } from '../../../../lib/format.ts';
import { useRead } from '../../../../lib/queries.ts';
import { t } from '../../../../strings/index.ts';
import { ActionSheet } from '../../../../ui/ActionSheet.tsx';
import { Button } from '../../../../ui/Button.tsx';
import { Face } from '../../../../ui/Face.tsx';
import { Field } from '../../../../ui/Field.tsx';
import { Icon } from '../../../../ui/Icon.tsx';
import { Item } from '../../../../ui/Item.tsx';
import { Load } from '../../../../ui/Load.tsx';
import { Options } from '../../../../ui/Options.tsx';
import { Press } from '../../../../ui/Press.tsx';
import { Card, Detail, NavRow, Section } from '../../../../ui/Rows.tsx';
import { Screen } from '../../../../ui/Screen.tsx';
import { Segments } from '../../../../ui/Segments.tsx';
import { Stats } from '../../../../ui/Stats.tsx';
import { Stepper } from '../../../../ui/Stepper.tsx';
import { Tag } from '../../../../ui/Tag.tsx';
import { Txt } from '../../../../ui/Txt.tsx';

type Open = 'bonus' | 'deduct' | 'change' | 'overtime' | 'training' | 'review' | 'dismiss' | null;

/** ملف موظف عند صاحب العمل: بيانات عقده وقراراته عليه، بلا شيء من ممتلكاته أو حساباته. */
export default function Employee() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const query = useRead('employeeFile', { params: { id } });
  const company = query.data?.companyId;
  return (
    <Screen
      testID="employee-file"
      title={t.staff.file}
      fallback={
        company === undefined
          ? '/company'
          : { pathname: '/company/[id]', params: { id: company, tab: 'team' } }
      }
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
    >
      <Load query={query}>{(data) => <Body data={data} />}</Load>
    </Screen>
  );
}

function Body({ data }: { readonly data: EmployeeFileDto }) {
  const act = useAct();
  const now = useServerNow();
  const [sheet, setSheet] = useState<Open>(null);
  const [slip, setSlip] = useState<PayslipDto | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const { contract, file, limits, player } = data;
  const { currency } = contract;
  const show = (value: string) => money(value, currency);
  const active = contract.status === 'active';
  const item = file.adjustments.find(({ id }) => id === picked);
  const offers = file.offers.filter(({ status }) => status === 'open');
  const close = () => setSheet(null);
  const cancel = async (id: string) => {
    const done = await act.run(
      `cancel-change:${id}`,
      () => api('cancelAdjustment', { params: { id } }),
      { touch: COMPANY_TOUCH, done: t.staff.changeCancelled, inline: true },
    );
    if (done !== undefined) setPicked(null);
  };
  return (
    <View style={styles.body}>
      <View style={styles.head}>
        <Face player={player} size={58} />
        <View style={styles.names}>
          <Txt v="title" w="bold" c="inkStrong" accessibilityRole="header">
            {player.displayName}
          </Txt>
          <Txt c="inkSoft">
            {[contract.title, data.branch].filter((part) => part !== null).join('، ')}
          </Txt>
        </View>
        <Tag
          text={active ? t.work.dayStatus[file.today.status] : t.jobs.contractEnded}
          tone={active && file.today.status === 'present' ? 'mint' : 'gray'}
        />
      </View>
      <Stats
        columns={3}
        items={[
          { label: t.staff.productivity, value: percent(contract.productivityPpm) },
          { label: t.staff.absences, value: String(file.absences) },
          { label: t.staff.paidDays, value: String(contract.paidDays) },
        ]}
      />
      {active ? (
        <Section title={t.staff.actions}>
          <Card>
            <NavRow
              testID="give-bonus"
              icon="gift"
              title={t.staff.bonus}
              subtitle={t.staff.bonusHint}
              onPress={() => setSheet('bonus')}
            />
            <NavRow
              testID="offer-change"
              icon="arrowIn"
              title={t.staff.change}
              subtitle={t.staff.changeHint}
              onPress={() => setSheet('change')}
            />
            <NavRow
              testID="offer-overtime"
              icon="clock"
              title={t.staff.overtime}
              subtitle={t.staff.overtimeHint}
              onPress={() => setSheet('overtime')}
            />
            <NavRow
              testID="offer-training"
              icon="book"
              title={t.staff.training}
              subtitle={t.staff.trainingHint}
              onPress={() => setSheet('training')}
            />
            <NavRow
              testID="review-employee"
              icon="star"
              title={t.staff.review}
              subtitle={
                limits.reviewFrom === null
                  ? t.staff.reviewHint
                  : t.staff.reviewLater(when(limits.reviewFrom, now))
              }
              onPress={() => setSheet('review')}
            />
            <NavRow
              testID="deduct-pay"
              icon="minus"
              title={t.staff.deduct}
              subtitle={t.staff.deductHint}
              onPress={() => setSheet('deduct')}
            />
            <NavRow
              testID="dismiss"
              icon="close"
              danger
              title={t.staff.dismiss}
              onPress={() => setSheet('dismiss')}
              last
            />
          </Card>
        </Section>
      ) : null}
      {offers.length === 0 ? null : (
        <Section title={t.staff.offersSent}>
          <Card>
            {offers.map((offer, index) => (
              <Item
                key={offer.id}
                testID={`sent-${offer.kind}`}
                icon="signature"
                tone="gold"
                title={t.work.offerKinds[offer.kind]}
                subtitle={`${offerLine(offer)}، ${t.work.offerStatus[offer.status]}`}
                last={index === offers.length - 1}
              >
                <Button
                  testID="withdraw-offer"
                  kind="quiet"
                  label={t.staff.withdraw}
                  busy={act.busy === `withdraw:${offer.id}`}
                  onPress={() =>
                    void act.run(
                      `withdraw:${offer.id}`,
                      () => api('cancelWorkOffer', { params: { id: offer.id } }),
                      { touch: COMPANY_TOUCH, done: t.staff.withdrawn },
                    )
                  }
                />
              </Item>
            ))}
          </Card>
        </Section>
      )}
      <Section title={t.jobs.contractTitle}>
        <Card>
          <Detail label={t.jobs.wage} value={show(contract.dailyWageMinor)} strong />
          <Detail label={t.work.housing} value={show(file.housingMinor)} />
          <Detail label={t.work.transport} value={show(file.transportMinor)} />
          <Detail label={t.work.commission} value={bps(file.commissionBps)} />
          <Detail label={t.jobs.contractKind} value={t.jobs.kinds[contract.kind]} />
          <Detail label={t.jobs.shiftLabel} value={shiftText(contract.shift)} />
          <Detail label={t.jobs.since} value={dateOnly(contract.startsAt)} />
          <Detail label={t.jobs.endOfService} value={show(contract.endOfServiceMinor)} last />
        </Card>
      </Section>
      <Attendance days={file.days} />
      {file.leave.items.length === 0 ? null : (
        <Section title={t.work.tabs.leave}>
          <Card>
            {file.leave.items.map((leave, index) => (
              <LeaveItem
                key={leave.id}
                leave={leave}
                last={index === file.leave.items.length - 1}
              />
            ))}
          </Card>
        </Section>
      )}
      <Section title={t.work.changes}>
        <Changes
          items={file.adjustments}
          currency={currency}
          empty={t.staff.noChanges}
          onOpen={({ id }) => {
            act.clear();
            setPicked(id);
          }}
        />
      </Section>
      {file.reviews.length === 0 ? null : (
        <Section title={t.staff.reviews}>
          <Card>
            {file.reviews.map((review, index) => (
              <ReviewItem
                key={review.id}
                review={review}
                mine={false}
                last={index === file.reviews.length - 1}
              />
            ))}
          </Card>
        </Section>
      )}
      <Section title={t.jobs.payslips}>
        {data.payslips.length === 0 ? (
          <Txt c="inkSoft">{t.jobs.noPayslips}</Txt>
        ) : (
          <Card>
            {data.payslips.map((row, index) => (
              <Item
                key={row.id}
                icon="briefcase"
                title={t.jobs.payslipOf(dateOnly(row.endsAt))}
                minor={row.paidMinor}
                currency={row.currency}
                last={index === data.payslips.length - 1}
                onPress={() => setSlip(row)}
              />
            ))}
          </Card>
        )}
      </Section>
      <ActionSheet
        open={slip !== null}
        title={slip === null ? '' : t.jobs.payslipOf(dateOnly(slip.endsAt))}
        onClose={() => setSlip(null)}
      >
        {slip === null ? null : <Slip slip={slip} />}
      </ActionSheet>
      {item === undefined ? null : (
        <ChangeSheet
          item={item}
          currency={currency}
          mine={false}
          busy={act.busy !== null}
          error={act.error}
          onClose={() => setPicked(null)}
          action={
            item.status === 'pending' && ['bonus', 'annual', 'deduction'].includes(item.kind)
              ? { label: t.staff.cancelChange, onPress: () => void cancel(item.id) }
              : undefined
          }
        />
      )}
      {sheet === 'bonus' ? <BonusSheet data={data} onClose={close} /> : null}
      {sheet === 'deduct' ? <DeductSheet data={data} onClose={close} /> : null}
      {sheet === 'change' ? <ChangeOffer data={data} onClose={close} /> : null}
      {sheet === 'overtime' ? <OvertimeSheet data={data} onClose={close} /> : null}
      {sheet === 'training' ? <TrainingSheet data={data} onClose={close} /> : null}
      {sheet === 'review' ? <ReviewSheet data={data} onClose={close} /> : null}
      {sheet === 'dismiss' ? <DismissSheet data={data} onClose={close} /> : null}
    </View>
  );
}

interface SheetProps {
  readonly data: EmployeeFileDto;
  readonly onClose: () => void;
}

/** ينفذ قراراً على الموظف ويقفل النافذة إذا نجح. */
async function decide<T>(
  act: Act,
  { data, onClose }: SheetProps,
  name: string,
  done: string,
  work: (options: { readonly idempotencyKey: string }, id: string) => Promise<T>,
): Promise<void> {
  const { id } = data.contract;
  const result = await act.run(`${name}:${id}`, (options) => work(options, id), {
    touch: COMPANY_TOUCH,
    done,
    inline: true,
  });
  if (result !== undefined) onClose();
}

/* ---------- المكافأة والخصم ---------- */

function BonusSheet(props: SheetProps) {
  const { currency } = props.data.contract;
  const top = props.data.limits.bonusMinor;
  const act = useAct();
  const amount = useAmount(currency);
  const [kind, setKind] = useState<'bonus' | 'annual'>('bonus');
  const [reason, setReason] = useState('');
  const { minor } = amount;
  const over = minor !== null && minor > BigInt(top);
  return (
    <ActionSheet
      open
      testID="bonus-sheet"
      title={t.staff.bonus}
      onClose={props.onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{
        label: t.staff.bonusSend,
        disabled: minor === null || over || reason.trim().length < 3,
        onPress: () =>
          void decide(
            act,
            props,
            `bonus:${kind}:${minor}:${reason.trim()}`,
            t.staff.bonusDone,
            (options, id) =>
              api(
                'giveBonus',
                {
                  params: { id },
                  body: { kind, amountMinor: String(minor), reason: reason.trim() },
                },
                options,
              ),
          ),
      }}
    >
      <Segments<'bonus' | 'annual'>
        label={t.staff.bonusKind}
        value={kind}
        onChange={setKind}
        options={(['bonus', 'annual'] as const).map((value) => ({
          value,
          label: t.staff.bonusKinds[value],
        }))}
      />
      <MoneyField
        testID="bonus-amount"
        label={t.work.amount}
        input={amount}
        hint={t.staff.bonusMax(money(top, currency))}
        problem={over ? t.staff.bonusMax(money(top, currency)) : null}
      />
      <Field
        testID="bonus-reason"
        label={t.work.reason}
        value={reason}
        onChangeText={setReason}
        maxLength={200}
      />
      <Txt v="label" c="inkSoft">
        {kind === 'annual' ? t.staff.annualHint : t.staff.bonusHint}
      </Txt>
    </ActionSheet>
  );
}

function DeductSheet(props: SheetProps) {
  const { contract, limits } = props.data;
  const now = useServerNow();
  const act = useAct();
  const proved = limits.deductions.filter(({ days }) => days.length > 0);
  const [code, setCode] = useState<DeductionCode | null>(proved[0]?.code ?? null);
  const [day, setDay] = useState(proved[0]?.days[0] ?? '');
  const [reason, setReason] = useState('');
  const amount = useAmount(contract.currency);
  const { minor } = amount;
  const chosen = proved.find((item) => item.code === code);
  const over = minor !== null && chosen !== undefined && minor > BigInt(chosen.maxMinor);
  return (
    <ActionSheet
      open
      testID="deduct-sheet"
      title={t.staff.deduct}
      onClose={props.onClose}
      busy={act.busy !== null}
      error={act.error}
      action={
        chosen === undefined
          ? undefined
          : {
              label: t.staff.deductSend,
              danger: true,
              disabled: minor === null || over || day === '' || reason.trim().length < 3,
              onPress: () =>
                void decide(
                  act,
                  props,
                  `deduct:${chosen.code}:${day}:${minor}`,
                  t.staff.deductDone,
                  (options, id) =>
                    api(
                      'deductPay',
                      {
                        params: { id },
                        body: {
                          code: chosen.code,
                          day,
                          amountMinor: String(minor),
                          reason: reason.trim(),
                        },
                      },
                      options,
                    ),
                ),
            }
      }
    >
      {chosen === undefined ? (
        <Txt c="inkSoft">{t.staff.deductNone}</Txt>
      ) : (
        <>
          <Options
            label={t.work.reason}
            testID="code"
            value={code}
            onChange={(value) => {
              setCode(value);
              setDay(proved.find((item) => item.code === value)?.days[0] ?? '');
            }}
            options={proved.map((item) => ({
              value: item.code,
              label: t.work.codes[item.code],
              hint: t.work.codeHints[item.code],
            }))}
          />
          {chosen.days.length < 2 ? (
            <Detail label={t.work.day} value={dayName(day, now)} last />
          ) : (
            <Segments
              label={t.work.day}
              value={day}
              onChange={setDay}
              options={chosen.days.map((value) => ({ value, label: dayName(value, now) }))}
            />
          )}
          <MoneyField
            testID="deduct-amount"
            label={t.work.amount}
            input={amount}
            hint={t.staff.deductMax(money(chosen.maxMinor, contract.currency))}
            problem={over ? t.staff.deductMax(money(chosen.maxMinor, contract.currency)) : null}
          />
          <Field
            testID="deduct-reason"
            label={t.staff.dismissNote}
            value={reason}
            onChangeText={setReason}
            maxLength={200}
          />
        </>
      )}
      <Txt v="label" c="inkSoft">
        {t.staff.deductRule}
      </Txt>
    </ActionSheet>
  );
}

/* ---------- العروض ---------- */

function ChangeOffer(props: SheetProps) {
  const { contract, file, limits } = props.data;
  const { currency } = contract;
  const act = useAct();
  const [title, setTitle] = useState(contract.title);
  const wage = useAmount(currency, BigInt(contract.dailyWageMinor));
  const housing = useAmount(currency, BigInt(file.housingMinor));
  const transport = useAmount(currency, BigInt(file.transportMinor));
  const [commission, setCommission] = useState(file.commissionBps);
  const least = BigInt(limits.leastWageMinor);
  const low = wage.minor !== null && wage.minor < least;
  const home = allowanceOf(housing);
  const ride = allowanceOf(transport);
  const wide = wage.minor !== null && home !== null && ride !== null && home + ride > wage.minor;
  const ready =
    title.trim().length >= 2 &&
    wage.minor !== null &&
    !low &&
    !wide &&
    home !== null &&
    ride !== null;
  return (
    <ActionSheet
      open
      testID="change-offer"
      title={t.staff.change}
      onClose={props.onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{
        label: t.staff.changeSend,
        disabled: !ready,
        onPress: () => {
          const body = {
            kind: 'change' as const,
            title: title.trim(),
            dailyWageMinor: String(wage.minor),
            housingMinor: String(home),
            transportMinor: String(ride),
            commissionBps: commission,
          };
          void decide(
            act,
            props,
            `offer:${JSON.stringify(body)}`,
            t.staff.offerDone,
            (options, id) => api('offerWork', { params: { id }, body }, options),
          );
        },
      }}
    >
      <Field
        testID="offer-title"
        label={t.company.jobTitle}
        value={title}
        onChangeText={setTitle}
        maxLength={30}
      />
      <MoneyField
        testID="offer-wage"
        label={t.company.jobWage}
        input={wage}
        hint={t.staff.leastWage(money(limits.leastWageMinor, currency))}
        problem={low ? t.staff.leastWage(money(limits.leastWageMinor, currency)) : null}
      />
      <MoneyField testID="offer-housing" label={t.work.housing} input={housing} />
      <MoneyField
        testID="offer-transport"
        label={t.work.transport}
        input={transport}
        problem={wide ? t.staff.allowanceTop : null}
      />
      <Stepper
        testID="offer-commission"
        label={t.staff.commission}
        value={commission}
        min={0}
        max={500}
        step={50}
        format={bps}
        onChange={setCommission}
      />
      <Txt v="label" c="inkSoft">
        {t.staff.changeRule}
      </Txt>
    </ActionSheet>
  );
}

function OvertimeSheet(props: SheetProps) {
  const { contract, limits } = props.data;
  const act = useAct();
  const [hours, setHours] = useState(1);
  const none = limits.overtimeHours === 0;
  return (
    <ActionSheet
      open
      testID="overtime-sheet"
      title={t.staff.overtime}
      onClose={props.onClose}
      busy={act.busy !== null}
      error={act.error}
      action={
        none
          ? undefined
          : {
              label: t.staff.overtimeSend,
              onPress: () =>
                void decide(act, props, `overtime:${hours}`, t.staff.offerDone, (options, id) =>
                  api('offerWork', { params: { id }, body: { kind: 'overtime', hours } }, options),
                ),
            }
      }
    >
      {none ? (
        <Txt c="inkSoft">{t.staff.overtimeNone}</Txt>
      ) : (
        <>
          <Stepper
            testID="overtime-hours"
            label={t.staff.overtimeHours}
            value={hours}
            max={limits.overtimeHours}
            onChange={setHours}
          />
          <Detail
            label={t.staff.overtimeCost}
            value={money(
              (BigInt(limits.overtimeHourMinor) * BigInt(hours)).toString(),
              contract.currency,
            )}
            strong
            last
          />
          <Txt v="label" c="inkSoft">
            {t.staff.overtimeHint}
          </Txt>
        </>
      )}
    </ActionSheet>
  );
}

function TrainingSheet(props: SheetProps) {
  const { contract, courses } = props.data;
  const act = useAct();
  const [course, setCourse] = useState<string | null>(courses[0]?.id ?? null);
  return (
    <ActionSheet
      open
      testID="training-sheet"
      title={t.staff.training}
      onClose={props.onClose}
      busy={act.busy !== null}
      error={act.error}
      action={
        course === null
          ? undefined
          : {
              label: t.staff.trainingSend,
              onPress: () =>
                void decide(act, props, `training:${course}`, t.staff.offerDone, (options, id) =>
                  api(
                    'offerWork',
                    { params: { id }, body: { kind: 'training', courseId: course } },
                    options,
                  ),
                ),
            }
      }
    >
      {course === null ? (
        <Txt c="inkSoft">{t.staff.trainingNone}</Txt>
      ) : (
        <Options
          label={t.staff.training}
          testID="course"
          value={course}
          onChange={setCourse}
          options={courses.map((item) => ({
            value: item.id,
            label: item.name,
            hint: t.work.hours(Math.round(item.hours)),
            side:
              item.priceMinor === '0' ? t.study.free : money(item.priceMinor, contract.currency),
          }))}
        />
      )}
    </ActionSheet>
  );
}

/* ---------- التقييم والفصل ---------- */

function ReviewSheet(props: SheetProps) {
  const { limits } = props.data;
  const now = useServerNow();
  const act = useAct();
  const [stars, setStars] = useState(3);
  const [note, setNote] = useState('');
  const later = limits.reviewFrom;
  return (
    <ActionSheet
      open
      testID="review-sheet"
      title={t.staff.review}
      onClose={props.onClose}
      busy={act.busy !== null}
      error={act.error}
      action={
        later !== null
          ? undefined
          : {
              label: t.staff.reviewSend,
              disabled: note.trim().length < 3,
              onPress: () =>
                void decide(act, props, `review:${stars}`, t.staff.reviewDone, (_, id) =>
                  api('reviewEmployee', { params: { id }, body: { stars, note: note.trim() } }),
                ),
            }
      }
    >
      {later !== null ? (
        <Txt c="inkSoft">{t.staff.reviewLater(when(later, now))}</Txt>
      ) : (
        <>
          <View
            accessibilityRole="radiogroup"
            accessibilityLabel={t.staff.reviewStars}
            style={styles.stars}
          >
            {[1, 2, 3, 4, 5].map((star) => (
              <Press
                key={star}
                testID={`star-${star}`}
                accessibilityRole="radio"
                accessibilityLabel={t.work.stars(star)}
                accessibilityState={{ checked: star === stars, selected: star === stars }}
                onPress={() => setStars(star)}
                style={styles.star}
              >
                <Icon
                  name="star"
                  size={34}
                  color={star <= stars ? '#C08327' : colors.fieldBorder}
                  weight={star <= stars ? 2.4 : 1.5}
                />
              </Press>
            ))}
          </View>
          <Field
            testID="review-note"
            label={t.staff.reviewNote}
            value={note}
            onChangeText={setNote}
            maxLength={200}
            multiline
          />
          <Txt v="label" c="inkSoft">
            {t.staff.reviewHint}
          </Txt>
        </>
      )}
    </ActionSheet>
  );
}

function DismissSheet(props: SheetProps) {
  const { contract, limits, player } = props.data;
  const act = useAct();
  const [cause, setCause] = useState<'none' | 'absence'>(
    limits.dismissalForAbsence ? 'absence' : 'none',
  );
  const [note, setNote] = useState('');
  return (
    <ActionSheet
      open
      testID="dismiss-sheet"
      title={t.staff.dismiss}
      onClose={props.onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{
        label: t.staff.dismiss,
        danger: true,
        onPress: () =>
          void decide(act, props, `dismiss:${cause}`, t.company.dismissed, (options, id) =>
            api('endEmployment', { params: { id }, body: { cause, note: note.trim() } }, options),
          ),
      }}
      secondary={{ label: t.common.cancel, onPress: props.onClose }}
    >
      <Txt c="inkSoft">{t.company.dismissBody(player.displayName)}</Txt>
      <Options<'none' | 'absence'>
        label={t.staff.dismissCause}
        testID="cause"
        value={cause}
        onChange={setCause}
        options={[
          {
            value: 'none',
            label: t.staff.dismissNone,
            hint: t.staff.dismissNoneHint(money(limits.dismissalMinor, contract.currency)),
          },
          {
            value: 'absence',
            label: t.staff.dismissAbsence,
            hint: t.staff.dismissAbsenceHint,
            disabled: !limits.dismissalForAbsence,
          },
        ]}
      />
      <Field
        testID="dismiss-note"
        label={t.staff.dismissNote}
        hint={t.work.leaveNoteHint}
        value={note}
        onChangeText={setNote}
        maxLength={200}
      />
    </ActionSheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.xl, paddingTop: space.sm },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12, flexWrap: 'wrap' },
  names: { flex: 1, minWidth: 140 },
  stars: { flexDirection: 'row', justifyContent: 'center', gap: 4 },
  star: { minWidth: 48, alignItems: 'center' },
});
