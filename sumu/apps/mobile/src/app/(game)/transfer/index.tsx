import type { BeneficiaryDto } from '@sumu/contracts';
import { formatMinor, parseAmountInput } from '@sumu/economy';
import { colors, space } from '@sumu/ui';
import { useRouter } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { AccountSheet } from '../../../features/AccountSheet.tsx';
import { useSelectedAccount } from '../../../features/account.ts';
import {
  amountProblem,
  PRESETS,
  type QuoteState,
  tidyAmount,
  useQuote,
} from '../../../features/amount.ts';
import { AmountField } from '../../../features/AmountField.tsx';
import { SourceStrip, useCardWidth } from '../../../features/BalanceCards.tsx';
import { beneficiaryName } from '../../../features/names.ts';
import { SendMoneySheet } from '../../../features/payments.tsx';
import { useHidden } from '../../../features/phone.ts';
import { PlayerSearch } from '../../../features/PlayerSearch.tsx';
import { connection } from '../../../lib/connection.ts';
import { money } from '../../../lib/format.ts';
import { useBeneficiaries, useHome } from '../../../lib/queries.ts';
import { useStore } from '../../../lib/store.ts';
import { draft as draftStore, editDraft, reviewed } from '../../../lib/transfer.ts';
import { t } from '../../../strings/index.ts';
import { LetterCircle } from '../../../ui/Avatar.tsx';
import { Button } from '../../../ui/Button.tsx';
import { IconButton } from '../../../ui/IconButton.tsx';
import { useLayout } from '../../../ui/layout.ts';
import { Money } from '../../../ui/Money.tsx';
import { Notice } from '../../../ui/Notice.tsx';
import { Press } from '../../../ui/Press.tsx';
import { Card, NavRow, Section } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { LoadError, Skeleton } from '../../../ui/States.tsx';
import { Txt } from '../../../ui/Txt.tsx';

