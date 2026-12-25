import type {
  PayAdjustmentDto,
  PayslipDto,
  WorkFileDto,
  WorkLeaveDto,
  WorkOfferDto,
  WorkReviewDto,
} from '@sumu/contracts';
import type { CurrencyCode } from '@sumu/economy';
import { colors, type IconName } from '@sumu/ui';
import { type ReactNode, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useServerNow } from '../lib/clock.ts';
import { bps, dayTitle, money, when } from '../lib/format.ts';
import { t } from '../strings/index.ts';
import { ActionSheet } from '../ui/ActionSheet.tsx';
import { Icon } from '../ui/Icon.tsx';
import { Item } from '../ui/Item.tsx';
import { Card, Detail, NavRow } from '../ui/Rows.tsx';
import { Tag, type TagTone } from '../ui/Tag.tsx';
import { Txt } from '../ui/Txt.tsx';
import type { AmountInput } from './MoneyField.tsx';

/** عنوان يوم من مفتاحه «2026-07-01». */
export const dayName = (day: string, now: Date): string => dayTitle(`${day}T12:00:00Z`, now);

export const leaveSpan = (leave: WorkLeaveDto, now: Date): string =>
  leave.days === 1
    ? dayName(leave.fromDay, now)
    : t.work.leaveSpan(dayName(leave.fromDay, now), dayName(leave.toDay, now));

const ZERO = /^[0٠.,٫٬\s]*$/;
/** البدل يقبل الصفر والفراغ بمعنى «بدون بدل». */
export const allowanceOf = (input: AmountInput): bigint | null =>
  ZERO.test(input.text) ? 0n : input.minor;

/* ---------- الكشف ---------- */

/** كشف راتب بكل سطوره: الأساسي والبدلات والزيادات والخصومات، ثم المستحق والمصروف. */
export function Slip({ slip }: { readonly slip: PayslipDto }) {
  const { currency } = slip;
  const show = (value: string) => money(value, currency);
  const housing = BigInt(slip.allowanceMinor) - BigInt(slip.transportMinor);
  return (
    <Card>
      <Detail label={t.jobs.employer} value={slip.employer} />
      <Detail label={t.jobs.base} value={show(slip.baseMinor)} />
      {housing <= 0n ? null : (
        <Detail label={t.work.housing} value={money(housing.toString(), currency)} />
      )}
      {slip.transportMinor === '0' ? null : (
        <Detail label={t.work.transport} value={show(slip.transportMinor)} />
      )}
      <Detail label={t.jobs.bonusLabel} value={show(slip.bonusMinor)} />
      {slip.lines.map((line) => (
        <Detail
          key={line.id}
          testID={`slip-${line.kind}`}
          label={changeTitle(line)}
          value={signed(line, currency)}
        />
      ))}
      <Detail label={t.jobs.due} value={show(slip.dueMinor)} strong />
      <Detail label={t.jobs.paid} value={show(slip.paidMinor)} strong />
      {slip.coveredMinor === '0' ? null : (
        <Detail label={t.jobs.covered} value={show(slip.coveredMinor)} />
      )}
      <Detail label={t.work.attendance} value={t.work.dayStatus[slip.attendance]} />
      <Detail
        label={t.jobs.workTasks(slip.tasksDone, 6)}
        value={t.jobs.paidStatus[slip.status] ?? ''}
        last
      />
    </Card>
  );
}

/* ---------- الزيادات والخصومات ---------- */

const CHANGE_ICONS: Readonly<Record<PayAdjustmentDto['kind'], IconName>> = {
  bonus: 'gift',
  annual: 'star',
  overtime: 'clock',
  commission: 'percent',
  leave: 'calendar',
  compensation: 'shield',
  deduction: 'minus',
};

const changeTitle = (item: PayAdjustmentDto): string =>
  item.code === null
    ? t.work.changeKinds[item.kind]
    : `${t.work.changeKinds[item.kind]}: ${t.work.codes[item.code]}`;

const signed = (item: PayAdjustmentDto, currency: CurrencyCode): string =>
  money(item.kind === 'deduction' ? `-${item.amountMinor}` : item.amountMinor, currency, {
    sign: 'always',
  });

