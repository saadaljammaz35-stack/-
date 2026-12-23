import type { BankAccountDto } from '@sumu/contracts';
import { colors, space } from '@sumu/ui';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { MoneyField, useAmount } from '../../../features/MoneyField.tsx';
import { useAct } from '../../../features/useAct.ts';
import { api } from '../../../lib/api.ts';
import { money } from '../../../lib/format.ts';
import { useAccounts } from '../../../lib/queries.ts';
import { t } from '../../../strings/index.ts';
import { Button } from '../../../ui/Button.tsx';
import { Load } from '../../../ui/Load.tsx';
import { Options } from '../../../ui/Options.tsx';
import { Section } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Empty } from '../../../ui/States.tsx';

/** نقل بين حسابات اللاعب نفسه بالعملة نفسها. ما يُحسب دخلاً ولا مصروفاً. */
export default function MoveScreen() {
  const { from } = useLocalSearchParams<{ from?: string }>();
  const query = useAccounts();
  return (
    <Screen
      testID="move"
      title={t.extraAccount.move}
      fallback="/bank/accounts"
      background={colors.bankPaper}
    >
      <Load query={query}>
        {({ accounts }) => (
          <Move accounts={accounts.filter(({ status }) => status === 'open')} from={from} />
        )}
      </Load>
    </Screen>
  );
}

function Move({
  accounts,
  from,
}: {
  readonly accounts: readonly BankAccountDto[];
  readonly from: string | undefined;
}) {
  const router = useRouter();
  const act = useAct();
  const [sourceId, setSource] = useState(from ?? accounts[0]?.id ?? '');
  const [targetId, setTarget] = useState<string | null>(null);
  const source = accounts.find(({ id }) => id === sourceId);
  const targets = accounts.filter(
    ({ id, currency }) => id !== sourceId && currency === source?.currency,
  );
  const target = targets.find(({ id }) => id === targetId);
  const input = useAmount(source?.currency ?? 'SAR');
  if (source === undefined || accounts.length < 2) {
    return (
      <Empty
        icon="wallet"
        title={t.extraAccount.needTwo}
        action={{ label: t.extraAccount.title, onPress: () => router.replace('/bank/new-account') }}
      />
    );
  }
  const { minor } = input;
  const available = BigInt(source.availableMinor);
  const over = minor !== null && minor > available;
  const move = async () => {
    if (minor === null || target === undefined) return;
    const body = {
      fromAccountId: source.id,
      toAccountId: target.id,
      amountMinor: minor.toString(),
    };
    const done = await act.run(
      `move:${JSON.stringify(body)}`,
      (options) => api('moveMoney', { body }, options),
      { touch: ['balance'], done: t.extraAccount.moved },
    );
    if (done !== undefined) router.dismissTo('/bank/accounts');
  };
  const row = (account: BankAccountDto) => ({
    value: account.id,
    label: account.name,
    hint: t.bank.accountEnding(account.last4),
    side: money(account.availableMinor, account.currency),
  });
  return (
    <View style={styles.body}>
      <Section title={t.transfer.from}>
        <Options
          testID="from"
          label={t.transfer.from}
          value={sourceId}
          onChange={(id) => {
            setSource(id);
            setTarget(null);
          }}
          options={accounts.map(row)}
        />
      </Section>
      <Section title={t.extraAccount.moveTo}>
        {targets.length === 0 ? (
          <Empty icon="wallet" title={t.extraAccount.needTwo} />
        ) : (
          <Options
            testID="to"
            label={t.extraAccount.moveTo}
            value={targetId}
            onChange={setTarget}
            options={targets.map(row)}
          />
        )}
      </Section>
      <MoneyField
        testID="move-amount"
        label={t.savings.amount}
        input={input}
        problem={
          over ? t.transfer.problems.funds(money(source.availableMinor, source.currency)) : null
        }
      />
      <Button
        testID="confirm-move"
        label={t.extraAccount.moveAction}
        disabled={minor === null || over || target === undefined}
        busy={act.busy !== null}
        onPress={() => void move()}
      />
    </View>
  );
}

const styles = StyleSheet.create({ body: { gap: space.xl, paddingTop: space.sm } });
