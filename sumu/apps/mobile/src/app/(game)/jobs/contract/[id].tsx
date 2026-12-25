import type { PayAdjustmentDto, PayslipDto, RouteOutput, WorkReviewDto } from '@sumu/contracts';
import { civilDateKey, nextDailyOccurrence, RIYADH } from '@sumu/economy';
import { space } from '@sumu/ui';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { shiftText } from '../../../../features/jobs.tsx';
import { NoteSheet } from '../../../../features/NoteSheet.tsx';
import { useHidden } from '../../../../features/phone.ts';
import { useAct } from '../../../../features/useAct.ts';
import {
  Attendance,
  Changes,
  ChangeSheet,
  dayName,
  LeaveItem,
  offerLine,
  OfferTerms,
  ReviewItem,
  Slip,
} from '../../../../features/work.tsx';
import { api } from '../../../../lib/api.ts';
import { useServerNow } from '../../../../lib/clock.ts';
import { bps, dateOnly, money, percent, when } from '../../../../lib/format.ts';
import { useRead } from '../../../../lib/queries.ts';
import { leftUntil } from '../../../../lib/time-left.ts';
import { t } from '../../../../strings/index.ts';
import { ActionSheet } from '../../../../ui/ActionSheet.tsx';
import { Button } from '../../../../ui/Button.tsx';
import { Field } from '../../../../ui/Field.tsx';
import { Item } from '../../../../ui/Item.tsx';
import { Load } from '../../../../ui/Load.tsx';
import { Card, Detail, Section } from '../../../../ui/Rows.tsx';
import { Screen } from '../../../../ui/Screen.tsx';
import { Segments } from '../../../../ui/Segments.tsx';
import { Empty } from '../../../../ui/States.tsx';
import { Stepper } from '../../../../ui/Stepper.tsx';
import { Tag } from '../../../../ui/Tag.tsx';
import { Txt } from '../../../../ui/Txt.tsx';

type Details = RouteOutput<'contract'>;
type Tab = keyof typeof t.work.tabs;
const TOUCH = ['career', 'balance', 'profile'] as const;

/** عقد اللاعب عند جهة عمله: دوامه وراتبه وإجازاته وتقييمه، وحقه في الاعتراض. */
export default function ContractScreen() {
  const { id, tab: asked } = useLocalSearchParams<{ id: string; tab?: Tab }>();
  const query = useRead('contract', { params: { id } });
  const act = useAct();
  const [tab, setTab] = useState<Tab>(asked ?? 'contract');
  const [leaving, setLeaving] = useState(false);
  const active = query.data?.status === 'active';

  const resign = async () => {
    const done = await act.run(
      `resign:${id}`,
      (options) => api('resign', { params: { id } }, options),
      { touch: TOUCH, done: t.jobs.resigned, inline: true },
    );
    if (done !== undefined) setLeaving(false);
  };

  return (
    <Screen
      testID="contract"
      title={t.jobs.contractTitle}
      fallback="/jobs"
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
      footer={
        active && tab === 'contract' ? (
          <Button
            testID="resign"
            kind="quiet"
            label={t.jobs.resign}
            onPress={() => {
              act.clear();
              setLeaving(true);
            }}
          />
        ) : null
      }
    >
      <Load query={query}>
        {(data) => (
          <View style={styles.body}>
            <View style={styles.head}>
              <View style={styles.names}>
                <Txt v="title" w="bold" c="inkStrong" accessibilityRole="header">
                  {data.title}
                </Txt>
                <Txt c="inkSoft">{data.employer}</Txt>
              </View>
              <Tag
                text={data.status === 'active' ? t.jobs.contractActive : t.jobs.contractEnded}
                tone={data.status === 'active' ? 'mint' : 'gray'}
              />
            </View>
            <Offers data={data} />
            <Segments<Tab>
              label={t.jobs.contractTitle}
              value={tab}
              onChange={setTab}
              options={(['contract', 'pay', 'leave', 'reviews'] as const)
                .filter((value) => value !== 'reviews' || data.byPlayer)
                .map((value) => ({ value, label: t.work.tabs[value] }))}
            />
            {tab === 'contract' ? <Terms data={data} /> : null}
            {tab === 'pay' ? <Pay data={data} /> : null}
            {tab === 'leave' ? <Leaves data={data} /> : null}
            {tab === 'reviews' ? <Reviews data={data} /> : null}
          </View>
        )}
      </Load>
      <ActionSheet
        open={leaving}
        title={t.jobs.resignTitle}
        onClose={() => setLeaving(false)}
        busy={act.busy !== null}
        error={act.error}
        action={{ label: t.jobs.resign, danger: true, onPress: () => void resign() }}
        secondary={{ label: t.common.cancel, onPress: () => setLeaving(false) }}
      >
        <Txt c="inkSoft">{t.jobs.resignBody}</Txt>
      </ActionSheet>
    </Screen>
  );
}