export function Changes({
  items,
  currency,
  empty,
  onOpen,
}: {
  readonly items: readonly PayAdjustmentDto[];
  readonly currency: CurrencyCode;
  readonly empty: string;
  readonly onOpen: (item: PayAdjustmentDto) => void;
}) {
  const now = useServerNow();
  if (items.length === 0) return <Txt c="inkSoft">{empty}</Txt>;
  return (
    <Card>
      {items.map((item, index) => (
        <Item
          key={item.id}
          testID={`change-${item.kind}`}
          icon={CHANGE_ICONS[item.kind]}
          tone={item.kind === 'deduction' ? 'red' : 'green'}
          title={changeTitle(item)}
          subtitle={`${dayName(item.day, now)}، ${t.work.changeStatus[item.status]}`}
          value={signed(item, currency)}
          last={index === items.length - 1}
          onPress={() => onOpen(item)}
        />
      ))}
    </Card>
  );
}

/** تفاصيل زيادة أو خصم: سببه وحالته واعتراض الموظف ونتيجته. */
export function ChangeSheet({
  item,
  currency,
  mine,
  action,
  busy = false,
  error = null,
  onClose,
}: {
  readonly item: PayAdjustmentDto;
  readonly currency: CurrencyCode;
  /** يشوفها صاحبها، أو صاحب العمل. */
  readonly mine: boolean;
  readonly action?: { readonly label: string; readonly onPress: () => void } | undefined;
  readonly busy?: boolean;
  readonly error?: string | null;
  readonly onClose: () => void;
}) {
  const now = useServerNow();
  return (
    <ActionSheet
      open
      testID="change-sheet"
      title={changeTitle(item)}
      onClose={onClose}
      busy={busy}
      error={error}
      action={action}
    >
      <Card>
        <Detail label={t.work.amount} value={signed(item, currency)} strong />
        <Detail label={t.work.day} value={dayName(item.day, now)} />
        <Detail label={t.work.reason} value={item.reason} />
        <Detail
          label={t.work.state}
          value={t.work.changeStatus[item.status]}
          last={item.objection === null && item.outcome === null}
        />
        <Objection item={item} mine={mine} />
      </Card>
    </ActionSheet>
  );
}

function Objection({
  item,
  mine,
}: {
  readonly item: { readonly objection: string | null; readonly outcome: string | null };
  readonly mine: boolean;
}) {
  return (
    <>
      {item.objection === null ? null : (
        <Detail
          label={mine ? t.work.myObjection : t.staff.his}
          value={item.objection}
          last={item.outcome === null}
        />
      )}
      {item.outcome === null ? null : (
        <Detail testID="outcome" label={t.work.outcome} value={item.outcome} last />
      )}
    </>
  );
}

/* ---------- الإجازات ---------- */

const LEAVE_TONES: Readonly<Record<WorkLeaveDto['status'], TagTone>> = {
  requested: 'gold',
  approved: 'mint',
  rejected: 'red',
  cancelled: 'gray',
};

export function LeaveItem({
  leave,
  children,
  last,
}: {
  readonly leave: WorkLeaveDto;
  readonly children?: ReactNode;
  readonly last: boolean;
}) {
  const now = useServerNow();
  const notes = [
    leave.note,
    leave.reason,
    leave.answerBy === null ? null : t.staff.answerBy(when(leave.answerBy, now)),
  ].filter((part) => part !== null);
  return (
    <Item
      testID={`leave-${leave.status}`}
      icon="calendar"
      tone={leave.status === 'approved' ? 'green' : 'gray'}
      title={leaveSpan(leave, now)}
      subtitle={[t.work.days(leave.days), ...notes].join('، ')}
      trailing={<Tag text={t.work.leaveStatus[leave.status]} tone={LEAVE_TONES[leave.status]} />}
      last={last}
    >
      {children}
    </Item>
  );
}

/* ---------- الحضور ---------- */

const DAY_TONES = { present: 'mint', away: 'red', leave: 'gold' } as const;

/** سجل آخر أسبوعين: العدد في السطر، والأيام بالتفصيل في نافذته. */
export function Attendance({ days }: { readonly days: WorkFileDto['days'] }) {
  const now = useServerNow();
  const [open, setOpen] = useState(false);
  const count = (status: WorkFileDto['days'][number]['status']) =>
    String(days.filter((day) => day.status === status).length);
  return (
    <>
      <Card>
        <NavRow
          testID="attendance"
          icon="history"
          title={t.work.record}
          subtitle={
            days.length === 0
              ? t.work.noRecord
              : t.work.recordCount(count('present'), count('away'), count('leave'))
          }
          onPress={() => setOpen(true)}
          last
        />
      </Card>
      <ActionSheet open={open} title={t.work.record} onClose={() => setOpen(false)}>
        {days.length === 0 ? (
          <Txt c="inkSoft">{t.work.noRecord}</Txt>
        ) : (
          <Card>
            {days.map((day, index) => (
              <Detail key={day.day} label={dayName(day.day, now)} last={index === days.length - 1}>
                <Tag text={t.work.dayStatus[day.status]} tone={DAY_TONES[day.status]} />
              </Detail>
            ))}
          </Card>
        )}
      </ActionSheet>
    </>
  );
}

