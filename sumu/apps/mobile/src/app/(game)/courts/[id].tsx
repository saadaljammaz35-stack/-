import type { CaseDetailsDto, CaseRecordDto, CaseVerdictDto } from '@sumu/contracts';
import { space } from '@sumu/ui';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { CASE_TONE, COURT_TOUCH, nextStep } from '../../../features/courts.tsx';
import { MoneyField, useAmount } from '../../../features/MoneyField.tsx';
import { NoteSheet } from '../../../features/NoteSheet.tsx';
import { Reference } from '../../../features/Reference.tsx';
import { useAct } from '../../../features/useAct.ts';
import { api } from '../../../lib/api.ts';
import { useServerNow } from '../../../lib/clock.ts';
import { days, duration, money, when } from '../../../lib/format.ts';
import { useRead } from '../../../lib/queries.ts';
import { t } from '../../../strings/index.ts';
import { ActionSheet } from '../../../ui/ActionSheet.tsx';
import { Button } from '../../../ui/Button.tsx';
import { ConfirmSheet } from '../../../ui/ConfirmSheet.tsx';
import { Item } from '../../../ui/Item.tsx';
import { Load } from '../../../ui/Load.tsx';
import { Notice } from '../../../ui/Notice.tsx';
import { Card, Detail, Section } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Segments } from '../../../ui/Segments.tsx';
import { Tag, Tags } from '../../../ui/Tag.tsx';
import { Txt } from '../../../ui/Txt.tsx';

type Open = 'reply' | 'evidence' | 'settle' | 'accept' | 'appeal' | 'withdraw' | null;

/** ملف القضية لطرفيها: الدعوى والرد والأدلة والأحكام، والإجراء المتاح في هذه المرحلة. */
export default function CourtCase() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const query = useRead('courtCase', { params: { id } }, { every: 30_000 });
  return (
    <Screen
      testID="court-case"
      title={query.data?.claimName ?? t.courts.title}
      fallback="/courts"
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
    >
      <Load query={query}>{(item) => <Page item={item} />}</Load>
    </Screen>
  );
}