/* ---------- العروض ---------- */

function Offers({ data }: { readonly data: Details }) {
  const act = useAct();
  const now = useServerNow();
  const open = data.file.offers.filter((offer) => offer.status === 'open');
  if (open.length === 0) return null;
  const answer = (id: string, accept: boolean) =>
    void act.run(
      `offer:${id}:${accept}`,
      (options) => api('answerWorkOffer', { params: { id }, body: { accept } }, options),
      { touch: [...TOUCH, 'study'], done: accept ? t.work.accepted : t.work.declined },
    );
  return open.map((offer) => (
    <Card key={offer.id} tone="mint" testID={`offer-${offer.kind}`}>
      <View style={styles.offer}>
        <View style={styles.head}>
          <Txt w="bold" c="inkStrong" style={styles.names}>
            {t.work.offerKinds[offer.kind]}
          </Txt>
          <Tag text={t.jobs.offerUntil(leftUntil(offer.expiresAt, now))} tone="gold" />
        </View>
        <Txt c="ink">{offerLine(offer)}</Txt>
        <OfferTerms offer={offer} contract={data} file={data.file} />
        <Button
          testID="accept-offer"
          label={t.work.accept}
          busy={act.busy === `offer:${offer.id}:true`}
          disabled={act.busy !== null}
          onPress={() => answer(offer.id, true)}
        />
        <Button
          testID="decline-offer"
          kind="quiet"
          label={t.work.decline}
          disabled={act.busy !== null}
          onPress={() => answer(offer.id, false)}
        />
      </View>
    </Card>
  ));
}

/* ---------- العقد والدوام ---------- */

function Terms({ data }: { readonly data: Details }) {
  const { file } = data;
  const show = (value: string) => money(value, data.currency);
  return (
    <>
      {data.status === 'active' ? <Today data={data} /> : null}
      <Card>
        <Detail label={t.jobs.wage} value={show(data.dailyWageMinor)} strong />
        {file.housingMinor === '0' ? null : (
          <Detail label={t.work.housing} value={show(file.housingMinor)} />
        )}
        {file.transportMinor === '0' ? null : (
          <Detail label={t.work.transport} value={show(file.transportMinor)} />
        )}
        {file.commissionBps === 0 ? null : (
          <Detail label={t.work.commission} value={t.work.commissionOf(bps(file.commissionBps))} />
        )}
        {file.insured ? <Detail label={t.work.insurance} value={t.work.insuranceValue} /> : null}
        <Detail label={t.jobs.contractKind} value={t.jobs.kinds[data.kind]} />
        <Detail label={t.jobs.shiftLabel} value={shiftText(data.shift)} />
        <Detail label={t.jobs.field} value={data.field.name} />
        <Detail label={t.jobs.since} value={dateOnly(data.startsAt)} />
        {data.endsAt === null ? null : (
          <Detail label={t.jobs.until} value={dateOnly(data.endsAt)} />
        )}
        <Detail label={t.jobs.days} value={String(data.paidDays)} />
        <Detail label={t.jobs.endOfService} value={show(data.endOfServiceMinor)} last />
      </Card>
      {file.insured ? (
        <Txt v="label" c="inkSoft">
          {t.work.inKind}
        </Txt>
      ) : null}
      <Attendance days={file.days} />
    </>
  );
}

const TODAY_TONES = { present: 'mint', away: 'red', leave: 'gold' } as const;

function Today({ data }: { readonly data: Details }) {
  const act = useAct();
  const now = useServerNow();
  const { today } = data.file;
  const action = today.canCheckIn ? 'in' : today.canCheckOut ? 'out' : null;
  const stamps = [
    today.checkedInAt === null ? null : t.work.inAt(when(today.checkedInAt, now)),
    today.checkedOutAt === null ? null : t.work.outAt(when(today.checkedOutAt, now)),
  ].filter((part) => part !== null);
  const hint =
    today.status === 'away'
      ? t.work.awayHint
      : today.status === 'leave'
        ? t.work.leaveHint
        : stamps.length > 0
          ? stamps.join('، ')
          : t.work.checkHint;
  return (
    <Card testID="today">
      <View style={styles.offer}>
        <View style={styles.head}>
          <Txt w="bold" c="inkStrong" style={styles.names}>
            {t.work.today}
          </Txt>
          <Tag text={t.work.status[today.status]} tone={TODAY_TONES[today.status]} />
        </View>
        <Txt c="inkSoft">{hint}</Txt>
        {action === null ? null : (
          <Button
            testID={`check-${action}`}
            kind="secondary"
            icon="check"
            label={action === 'in' ? t.work.checkIn : t.work.checkOut}
            busy={act.busy !== null}
            onPress={() =>
              void act.run(
                `attend:${data.id}:${action}`,
                () => api('attend', { params: { id: data.id }, body: { action } }),
                {
                  touch: ['career'],
                  done: action === 'in' ? t.work.checkedIn : t.work.checkedOut,
                },
              )
            }
          />
        )}
      </View>
    </Card>
  );
}