export default function TransferScreen() {
  const router = useRouter();
  const demo = useHome().data?.world.kind === 'demo';
  const { accounts, account, query: accountsQuery, choose } = useSelectedAccount();
  const beneficiaries = useBeneficiaries();
  const hidden = useHidden();
  const online = useStore(connection, (state) => state.online);
  const draft = useStore(draftStore);
  const { margin } = useLayout();
  const stripWidth = useCardWidth(Math.round(margin * 0.55));
  const [choosing, setChoosing] = useState(false);
  const [paying, setPaying] = useState(false);
  const [showProblem, setShowProblem] = useState(false);

  const currency = account?.currency ?? 'SAR';
  const people = useMemo(() => beneficiaries.data?.beneficiaries ?? [], [beneficiaries.data]);
  const selected = people.find(({ id }) => id === draft.beneficiaryId);
  const parsed = useMemo(() => parseAmountInput(draft.amount, currency), [draft.amount, currency]);

  // عالم العرض يفتح على فهد كما في التصميم المعتمد. اللاعب الحقيقي يختار بنفسه.
  const preselected = useRef(false);
  useEffect(() => {
    if (!demo || preselected.current || people.length === 0) return;
    preselected.current = true;
    if (draftStore.get().beneficiaryId === null) editDraft({ beneficiaryId: people[0]!.id });
  }, [demo, people]);

  const { state: quote, retry } = useQuote({
    fromAccountId: account?.status === 'open' ? account.id : undefined,
    beneficiaryId: selected?.available === true ? selected.id : null,
    minor: parsed.ok ? parsed.minor : null,
    currency,
    balanceMinor: account?.availableMinor,
  });

  // رجوع الاتصال يعيد حساب العرض بلا تدخل من اللاعب.
  const stalled = useRef(false);
  stalled.current = quote.status === 'refused' && quote.field === 'connection';
  useEffect(() => {
    if (online && stalled.current) retry();
  }, [online, retry]);

  const typed = amountProblem(parsed);
  const amountError =
    quote.status === 'refused' && quote.field === 'amount'
      ? quote.message
      : (typed ?? (showProblem && draft.amount === '' ? t.transfer.problems.amount : null));
  const recipientError =
    selected !== undefined && !selected.available
      ? t.transfer.problems.recipient
      : quote.status === 'refused' && quote.field === 'beneficiary'
        ? quote.message
        : null;
  const ready = quote.status === 'ready' && online;
  const reason = ready
    ? null
    : !online
      ? t.transfer.problems.offline
      : account !== undefined && account.status !== 'open'
        ? t.transfer.problems.account
        : selected === undefined
          ? t.transfer.problems.beneficiary
          : (recipientError ??
            amountError ??
            (draft.amount === ''
              ? t.transfer.problems.amount
              : quote.status === 'refused'
                ? quote.message
                : null));

  const review = () => {
    if (quote.status !== 'ready' || account === undefined) return;
    // نثبّت الحساب مع العرض، فتجديده بعد انتهائه يكون من نفس الحساب.
    editDraft({ fromAccountId: account.id });
    reviewed.set(quote.quote);
    router.push('/transfer/review');
  };

  return (
    <Screen
      testID="transfer"
      title={t.transfer.title}
      fallback="/bank"
      background={colors.bankPaper}
      style={styles.flush}
      action={
        <IconButton
          icon="history"
          label={t.transfer.history}
          onPress={() => router.push('/transfer/history')}
          testID="open-history"
        />
      }
      footer={
        <>
          {reason === null ? null : (
            <Txt testID="transfer-reason" v="label" c="inkSoft" center>
              {reason}
            </Txt>
          )}
          <Button
            testID="review-transfer"
            label={t.transfer.review}
            disabled={!ready}
            busy={quote.status === 'loading'}
            hint={reason ?? undefined}
            onPress={review}
          />
        </>
      }
    >
      <View style={styles.strip}>
        {account === undefined ? (
          accountsQuery.isError ? (
            <LoadError error={accountsQuery.error} onRetry={() => void accountsQuery.refetch()} />
          ) : (
            <Skeleton width={stripWidth} height={stripWidth * 0.318} round={18} />
          )
        ) : (
          <SourceStrip
            account={account}
            hidden={hidden}
            width={stripWidth}
            {...(accounts.length > 1 ? { onChoose: () => setChoosing(true) } : {})}
          />
        )}
      </View>

      <View style={[styles.content, { paddingHorizontal: margin }]}>
        <Section
          title={t.transfer.beneficiary}
          action={{
            label: t.transfer.add,
            icon: 'plus',
            onPress: () => router.push({ pathname: '/transfer/add', params: { from: 'transfer' } }),
          }}
        />
      </View>
      {beneficiaries.data === undefined ? (
        beneficiaries.isError ? (
          <LoadError error={beneficiaries.error} onRetry={() => void beneficiaries.refetch()} />
        ) : (
          <View style={[styles.content, { paddingHorizontal: margin }]}>
            <Skeleton height={104} />
          </View>
        )
      ) : (
        <People
          people={people}
          selectedId={selected?.id ?? null}
          onSelect={(beneficiaryId) => editDraft({ beneficiaryId })}
        />
      )}
      {recipientError === null ? null : (
        <View style={{ paddingHorizontal: margin, paddingTop: space.sm }}>
          <Notice tone="warning" text={recipientError} testID="recipient-problem" />
        </View>
      )}

      <View style={[styles.content, { paddingHorizontal: margin }]}>
        <PlayerSearch
          onPick={(player) => {
            if (player.beneficiaryId !== null) editDraft({ beneficiaryId: player.beneficiaryId });
            else
              router.push({
                pathname: '/transfer/add',
                params: { from: 'transfer', publicNo: player.publicNo },
              });
          }}
        />
        <View style={styles.amount}>
          <Txt w="bold" c="inkStrong" accessibilityRole="header" style={styles.heading}>
            {t.transfer.amount}
          </Txt>
          <AmountField
            value={draft.amount}
            currency={currency}
            invalid={amountError !== null}
            hint={amountError}
            onChange={(amount) => {
              setShowProblem(false);
              editDraft({ amount });
            }}
            onBlur={() => {
              setShowProblem(true);
              const tidy = tidyAmount(draftStore.get().amount, currency);
              if (tidy !== draftStore.get().amount) editDraft({ amount: tidy });
            }}
          />
          {amountError === null ? null : (
            <Txt
              testID="amount-problem"
              v="label"
              w="medium"
              c="danger"
              accessibilityLiveRegion="polite"
            >
              {amountError}
            </Txt>
          )}
          {quote.status === 'refused' &&
          quote.availableMinor !== undefined &&
          BigInt(quote.availableMinor) > 0n ? (
            <Button
              kind="quiet"
              label={t.transfer.problems.useAll}
              onPress={() =>
                editDraft({ amount: formatMinor(BigInt(quote.availableMinor ?? '0'), currency) })
              }
            />
          ) : null}
          <Presets
            minor={parsed.ok ? parsed.minor : null}
            onPick={(value) => editDraft({ amount: formatMinor(BigInt(value) * 100n, currency) })}
          />
        </View>
        <Summary quote={quote} hidden={hidden} />
        <Section title={t.pay.others}>
          <Card>
            <NavRow
              testID="open-schedules"
              icon="calendar"
              title={t.pay.schedules}
              subtitle={t.pay.schedulesHint}
              onPress={() => router.push('/transfer/schedules')}
            />
            <NavRow
              testID="open-requests"
              icon="receipt"
              title={t.pay.requests}
              subtitle={t.pay.requestsHint}
              onPress={() => router.push('/transfer/requests')}
            />
            <NavRow
              testID="open-pay-company"
              icon="building"
              title={t.pay.toCompany}
              subtitle={t.pay.toCompanyHint}
              onPress={() => setPaying(true)}
              last
            />
          </Card>
        </Section>
      </View>
      {paying ? <SendMoneySheet onClose={() => setPaying(false)} /> : null}
      <AccountSheet
        open={choosing}
        accounts={accounts}
        selected={account?.id}
        hidden={hidden}
        onSelect={(id) => {
          choose(id);
          editDraft({ fromAccountId: id });
        }}
        onClose={() => setChoosing(false)}
      />
    </Screen>
  );
}