function Page({ item }: { readonly item: CaseDetailsDto }) {
  const act = useAct();
  const now = useServerNow();
  const [open, setOpen] = useState<Open>(null);
  const close = () => setOpen(null);
  const show = (minor: string) => money(minor, item.currency);
  const params = { id: item.id };
  const { can } = item;
  const step = nextStep(item, now);
  const left = (BigInt(item.awardMinor ?? '0') - BigInt(item.paidMinor)).toString();
  return (
    <View style={styles.body}>
      <View style={styles.head}>
        <Txt v="heading" w="bold" c="inkStrong">
          {item.title}
        </Txt>
        <Tags>
          <Tag text={t.courts.status[item.status]} tone={CASE_TONE[item.status]} />
          <Tag text={item.courtName} tone="gray" icon="scales" />
          <Tag text={t.courts.asSide[item.side]} tone="gray" />
          {item.companyId === null ? null : <Tag text={t.courts.asCompany} tone="gold" />}
        </Tags>
      </View>
      {step === null ? null : <Notice icon="clock" text={step} />}
      {item.closeReason === null ? null : <Notice text={item.closeReason} />}
      <Card>
        <Detail label={t.courts.plaintiff} value={item.plaintiff} />
        <Detail label={t.courts.defendant} value={item.defendant} />
        <Detail label={t.courts.asked} value={show(item.askedMinor)} strong />
        {item.awardMinor === null ? null : (
          <>
            <Detail label={t.courts.award} value={show(item.awardMinor)} strong />
            <Detail label={t.courts.paid} value={show(item.paidMinor)} />
          </>
        )}
        <Reference value={item.reference} />
      </Card>
      {item.settlement === null ? null : <Settlement item={item} />}
      {[...item.verdicts].reverse().map((verdict) => (
        <Verdict key={verdict.level} item={item} verdict={verdict} />
      ))}
      <View style={styles.actions}>
        {can.reply ? (
          <Button testID="reply-case" label={t.courts.reply} onPress={() => setOpen('reply')} />
        ) : null}
        {can.pay && left !== '0' ? (
          <Button
            testID="pay-verdict"
            label={t.courts.pay(show(left))}
            busy={act.busy === `pay:${left}`}
            onPress={() =>
              void act.run(
                `pay:${left}`,
                (options) => api('payVerdict', { params, body: { amountMinor: left } }, options),
                { touch: COURT_TOUCH, done: t.courts.paidDone },
              )
            }
          />
        ) : null}
        {can.settle ? (
          <Button
            testID="settle-case"
            kind="secondary"
            label={t.courts.settle}
            onPress={() => setOpen('settle')}
          />
        ) : null}
        {can.accept ? (
          <Button
            testID="accept-verdict"
            kind="secondary"
            label={t.courts.accept}
            onPress={() => setOpen('accept')}
          />
        ) : null}
        {can.appeal ? (
          <Button
            testID="appeal-verdict"
            kind="secondary"
            label={t.courts.appeal}
            onPress={() => setOpen('appeal')}
          />
        ) : null}
      </View>
      <Section title={t.courts.statementOf}>
        <Txt>{item.statement}</Txt>
        <Txt v="label" c="inkSoft">
          {`${t.courts.asks}: ${item.asks}`}
        </Txt>
      </Section>
      {item.reply === null && !item.admitted ? null : (
        <Section title={t.courts.replyOf}>
          {item.admitted ? (
            <Tags>
              <Tag text={t.courts.admitted} tone="gold" />
            </Tags>
          ) : null}
          {item.reply === null ? null : <Txt>{item.reply}</Txt>}
        </Section>
      )}
      {item.appealNote === null ? null : (
        <Section title={t.courts.appealNote}>
          <Txt>{item.appealNote}</Txt>
        </Section>
      )}
      <Section title={t.courts.evidence}>
        {item.evidence.length === 0 ? (
          <Txt c="inkSoft">{t.courts.noEvidence}</Txt>
        ) : (
          <Card>
            {item.evidence.map((proof, index) => (
              <Item
                key={proof.id}
                testID={`evidence-${proof.kind}`}
                icon="receipt"
                tone={proof.side === 'court' ? 'green' : 'gray'}
                title={proof.title}
                subtitle={`${t.courts.evidenceBy[proof.side]}، ${when(proof.at, now)}`}
                last={index === item.evidence.length - 1}
              >
                <Txt v="label" c="inkSoft">
                  {proof.detail}
                </Txt>
              </Item>
            ))}
          </Card>
        )}
        {can.evidence ? (
          <Button
            testID="add-evidence"
            kind="secondary"
            icon="plus"
            label={t.courts.addEvidence}
            onPress={() => setOpen('evidence')}
          />
        ) : null}
      </Section>
      <Section title={t.courts.timeline}>
        <Card>
          {item.timeline.map((event, index) => (
            <Detail
              key={`${event.at}-${index}`}
              label={event.body}
              value={when(event.at, now)}
              last={index === item.timeline.length - 1}
            />
          ))}
        </Card>
      </Section>
      {can.withdraw ? (
        <Button
          testID="withdraw-case"
          kind="quiet"
          label={t.courts.withdraw}
          onPress={() => setOpen('withdraw')}
        />
      ) : null}

      {open === 'reply' ? <ReplySheet item={item} onClose={close} /> : null}
      {open === 'evidence' ? <EvidenceSheet item={item} onClose={close} /> : null}
      {open === 'settle' ? <SettleSheet item={item} onClose={close} /> : null}
      {open === 'appeal' ? (
        <NoteSheet
          title={t.courts.appeal}
          label={t.courts.appealNote}
          hint={t.courts.appealHint}
          min={10}
          onClose={close}
          onSend={(work, note) =>
            work.run(
              `appeal-verdict:${item.id}`,
              (options) => api('appealVerdict', { params, body: { note } }, options),
              { touch: COURT_TOUCH, done: t.courts.appealed, inline: true },
            )
          }
        />
      ) : null}
      <ConfirmSheet
        open={open === 'accept'}
        title={t.courts.acceptTitle}
        body={t.courts.acceptBody}
        action={t.courts.accept}
        onConfirm={async () => {
          await act.run(
            `accept-verdict:${item.id}`,
            (options) => api('acceptVerdict', { params }, options),
            { touch: COURT_TOUCH, done: t.courts.accepted },
          );
          close();
        }}
        onClose={close}
      />
      <ConfirmSheet
        open={open === 'withdraw'}
        danger
        title={t.courts.withdrawTitle}
        body={t.courts.withdrawBody}
        action={t.courts.withdraw}
        onConfirm={async () => {
          await act.run(
            `withdraw-case:${item.id}`,
            (options) => api('withdrawCase', { params }, options),
            { touch: COURT_TOUCH, done: t.courts.withdrawn },
          );
          close();
        }}
        onClose={close}
      />
    </View>
  );
}

