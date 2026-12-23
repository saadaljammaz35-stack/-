import { colors, space } from '@sumu/ui';
import { StyleSheet, View } from 'react-native';
import { accountTypeName } from '../../../../features/BalanceCards.tsx';
import { copyText } from '../../../../features/copy.ts';
import { useHidden } from '../../../../features/phone.ts';
import { dateOnly } from '../../../../lib/format.ts';
import { useAccounts } from '../../../../lib/queries.ts';
import { t } from '../../../../strings/index.ts';
import { Icon } from '../../../../ui/Icon.tsx';
import { Money } from '../../../../ui/Money.tsx';
import { Notice } from '../../../../ui/Notice.tsx';
import { Press } from '../../../../ui/Press.tsx';
import { Card, Detail } from '../../../../ui/Rows.tsx';
import { Screen } from '../../../../ui/Screen.tsx';
import { LoadError, Loading } from '../../../../ui/States.tsx';
import { Txt } from '../../../../ui/Txt.tsx';

/** «4826 7913 5502 …» مجموعات من أربعة ليسهل نقله ومطابقته. */
const grouped = (accountNo: string) => accountNo.replace(/(.{4})(?=.)/g, '$1 ');

export default function Accounts() {
  const query = useAccounts();
  const hidden = useHidden();
  return (
    <Screen
      testID="accounts"
      title={t.accounts.title}
      back={false}
      background={colors.bankPaper}
      nav={<View />}
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
    >
      {query.data === undefined ? (
        query.isError ? (
          <LoadError error={query.error} onRetry={() => void query.refetch()} />
        ) : (
          <Loading />
        )
      ) : (
        <View style={styles.list}>
          {query.data.accounts.map((account) => (
            <View key={account.id} style={styles.account}>
              <View style={styles.head}>
                <Txt v="heading" w="bold" c="inkStrong" accessibilityRole="header">
                  {`${accountTypeName(account)}، ${account.bank.name}`}
                </Txt>
                <Txt v="label" c={account.status === 'open' ? 'greenLink' : 'warning'} w="semibold">
                  {account.primary && account.status === 'open'
                    ? t.accounts.primary
                    : t.accounts.status[account.status]}
                </Txt>
              </View>
              <Card>
                <Detail label={t.accounts.available}>
                  <Money
                    testID="account-available"
                    minor={account.availableMinor}
                    currency={account.currency}
                    hidden={hidden}
                    size={20}
                    spokenLabel={t.accounts.available}
                  />
                </Detail>
                <Detail label={t.accounts.held}>
                  <Money
                    minor={account.heldMinor}
                    currency={account.currency}
                    hidden={hidden}
                    spokenLabel={t.accounts.held}
                  />
                </Detail>
                <Detail label={t.accounts.ledger}>
                  <Money
                    minor={account.ledgerMinor}
                    currency={account.currency}
                    hidden={hidden}
                    spokenLabel={t.accounts.ledger}
                  />
                </Detail>
                <Detail label={t.accounts.opened} value={dateOnly(account.openedAt)} />
                <Press
                  accessibilityLabel={`${t.accounts.number}، ${t.common.copy}`}
                  onPress={() => void copyText(account.accountNo, t.accounts.copied)}
                  style={styles.number}
                >
                  <Txt c="inkSoft" style={styles.numberLabel}>
                    {t.accounts.number}
                  </Txt>
                  <View style={styles.numberRow}>
                    <Txt w="semibold" latin style={styles.digits}>
                      {grouped(account.accountNo)}
                    </Txt>
                    <Icon name="copy" size={20} color={colors.greenLink} />
                  </View>
                </Press>
              </Card>
            </View>
          ))}
          <Notice text={t.accounts.explain} />
        </View>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  list: { gap: space.xl, paddingTop: space.sm },
  account: { gap: space.md },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  number: { paddingVertical: 10 },
  numberLabel: { fontSize: 15 },
  numberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  digits: { fontSize: 16.5, flexShrink: 1 },
});