/* ---------- التقييم ---------- */

export function Stars({ value, size = 20 }: { readonly value: number; readonly size?: number }) {
  return (
    <View
      accessible
      accessibilityLabel={t.work.stars(value)}
      style={{ flexDirection: 'row', gap: 2 }}
    >
      {[1, 2, 3, 4, 5].map((star) => (
        <Icon
          key={star}
          name="star"
          size={size}
          color={star <= value ? '#C08327' : colors.fieldBorder}
          weight={star <= value ? 2.6 : 1.6}
        />
      ))}
    </View>
  );
}

export function ReviewItem({
  review,
  mine,
  action,
  last,
}: {
  readonly review: WorkReviewDto;
  readonly mine: boolean;
  readonly action?: ReactNode;
  readonly last: boolean;
}) {
  const now = useServerNow();
  return (
    <View testID="review" style={[styles.review, !last && styles.line]}>
      <View style={styles.reviewHead}>
        <Stars value={review.finalStars} />
        <Txt v="label" c="inkSoft">
          {when(review.createdAt, now)}
        </Txt>
      </View>
      <Txt c="inkStrong">{review.note}</Txt>
      {review.finalStars === review.stars ? null : (
        <Txt v="label" c="greenDarker">
          {t.work.starsWere(t.work.stars(review.stars), t.work.stars(review.finalStars))}
        </Txt>
      )}
      {review.objection === null ? null : (
        <Txt v="label" c="inkSoft">
          {`${mine ? t.work.myObjection : t.staff.his}: ${review.objection}`}
        </Txt>
      )}
      {review.outcome === null ? null : (
        <Txt v="label" c="inkSoft">
          {`${t.work.outcome}: ${review.outcome}`}
        </Txt>
      )}
      {action}
    </View>
  );
}

/* ---------- العروض ---------- */

export function offerLine(offer: WorkOfferDto): string {
  if (offer.kind === 'overtime') return t.work.offerOvertime(t.work.hours(offer.hours ?? 0));
  if (offer.kind === 'training') {
    return t.work.offerTraining(
      offer.course?.name ?? '',
      t.work.hours(offer.course === null ? 0 : Math.round(offer.course.hours)),
    );
  }
  return t.work.offerChange;
}

/** أثر العرض بالأرقام: قبل وبعد لتعديل العقد، والمبلغ للإضافي. */
export function OfferTerms({
  offer,
  contract,
  file,
}: {
  readonly offer: WorkOfferDto;
  readonly contract: {
    readonly title: string;
    readonly dailyWageMinor: string;
    readonly currency: CurrencyCode;
  };
  readonly file: Pick<WorkFileDto, 'housingMinor' | 'transportMinor' | 'commissionBps'>;
}) {
  const show = (value: string) => money(value, contract.currency);
  if (offer.kind !== 'change') {
    return offer.kind === 'overtime' && offer.amountMinor !== null ? (
      <Detail label={t.work.amount} value={show(offer.amountMinor)} strong last />
    ) : null;
  }
  const rows: [string, string, string][] = [
    [t.company.jobTitle, contract.title, offer.title ?? contract.title],
    [
      t.jobs.wage,
      show(contract.dailyWageMinor),
      show(offer.dailyWageMinor ?? contract.dailyWageMinor),
    ],
    [t.work.housing, show(file.housingMinor), show(offer.housingMinor ?? file.housingMinor)],
    [
      t.work.transport,
      show(file.transportMinor),
      show(offer.transportMinor ?? file.transportMinor),
    ],
    [t.work.commission, bps(file.commissionBps), bps(offer.commissionBps ?? file.commissionBps)],
  ];
  const changed = rows.filter(([, before, after]) => before !== after);
  return changed.map(([label, before, after], index) => (
    <Detail
      key={label}
      label={label}
      value={t.work.nowThen(before, after)}
      last={index === changed.length - 1}
    />
  ));
}

const styles = StyleSheet.create({
  review: { gap: 5, paddingVertical: 14 },
  line: { borderBottomWidth: 1, borderBottomColor: colors.lineWarm },
  reviewHead: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
});