function Verdict({
  item,
  verdict,
}: {
  readonly item: CaseDetailsDto;
  readonly verdict: CaseVerdictDto;
}) {
  const now = useServerNow();
  const { penalty } = verdict;
  return (
    <Section title={t.courts.verdict(verdict.courtName)}>
      <Card tone={verdict.level === item.verdicts.length ? 'mint' : 'plain'}>
        <Detail label={t.courts.outcome[verdict.outcome]} value={when(verdict.at, now)} />
        <Detail
          testID={`verdict-${verdict.level}`}
          label={t.courts.award}
          value={money(verdict.awardMinor, item.currency)}
          strong
          last={penalty === null && item.payBy === null}
        />
        {penalty === null ? null : (
          <>
            <Detail label={t.courts.fine} value={money(penalty.fineMinor, item.currency)} strong />
            {penalty.tradeBanDays === 0 ? null : (
              <Detail label={t.courts.tradeBan} value={days(penalty.tradeBanDays)} />
            )}
            {penalty.custodyHours === 0 ? null : (
              <Detail
                label={t.courts.custody}
                value={duration(penalty.custodyHours * 3_600)}
                last={item.payBy === null}
              />
            )}
          </>
        )}
        {item.payBy === null ? null : <Detail label={t.courts.payBy(when(item.payBy, now))} last />}
      </Card>
      <Txt v="label" w="semibold">
        {t.courts.reasons}
      </Txt>
      {verdict.reasons.map((reason, index) => (
        <Txt key={reason} v="label" c="inkSoft">
          {`${index + 1}. ${reason}`}
        </Txt>
      ))}
    </Section>
  );
}

function Settlement({ item }: { readonly item: CaseDetailsDto }) {
  const act = useAct();
  const offer = item.settlement;
  if (offer === null) return null;
  const answer = (accept: boolean) => {
    const body = { accept, amountMinor: offer.amountMinor };
    return act.run(
      `settlement:${offer.id}:${accept}`,
      (options) =>
        api('answerSettlement', { params: { id: item.id, settlementId: offer.id }, body }, options),
      {
        touch: COURT_TOUCH,
        done: accept ? t.courts.settlementAccepted : t.courts.settlementDeclined,
      },
    );
  };
  return (
    <Section title={t.courts.settlement}>
      <Item
        boxed
        testID="settlement"
        icon="signature"
        tone="gold"
        title={t.courts.settlementBy[offer.by]}
        subtitle={offer.note}
        minor={offer.amountMinor}
        currency={item.currency}
      >
        <Tags>
          <Tag
            text={t.courts.settlementStatus[offer.status]}
            tone={offer.status === 'accepted' ? 'mint' : offer.status === 'open' ? 'gold' : 'gray'}
          />
        </Tags>
        {item.can.answerSettlement ? (
          <View style={styles.actions}>
            <Button
              testID="accept-settlement"
              label={t.courts.acceptSettlement(money(offer.amountMinor, item.currency))}
              busy={act.busy === `settlement:${offer.id}:true`}
              onPress={() => void answer(true)}
            />
            <Button
              testID="decline-settlement"
              kind="quiet"
              label={t.courts.declineSettlement}
              busy={act.busy === `settlement:${offer.id}:false`}
              onPress={() => void answer(false)}
            />
          </View>
        ) : null}
      </Item>
    </Section>
  );
}