/* ---------- الراتب ---------- */

function Pay({ data }: { readonly data: Details }) {
  const router = useRouter();
  const hidden = useHidden();
  const [slip, setSlip] = useState<PayslipDto | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [objecting, setObjecting] = useState<PayAdjustmentDto | null>(null);
  const { claims, adjustments } = data.file;
  const item = adjustments.find(({ id }) => id === picked);
  return (
    <>
      {claims.length === 0 ? null : (
        <Section title={t.work.claims}>
          {claims.map((claim) => {
            const show = (value: string) => money(value, claim.currency);
            return (
              <Card key={claim.id} testID={`claim-${claim.status}`}>
                <Detail label={t.work.claimReference} value={claim.reference} latin />
                <Detail label={t.work.claimDue} value={show(claim.amountMinor)} />
                <Detail label={t.work.claimPaid} value={show(claim.paidMinor)} />
                <Detail label={t.work.claimLeft} value={show(claim.leftMinor)} strong />
                <Detail
                  label={t.work.state}
                  value={t.work.claimStatus[claim.status]}
                  last={claim.status !== 'open'}
                />
                {claim.status === 'open' ? (
                  <Button
                    testID="complain"
                    kind="quiet"
                    label={t.work.complain}
                    onPress={() =>
                      router.push({
                        pathname: '/courts/file',
                        params: { claim: 'wages', id: claim.id },
                      })
                    }
                  />
                ) : null}
              </Card>
            );
          })}
          <Txt v="label" c="inkSoft">
            {t.work.claimHint}
          </Txt>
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
                testID="payslip"
                icon="briefcase"
                title={t.jobs.payslipOf(dateOnly(row.endsAt))}
                subtitle={`${t.jobs.productivity} ${percent(row.productivityPpm)}`}
                minor={row.paidMinor}
                currency={row.currency}
                hidden={hidden}
                last={index === data.payslips.length - 1}
                onPress={() => setSlip(row)}
              />
            ))}
          </Card>
        )}
      </Section>
      <Section title={t.work.changes}>
        <Changes
          items={adjustments}
          currency={data.currency}
          empty={t.work.noChanges}
          onOpen={({ id }) => setPicked(id)}
        />
      </Section>
      <ActionSheet
        open={slip !== null}
        testID="slip"
        title={slip === null ? '' : t.jobs.payslipOf(dateOnly(slip.endsAt))}
        onClose={() => setSlip(null)}
      >
        {slip === null ? null : <Slip slip={slip} />}
      </ActionSheet>
      {item === undefined || objecting !== null ? null : (
        <ChangeSheet
          item={item}
          currency={data.currency}
          mine
          onClose={() => setPicked(null)}
          action={
            item.canObject ? { label: t.work.object, onPress: () => setObjecting(item) } : undefined
          }
        />
      )}
      {objecting === null ? null : (
        <NoteSheet
          title={t.work.object}
          label={t.work.objectHint}
          max={200}
          onClose={() => setObjecting(null)}
          onSend={(act, note) =>
            act.run(
              `object:${objecting.id}`,
              () => api('objectDeduction', { params: { id: objecting.id }, body: { note } }),
              { touch: TOUCH, done: t.work.objected, inline: true },
            )
          }
        >
          <Txt c="inkSoft">{t.work.objectDeduction}</Txt>
        </NoteSheet>
      )}
    </>
  );
}

/* ---------- الإجازات ---------- */