function People({
  people,
  selectedId,
  onSelect,
}: {
  readonly people: readonly BeneficiaryDto[];
  readonly selectedId: string | null;
  readonly onSelect: (id: string) => void;
}) {
  const { width, margin, scale } = useLayout();
  if (people.length === 0) {
    return (
      <View style={{ paddingHorizontal: margin }}>
        <Txt testID="no-beneficiaries" c="inkSoft">
          {t.transfer.noBeneficiaries}
        </Txt>
      </View>
    );
  }
  const circle = 71 * Math.min(1.15, scale);
  const cell = Math.max(82, (width - margin * 2) / 4);
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      accessibilityRole="radiogroup"
      accessibilityLabel={t.transfer.beneficiary}
      contentContainerStyle={{ paddingHorizontal: margin, paddingTop: 8 }}
    >
      {people.map((person) => {
        const active = person.id === selectedId;
        const name = beneficiaryName(person);
        return (
          <Press
            key={person.id}
            testID={`beneficiary-${person.player.publicNo}`}
            accessibilityRole="radio"
            accessibilityState={{ checked: active, selected: active }}
            accessibilityLabel={`${name}، ${t.transfer.playerNo(person.player.publicNo)}${
              person.available ? '' : `، ${t.transfer.unavailable}`
            }`}
            onPress={() => onSelect(person.id)}
            style={{ width: cell, alignItems: 'center', opacity: person.available ? 1 : 0.5 }}
          >
            <LetterCircle
              name={name}
              avatar={person.player.avatar}
              size={circle}
              selected={active}
            />
            <Txt
              w={active ? 'bold' : 'semibold'}
              c="inkStrong"
              center
              numberOfLines={1}
              style={styles.personName}
            >
              {name}
            </Txt>
          </Press>
        );
      })}
    </ScrollView>
  );
}

