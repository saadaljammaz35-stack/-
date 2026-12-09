import { router } from 'expo-router';
import { useMemo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { api, type Transaction } from '@/api';
import {
  Avatar,
  Card,
  EmptyState,
  ErrorState,
  Icon,
  Screen,
  SectionHeader,
  Skeleton,
  Text,
  type IconName,
} from '@/components/ui';
import { BalanceCard } from '@/features/home/BalanceCard';
import { TransactionRow } from '@/features/home/TransactionRow';
import { flattenPages, usePrimaryAccount, useTransactions } from '@/features/queries';
import { useI18n } from '@/i18n';
import { dayPart } from '@/lib/date';
import { formatMoney } from '@/lib/money';
import { useSession } from '@/store/session';
import { useTheme } from '@/theme/ThemeProvider';

function monthTotals(txs: Transaction[], now = new Date()) {
  let incoming = 0;
  let outgoing = 0;
  for (const tx of txs) {
    const d = new Date(tx.createdAt);
    if (d.getMonth() !== now.getMonth() || d.getFullYear() !== now.getFullYear()) continue;
    if (tx.status === 'failed' || tx.status === 'reversed') continue;
    if (tx.direction === 'credit') incoming += tx.amountMinor;
    else outgoing += tx.amountMinor;
  }
  return { incoming, outgoing };
}

export default function HomeScreen() {
  const { t, lang } = useI18n();
  const { colors, spacing, radius } = useTheme();
  const user = useSession((s) => s.user);
  const accountQuery = usePrimaryAccount();
  const account = accountQuery.account;
  // One page of 50 covers "this month" for the summary and the five most recent rows.
  const txQuery = useTransactions(account?.id, undefined, 50);
  const transactions = flattenPages(txQuery.data);
  const totals = useMemo(() => monthTotals(transactions), [transactions]);

  const refreshing = accountQuery.isRefetching || txQuery.isRefetching;
  const refresh = () => {
    void accountQuery.refetch();
    void txQuery.refetch();
  };

  const actions: { icon: IconName; label: string; onPress: () => void }[] = [
    { icon: 'arrow-up-outline', label: t('home.quickTransfer'), onPress: () => router.push('/payments') },
    { icon: 'person-add-outline', label: t('home.quickBeneficiary'), onPress: () => router.push('/beneficiaries/new') },
    { icon: 'card-outline', label: t('home.quickCards'), onPress: () => router.push('/cards') },
    { icon: 'document-text-outline', label: t('home.quickStatement'), onPress: () => router.push('/transactions') },
  ];

  const name = user?.firstName[lang] ?? '';

  return (
    <Screen scroll edges={['top']} onRefresh={refresh} refreshing={refreshing}>
      <View style={{ gap: spacing.xxl }}>
        <View style={[styles.header, { gap: spacing.md }]}>
          <Avatar name={user?.fullName[lang] ?? 'N'} size={44} />
          <View style={{ flex: 1 }}>
            <Text variant="caption" color="textMuted">
              {t(dayPart() === 'morning' ? 'home.morning' : 'home.evening')}
            </Text>
            <Text variant="heading">{name}</Text>
          </View>
        </View>

        {accountQuery.isError ? (
          <ErrorState error={accountQuery.error} onRetry={refresh} />
        ) : (
          <BalanceCard account={account} demo={api.mode === 'mock'} />
        )}

        <View style={[styles.actions, { gap: spacing.sm }]}>
          {actions.map((action) => (
            <Pressable
              key={action.icon}
              accessibilityRole="button"
              accessibilityLabel={action.label}
              onPress={action.onPress}
              style={({ pressed }) => [styles.action, { gap: spacing.xs, opacity: pressed ? 0.6 : 1 }]}
            >
              <View style={[styles.actionIcon, { backgroundColor: colors.surface, borderColor: colors.border, borderRadius: radius.lg }]}>
                <Icon name={action.icon} size={24} color="primary" />
              </View>
              <Text variant="caption" weight="medium" align="center" numberOfLines={1}>
                {action.label}
              </Text>
            </Pressable>
          ))}
        </View>

        <Card style={{ gap: spacing.md }}>
          <Text variant="label" color="textMuted">
            {t('home.thisMonth')}
          </Text>
          <View style={[styles.totals, { gap: spacing.md }]}>
            <Total icon="arrow-down" tone="success" label={t('home.moneyIn')} value={txQuery.isPending ? null : formatMoney(totals.incoming, { lang })} />
            <View style={{ width: StyleSheet.hairlineWidth, backgroundColor: colors.border }} />
            <Total icon="arrow-up" tone="danger" label={t('home.moneyOut')} value={txQuery.isPending ? null : formatMoney(totals.outgoing, { lang })} />
          </View>
        </Card>

        <View>
          <SectionHeader title={t('home.recent')} action={t('common.seeAll')} onAction={() => router.push('/transactions')} />
          <Card padded={false} style={{ paddingHorizontal: spacing.lg }}>
            {txQuery.isPending ? (
              <View style={{ gap: spacing.lg, paddingVertical: spacing.lg }}>
                {[0, 1, 2].map((i) => (
                  <Skeleton key={i} height={40} />
                ))}
              </View>
            ) : txQuery.isError ? (
              <ErrorState error={txQuery.error} onRetry={() => void txQuery.refetch()} />
            ) : transactions.length === 0 ? (
              <EmptyState icon="receipt-outline" title={t('home.noTransactions')} body={t('home.noTransactionsBody')} />
            ) : (
              transactions.slice(0, 5).map((tx) => (
                <TransactionRow key={tx.id} tx={tx} onPress={() => router.push(`/transactions/${tx.id}`)} />
              ))
            )}
          </Card>
        </View>
      </View>
    </Screen>
  );
}

function Total({ icon, tone, label, value }: { icon: IconName; tone: 'success' | 'danger'; label: string; value: string | null }) {
  const { colors, spacing } = useTheme();
  return (
    <View style={[styles.total, { gap: spacing.sm }]}>
      <View style={[styles.totalIcon, { backgroundColor: tone === 'success' ? colors.successSoft : colors.dangerSoft }]}>
        <Icon name={icon} size={16} color={tone} />
      </View>
      <View style={{ flex: 1 }}>
        <Text variant="caption" color="textMuted">
          {label}
        </Text>
        {value === null ? <Skeleton width={80} height={16} /> : (
          <Text variant="bodyStrong" tabular numberOfLines={1} adjustsFontSizeToFit>
            {value}
          </Text>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center' },
  actions: { flexDirection: 'row', justifyContent: 'space-between' },
  action: { flex: 1, alignItems: 'center' },
  actionIcon: { width: 58, height: 58, alignItems: 'center', justifyContent: 'center', borderWidth: 1 },
  totals: { flexDirection: 'row', alignItems: 'stretch' },
  total: { flex: 1, flexDirection: 'row', alignItems: 'center' },
  totalIcon: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
});
