import type { BankAccountDto } from '@sumu/contracts';
import { colors } from '@sumu/ui';
import { StyleSheet, View } from 'react-native';
import { t } from '../strings/index.ts';
import { Icon } from '../ui/Icon.tsx';
import { Money } from '../ui/Money.tsx';
import { Press } from '../ui/Press.tsx';
import { Sheet } from '../ui/Sheet.tsx';
import { Txt } from '../ui/Txt.tsx';
import { accountTypeName, maskedNo } from './BalanceCards.tsx';

export function AccountSheet({
  open,
  accounts,
  selected,
  hidden,
  onSelect,
  onClose,
}: {
  readonly open: boolean;
  readonly accounts: readonly BankAccountDto[];
  readonly selected: string | undefined;
  readonly hidden: boolean;
  readonly onSelect: (id: string) => void;
  readonly onClose: () => void;
}) {
  return (
    <Sheet open={open} title={t.bank.chooseAccount} onClose={onClose}>
      <View accessibilityRole="radiogroup" accessibilityLabel={t.bank.chooseAccount}>
        {accounts.map((account) => {
          const active = account.id === selected;
          return (
            <Press
              key={account.id}
              accessibilityRole="radio"
              accessibilityState={{ checked: active, selected: active }}
              accessibilityLabel={`${accountTypeName(account)}، ${t.bank.accountEnding(account.last4)}`}
              onPress={() => {
                onSelect(account.id);
                onClose();
              }}
              style={styles.row}
            >
              <View style={styles.inner}>
                <View style={styles.text}>
                  <Txt w="semibold" c="inkStrong">
                    {accountTypeName(account)}
                  </Txt>
                  <Txt v="label" c="inkSoft">
                    {maskedNo(account.last4)}
                  </Txt>
                </View>
                <Money
                  minor={account.availableMinor}
                  currency={account.currency}
                  hidden={hidden}
                  size={17}
                />
                {active ? <Icon name="check" color={colors.green} weight={2.4} /> : null}
              </View>
            </Press>
          );
        })}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: 64, borderBottomWidth: 1, borderBottomColor: colors.lineWarm },
  inner: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  text: { flex: 1 },
});
