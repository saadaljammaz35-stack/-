import { colors, space } from '@sumu/ui';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { maskedNo } from '../../../../features/BalanceCards.tsx';
import { entryIcon, entryTitle } from '../../../../features/entries.ts';
import { useHidden } from '../../../../features/phone.ts';
import { Reference } from '../../../../features/Reference.tsx';
import { fullDate } from '../../../../lib/format.ts';
import { useEntry } from '../../../../lib/queries.ts';
import { t } from '../../../../strings/index.ts';
import { Button } from '../../../../ui/Button.tsx';
import { Icon } from '../../../../ui/Icon.tsx';
import { Money } from '../../../../ui/Money.tsx';
import { Card, Detail } from '../../../../ui/Rows.tsx';
import { Screen } from '../../../../ui/Screen.tsx';
import { LoadError, Loading } from '../../../../ui/States.tsx';
import { Txt } from '../../../../ui/Txt.tsx';

export default function TransactionDetails() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const query = useEntry(id);
  const hidden = useHidden();
  const entry = query.data;

  if (entry === undefined) {
    return (
      <Screen title={t.statement.detailsTitle} fallback="/bank/transactions">
        {query.isError ? (
          <LoadError error={query.error} onRetry={() => void query.refetch()} />
        ) : (
          <Loading />
        )}
      </Screen>
    );
  }

  const { account, counterparty, transferId } = entry;
  const incoming = !entry.amountMinor.startsWith('-');
  return (
    <Screen
      testID="transaction-details"
      title={t.statement.detailsTitle}
      fallback="/bank/transactions"
      footer={
        transferId === null ? null : (
          <Button
            kind="secondary"
            label={t.statement.openReceipt}
            onPress={() => router.push({ pathname: '/transfers/[id]', params: { id: transferId } })}
          />
        )
      }
    >
      <View style={styles.hero}>
        <View style={styles.circle}>
          <Icon name={entryIcon(entry.kind)} size={30} color={colors.greenDarker} />
        </View>
        <Txt v="heading" w="bold" c="inkStrong" center>
          {entryTitle(entry)}
        </Txt>
        <Money
          testID="entry-amount"
          minor={entry.amountMinor}
          currency={entry.currency}
          sign="always"
          hidden={hidden}
          size={30}
          color={incoming ? colors.positive : colors.inkStrong}
          spokenLabel={t.statement.amount}
        />
      </View>
      <Card>
        <Detail label={t.statement.balanceAfter}>
          <Money
            minor={entry.balanceAfterMinor}
            currency={entry.currency}
            hidden={hidden}
            spokenLabel={t.statement.balanceAfter}
          />
        </Detail>
        {counterparty === null ? null : (
          <Detail
            label={t.statement.counterparty}
            value={`${counterparty.displayName}، ${counterparty.publicNo}`}
          />
        )}
        <Detail
          label={t.statement.account}
          value={`${account.bankName} ${maskedNo(account.last4)}`}
          spoken={`${account.bankName}، ${t.bank.accountEnding(account.last4)}`}
        />
        <Detail label={t.statement.time} value={fullDate(entry.occurredAt)} />
        {entry.reversedByReference === null ? null : (
          <Detail label={t.statement.reversedBy} value={entry.reversedByReference} latin />
        )}
        {entry.reversalOfReference === null ? null : (
          <Detail label={t.statement.reversalOf} value={entry.reversalOfReference} latin />
        )}
        <Reference value={entry.reference} />
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  hero: { alignItems: 'center', gap: space.sm, paddingVertical: space.lg },
  circle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: colors.mintCircle,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
