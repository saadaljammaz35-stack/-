import { colors } from '@sumu/ui';
import { useRouter } from 'expo-router';
import { View } from 'react-native';
import { t } from '../../../../strings/index.ts';
import { Card, NavRow } from '../../../../ui/Rows.tsx';
import { Screen } from '../../../../ui/Screen.tsx';

export default function BankMore() {
  const router = useRouter();
  return (
    <Screen
      testID="bank-more"
      title={t.bank.nav.more}
      back={false}
      background={colors.bankPaper}
      nav={<View />}
    >
      <Card>
        <NavRow
          icon="history"
          title={t.statement.title}
          onPress={() => router.push('/bank/transactions')}
        />
        <NavRow
          icon="transfer"
          title={t.transfers.title}
          onPress={() => router.push('/transfer/history')}
        />
        <NavRow
          icon="person"
          title={t.transfer.allBeneficiaries}
          onPress={() => router.push('/transfer/add')}
        />
        <NavRow
          icon="eye"
          title={t.settings.hideBalances}
          subtitle={t.settings.hideBalancesHint}
          onPress={() => router.push('/settings')}
          last
        />
      </Card>
    </Screen>
  );
}
