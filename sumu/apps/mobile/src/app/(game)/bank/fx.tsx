import type { BankAccountDto, FxQuoteDto, FxRateDto } from '@sumu/contracts';
import { colors, space } from '@sumu/ui';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { PriceLine } from '../../../features/charts.tsx';
import { MoneyField, useAmount } from '../../../features/MoneyField.tsx';
import { Change } from '../../../features/pictures.tsx';
import { useAct } from '../../../features/useAct.ts';
import { api } from '../../../lib/api.ts';
import { useServerNow } from '../../../lib/clock.ts';
import { bps, countdown, ltr, money } from '../../../lib/format.ts';
import { useAccounts, useRead } from '../../../lib/queries.ts';
import { isPast } from '../../../lib/time-left.ts';
import { t } from '../../../strings/index.ts';
import { ActionSheet } from '../../../ui/ActionSheet.tsx';
import { Button } from '../../../ui/Button.tsx';
import { useLayout } from '../../../ui/layout.ts';
import { Load } from '../../../ui/Load.tsx';
import { Notice } from '../../../ui/Notice.tsx';
import { Options } from '../../../ui/Options.tsx';
import { Card, Detail, Section } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Segments } from '../../../ui/Segments.tsx';
import { Empty } from '../../../ui/States.tsx';
import { Txt } from '../../../ui/Txt.tsx';

const rateText = (ppm: string, digits = 4) => ltr((Number(ppm) / 1_000_000).toFixed(digits));

/** أسعار الصرف اليوم وتاريخها، والتحويل بين حسابات اللاعب بسعر ثابت لثوانٍ. */
export default function Fx() {
  const query = useRead('fxRates', {}, { every: 60_000 });
  const accounts = useAccounts();
  return (
    <Screen
      testID="fx"
      title={t.fx.title}
      fallback="/bank"
      background={colors.bankPaper}
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
    >
      <Load query={query}>
        {(data) => (
          <View style={styles.body}>
            <Rates rates={data.rates.filter(({ currency }) => currency !== 'SAR')} />
            <Load query={accounts}>
              {(list) => (
                <Convert
                  accounts={list.accounts.filter(({ status }) => status === 'open')}
                  spreadBps={data.spreadBps}
                />
              )}
            </Load>
            <Txt v="label" c="inkSoft">
              {t.fx.auto(bps(data.autoBps))}
            </Txt>
          </View>
        )}
      </Load>
    </Screen>
  );
}

function Rates({ rates }: { readonly rates: readonly FxRateDto[] }) {
  const { width, margin } = useLayout();
  const [currency, setCurrency] = useState(rates[0]?.currency ?? 'AED');
  const rate = rates.find((item) => item.currency === currency);
  if (rate === undefined) return null;
  return (
    <Section title={t.fx.rates}>
      <Segments
        label={t.fx.rates}
        value={currency}
        onChange={setCurrency}
        options={rates.map((item) => ({ value: item.currency, label: item.name }))}
      />
      <Card>
        <Detail label={t.fx.per(rate.name)}>
          <View style={styles.rate}>
            <Change bps={rate.changeBps} />
            <Txt w="bold" c="inkStrong">
              {`${rateText(rate.ratePpm)} ${t.fx.names.SAR}`}
            </Txt>
          </View>
        </Detail>
        <View style={styles.chart}>
          <PriceLine
            points={rate.history.map(({ ratePpm }) => Number(ratePpm))}
            width={width - margin * 2 - 34}
            height={96}
            label={`${t.fx.per(rate.name)}، ${t.fx.history}`}
          />
          <Txt v="caption" c="inkSoft">
            {t.fx.history}
          </Txt>
        </View>
      </Card>
    </Section>
  );
}