interface SheetProps {
  readonly item: CaseDetailsDto;
  readonly onClose: () => void;
}

function ReplySheet({ item, onClose }: SheetProps) {
  const [admit, setAdmit] = useState<'no' | 'yes'>('no');
  return (
    <NoteSheet
      title={t.courts.reply}
      label={t.courts.replyNote}
      hint={t.courts.replyHint}
      action={admit === 'yes' ? t.courts.admit : t.courts.reply}
      min={10}
      onClose={onClose}
      onSend={(act, note) => {
        const body = { admit: admit === 'yes', note };
        return act.run(
          `reply:${item.id}:${admit}`,
          (options) => api('replyCase', { params: { id: item.id }, body }, options),
          { touch: COURT_TOUCH, done: t.courts.replySent, inline: true },
        );
      }}
    >
      <Segments<'no' | 'yes'>
        label={t.courts.reply}
        value={admit}
        onChange={setAdmit}
        options={[
          { value: 'no', label: t.courts.object },
          { value: 'yes', label: t.courts.admit },
        ]}
      />
    </NoteSheet>
  );
}

function SettleSheet({ item, onClose }: SheetProps) {
  const amount = useAmount(item.currency, BigInt(item.awardMinor ?? item.askedMinor));
  return (
    <NoteSheet
      title={t.courts.settle}
      label={t.courts.settleNote}
      hint={t.courts.settleHint}
      min={10}
      onClose={onClose}
      onSend={(act, note) => {
        if (amount.minor === null) return Promise.resolve(undefined);
        const body = { amountMinor: amount.minor.toString(), note };
        return act.run(
          `settle:${item.id}:${JSON.stringify(body)}`,
          (options) => api('offerSettlement', { params: { id: item.id }, body }, options),
          { touch: COURT_TOUCH, done: t.courts.settleSent, inline: true },
        );
      }}
    >
      <MoneyField testID="settle-amount" label={t.courts.settleAmount} input={amount} />
    </NoteSheet>
  );
}

function EvidenceSheet({ item, onClose }: SheetProps) {
  const act = useAct();
  const now = useServerNow();
  const query = useRead('caseRecords', { params: { id: item.id } });
  const add = async (record: CaseRecordDto) => {
    const body = { kind: record.kind, refId: record.id };
    const done = await act.run(
      `evidence:${item.id}:${record.id}`,
      (options) => api('addEvidence', { params: { id: item.id }, body }, options),
      { touch: COURT_TOUCH, done: t.courts.evidenceAdded, inline: true },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      testID="evidence-sheet"
      title={t.courts.addEvidence}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
    >
      <Load query={query}>
        {({ items }) =>
          items.length === 0 ? (
            <Txt c="inkSoft">{t.courts.noRecords}</Txt>
          ) : (
            <Card>
              {items.map((record, index) => (
                <Item
                  key={record.id}
                  testID={`record-${index}`}
                  icon="receipt"
                  title={record.title}
                  subtitle={`${record.detail}، ${when(record.at, now)}`}
                  onPress={() => void add(record)}
                  last={index === items.length - 1}
                />
              ))}
            </Card>
          )
        }
      </Load>
    </ActionSheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.lg, paddingTop: space.sm },
  head: { gap: space.sm },
  actions: { gap: space.sm },
});