function Leaves({ data }: { readonly data: Details }) {
  const act = useAct();
  const [asking, setAsking] = useState(false);
  const { leave } = data.file;
  return (
    <>
      <Card tone="mint">
        <Detail label={t.work.leaveBalance} value={t.work.days(leave.balance)} strong last />
      </Card>
      <Txt v="label" c="inkSoft">
        {t.work.leaveRule(t.work.days(leave.everyDays))}
      </Txt>
      {data.status === 'active' && leave.balance > 0 ? (
        <Button
          testID="request-leave"
          label={t.work.requestLeave}
          onPress={() => setAsking(true)}
        />
      ) : null}
      <Section title={t.work.leaves}>
        {leave.items.length === 0 ? (
          <Txt c="inkSoft">{t.work.noLeaves}</Txt>
        ) : (
          <Card>
            {leave.items.map((item, index) => (
              <LeaveItem key={item.id} leave={item} last={index === leave.items.length - 1}>
                {item.canCancel ? (
                  <Button
                    testID="cancel-leave"
                    kind="quiet"
                    label={t.work.cancelLeave}
                    busy={act.busy === `cancel-leave:${item.id}`}
                    onPress={() =>
                      void act.run(
                        `cancel-leave:${item.id}`,
                        () => api('cancelLeave', { params: { id: item.id } }),
                        { touch: ['career'], done: t.work.leaveCancelled },
                      )
                    }
                  />
                ) : null}
              </LeaveItem>
            ))}
          </Card>
        )}
      </Section>
      {asking ? <LeaveSheet data={data} onClose={() => setAsking(false)} /> : null}
    </>
  );
}

const DAY = 86_400_000;
const AHEAD = 14;

function LeaveSheet({ data, onClose }: { readonly data: Details; readonly onClose: () => void }) {
  const act = useAct();
  const now = useServerNow();
  // اليوم اللي انصرف كشفه خلاص، فأول يوم متاح هو يوم الكشف الجاي.
  const first =
    data.nextSalaryAt === null
      ? nextDailyOccurrence(now, '21:00', RIYADH)
      : new Date(data.nextSalaryAt);
  const [after, setAfter] = useState(0);
  const [days, setDays] = useState(1);
  const [note, setNote] = useState('');
  const keyOf = (ahead: number) => civilDateKey(new Date(first.getTime() + ahead * DAY), RIYADH);
  const send = async () => {
    const body = { fromDay: keyOf(after), days, note: note.trim() };
    const done = await act.run(
      `leave:${data.id}:${JSON.stringify(body)}`,
      (options) => api('requestLeave', { params: { id: data.id }, body }, options),
      {
        touch: ['career'],
        done: (leave) => (leave.status === 'approved' ? t.work.leaveApproved : t.work.leaveSent),
        inline: true,
      },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      testID="leave-sheet"
      title={t.work.requestLeave}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={{ label: t.work.requestLeave, onPress: () => void send() }}
    >
      <Stepper
        testID="leave-from"
        label={t.work.leaveFrom}
        value={after}
        min={0}
        max={AHEAD}
        format={(value) => dayName(keyOf(value), now)}
        onChange={setAfter}
      />
      <Stepper
        testID="leave-days"
        label={t.work.leaveDays}
        value={days}
        max={data.file.leave.balance}
        onChange={setDays}
      />
      <Field
        testID="leave-note"
        label={t.work.leaveNote}
        hint={t.work.leaveNoteHint}
        value={note}
        onChangeText={setNote}
        maxLength={200}
      />
      <Txt v="label" c="inkSoft">
        {data.byPlayer ? t.work.leaveAnswer : t.work.leaveDirect}
      </Txt>
    </ActionSheet>
  );
}

/* ---------- التقييم ---------- */

function Reviews({ data }: { readonly data: Details }) {
  const [objecting, setObjecting] = useState<WorkReviewDto | null>(null);
  const { reviews } = data.file;
  if (reviews.length === 0) {
    return <Empty icon="star" title={t.work.noReviews} body={t.work.noReviewsBody} />;
  }
  return (
    <>
      <Card>
        {reviews.map((review, index) => (
          <ReviewItem
            key={review.id}
            review={review}
            mine
            last={index === reviews.length - 1}
            action={
              review.canObject ? (
                <Button
                  testID="object-review"
                  kind="quiet"
                  label={t.work.object}
                  onPress={() => setObjecting(review)}
                />
              ) : null
            }
          />
        ))}
      </Card>
      {objecting === null ? null : (
        <NoteSheet
          title={t.work.object}
          label={t.work.objectHint}
          max={200}
          onClose={() => setObjecting(null)}
          onSend={(act, note) =>
            act.run(
              `object-review:${objecting.id}`,
              () => api('objectReview', { params: { id: objecting.id }, body: { note } }),
              { touch: ['career'], done: t.work.objected, inline: true },
            )
          }
        >
          <Txt c="inkSoft">{t.work.objectReview}</Txt>
        </NoteSheet>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.xl, paddingTop: space.sm },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap' },
  names: { flex: 1, minWidth: 150 },
  offer: { gap: 10, paddingVertical: 15 },
});