function Convert({
  accounts,
  spreadBps,
}: {
  readonly accounts: readonly BankAccountDto[];
  readonly spreadBps: number;
}) {
  const router = useRouter();
  const act = useAct();
  const [fromId, setFrom] = useState(
    (accounts.find(({ primary }) => primary) ?? accounts[0])?.id ?? '',
  );
  const from = accounts.find(({ id }) => id === fromId);
  const targets = accounts.filter(({ currency }) => currency !== from?.currency);
  const [toId, setTo] = useState<string | null>(null);
  const to = targets.find(({ id }) => id === toId) ?? targets[0];
  const input = useAmount(from?.currency ?? 'SAR');
  const [quote, setQuote] = useState<FxQuoteDto | null>(null);
  if (from === undefined || new Set(accounts.map(({ currency }) => currency)).size < 2) {
    return (
      <Section title={t.fx.convert}>
        <Empty
          icon="globe"
          title={t.fx.needAccount}
          body={t.fx.needAccountBody}
          action={{ label: t.fx.openAccount, onPress: () => router.push('/bank/new-account') }}
        />
      </Section>
    );
  }
  const over = input.minor !== null && input.minor > BigInt(from.availableMinor);
  const ask = async () => {
    if (input.minor === null || to === undefined) return;
    const body = {
      fromAccountId: from.id,
      toAccountId: to.id,
      amountMinor: input.minor.toString(),
    };
    const result = await act.run(`fx:${JSON.stringify(body)}`, () => api('quoteFx', { body }));
    if (result !== undefined) setQuote(result);
  };
  return (
    <Section title={t.fx.convert}>
      <Txt v="label" w="semibold">
        {t.fx.from}
      </Txt>
      <Options
        label={t.fx.from}
        testID="fx-from"
        value={fromId}
        onChange={(next) => {
          setFrom(next);
          setTo(null);
        }}
        options={accounts.map((account) => ({
          value: account.id,
          label: account.name,
          side: money(account.availableMinor, account.currency),
        }))}
      />
      <Txt v="label" w="semibold">
        {t.fx.to}
      </Txt>
      <Options
        label={t.fx.to}
        testID="fx-to"
        value={to?.id ?? null}
        onChange={setTo}
        options={targets.map((account) => ({
          value: account.id,
          label: account.name,
          hint: t.fx.names[account.currency],
        }))}
      />
      <MoneyField
        testID="fx-amount"
        label={t.fx.amount}
        input={input}
        hint={t.fx.available(money(from.availableMinor, from.currency))}
        problem={over ? t.fx.available(money(from.availableMinor, from.currency)) : null}
      />
      <Button
        testID="fx-quote"
        label={t.fx.getPrice}
        busy={act.busy !== null}
        disabled={input.minor === null || over || to === undefined}
        onPress={() => void ask()}
      />
      {quote === null ? null : (
        <QuoteSheet
          quote={quote}
          spreadBps={spreadBps}
          onClose={() => setQuote(null)}
          onRenew={() => {
            setQuote(null);
            void ask();
          }}
        />
      )}
    </Section>
  );
}

function QuoteSheet({
  quote,
  spreadBps,
  onClose,
  onRenew,
}: {
  readonly quote: FxQuoteDto;
  readonly spreadBps: number;
  readonly onClose: () => void;
  readonly onRenew: () => void;
}) {
  const act = useAct();
  const now = useServerNow(1_000);
  const expired = isPast(quote.expiresAt, now);
  const confirm = async () => {
    const done = await act.run(
      `fx-confirm:${quote.id}`,
      (options) => api('confirmFx', { params: { id: quote.id } }, options),
      { touch: ['balance'], done: t.fx.done, inline: true },
    );
    if (done !== undefined) onClose();
  };
  return (
    <ActionSheet
      open
      testID="fx-sheet"
      title={t.fx.convert}
      onClose={onClose}
      busy={act.busy !== null}
      error={act.error}
      action={
        expired
          ? { label: t.fx.getPrice, onPress: onRenew }
          : {
              label: t.fx.confirm(money(quote.from.amountMinor, quote.from.currency)),
              onPress: () => void confirm(),
            }
      }
    >
      <Card>
        <Detail label={t.fx.youPay} value={money(quote.from.amountMinor, quote.from.currency)} />
        <Detail label={t.fx.youGet} value={money(quote.to.amountMinor, quote.to.currency)} strong />
        <Detail label={t.fx.rate} value={rateText(quote.ratePpm)} latin />
        <Detail label={t.fx.margin} value={bps(spreadBps)} last />
      </Card>
      {expired ? (
        <Notice tone="warning" text={t.fx.expired} />
      ) : (
        <Notice icon="clock" text={t.fx.held(countdown(quote.expiresAt, now))} />
      )}
    </ActionSheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.xl, paddingTop: space.sm },
  rate: { flexDirection: 'row', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' },
  chart: { gap: 4, paddingVertical: 12 },
});