function Presets({
  minor,
  onPick,
}: {
  readonly minor: bigint | null;
  readonly onPick: (value: number) => void;
}) {
  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={t.transfer.amount}
      style={styles.presets}
    >
      {PRESETS.map((value) => {
        const active = minor === BigInt(value) * 100n;
        return (
          <Press
            key={value}
            testID={`preset-${value}`}
            accessibilityRole="radio"
            accessibilityState={{ checked: active, selected: active }}
            accessibilityLabel={active ? `${value}، ${t.transfer.selected}` : String(value)}
            onPress={() => onPick(value)}
            style={[styles.preset, active && styles.presetOn]}
          >
            <Txt
              w="bold"
              c={active ? 'greenDarker' : 'inkStrong'}
              center
              maxFontSizeMultiplier={1.25}
              style={styles.presetText}
            >
              {value.toLocaleString('en-US')}
            </Txt>
          </Press>
        );
      })}
    </View>
  );
}

/** الأرقام هنا من عرض الخادم فقط. قبل وصوله لا نخمّن رسوماً ولا رصيداً. */
function Summary({ quote, hidden }: { readonly quote: QuoteState; readonly hidden: boolean }) {
  const ready = quote.status === 'ready' ? quote.quote : null;
  const waiting = quote.status === 'loading' ? t.transfer.calculating : '—';
  return (
    <View style={styles.summary} accessibilityLiveRegion="polite" testID="transfer-summary">
      <View style={[styles.summaryRow, styles.summaryLine]}>
        <Txt w="medium">{t.transfer.fee}</Txt>
        <Txt
          testID="fee"
          w="bold"
          c={ready === null ? 'inkFaint' : 'greenLink'}
          style={styles.value}
        >
          {ready === null
            ? waiting
            : BigInt(ready.feeMinor) === 0n
              ? t.transfer.free
              : money(ready.feeMinor, ready.currency, { decimals: 'always' })}
        </Txt>
      </View>
      <View style={styles.summaryRow}>
        <Txt w="medium">{t.transfer.after}</Txt>
        {ready === null ? (
          <Txt w="bold" c="inkFaint" style={styles.value}>
            {waiting}
          </Txt>
        ) : (
          <Money
            testID="balance-after"
            minor={ready.balanceAfterMinor}
            currency={ready.currency}
            hidden={hidden}
            size={18.5}
            currencyWeight="bold"
            color={colors.greenDarker}
            spokenLabel={t.transfer.after}
          />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flush: { paddingHorizontal: 0 },
  strip: { alignItems: 'center' },
  content: { paddingTop: 20, gap: 22 },
  heading: { fontSize: 18.5, lineHeight: 29 },
  personName: { width: '96%', marginTop: 3 },
  amount: { gap: 14 },
  presets: { flexDirection: 'row', gap: 9 },
  preset: {
    flex: 1,
    minHeight: 44,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: colors.fieldBorder,
    backgroundColor: colors.field,
  },
  presetOn: { borderWidth: 2, borderColor: colors.greenDarker, backgroundColor: '#DEF0E3' },
  presetText: { fontSize: 17 },
  summary: { borderRadius: 16, backgroundColor: '#E5F2E7', paddingHorizontal: 16 },
  summaryRow: {
    minHeight: 48,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    alignContent: 'center',
    justifyContent: 'space-between',
    columnGap: 10,
  },
  summaryLine: { borderBottomWidth: 1, borderBottomColor: '#CBE0D0' },
  value: { fontSize: 18 },
});
