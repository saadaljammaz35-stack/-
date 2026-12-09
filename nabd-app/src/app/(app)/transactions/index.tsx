import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { ActivityIndicator, RefreshControl, SectionList, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { Transaction, TxDirection } from '@/api';
import { EmptyState, ErrorState, Segmented, Skeleton, Text } from '@/components/ui';
import { TransactionRow } from '@/features/home/TransactionRow';
import { flattenPages, usePrimaryAccount, useTransactions } from '@/features/queries';
import { useI18n } from '@/i18n';
import { dayKey, formatDay } from '@/lib/date';
import { useTheme } from '@/theme/ThemeProvider';

type Filter = 'all' | TxDirection;

export default function TransactionsScreen() {
  const { t, lang } = useI18n();
  const { colors, spacing } = useTheme();
  const [filter, setFilter] = useState<Filter>('all');
  const { account } = usePrimaryAccount();
  const query = useTransactions(account?.id, filter === 'all' ? undefined : filter);

  const sections = useMemo(() => {
    const groups = new Map<string, Transaction[]>();
    for (const tx of flattenPages(query.data)) {
      const key = dayKey(tx.createdAt);
      const group = groups.get(key);
      if (group) group.push(tx);
      else groups.set(key, [tx]);
    }
    return [...groups.values()].map((data) => ({
      title: formatDay(data[0]!.createdAt, lang, { today: t('common.today'), yesterday: t('common.yesterday') }),
      data,
    }));
  }, [query.data, lang, t]);

  return (
    <SafeAreaView edges={['bottom']} style={[styles.flex, { backgroundColor: colors.background }]}>
      <View style={{ paddingHorizontal: spacing.xl, paddingBottom: spacing.md }}>
        <Segmented<Filter>
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: t('tx.all') },
            { value: 'credit', label: t('tx.incoming') },
            { value: 'debit', label: t('tx.outgoing') },
          ]}
        />
      </View>
      {query.isPending ? (
        <View style={{ padding: spacing.xl, gap: spacing.lg }}>
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} height={44} />
          ))}
        </View>
      ) : query.isError ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        <SectionList
          sections={sections}
          keyExtractor={(tx) => tx.id}
          contentContainerStyle={{ paddingHorizontal: spacing.xl, paddingBottom: spacing.xxxl, flexGrow: 1 }}
          stickySectionHeadersEnabled={false}
          renderSectionHeader={({ section }) => (
            <Text variant="label" color="textMuted" style={{ paddingTop: spacing.lg, paddingBottom: spacing.xs }}>
              {section.title}
            </Text>
          )}
          renderItem={({ item }) => <TransactionRow tx={item} onPress={() => router.push(`/transactions/${item.id}`)} />}
          ListEmptyComponent={<EmptyState icon="receipt-outline" title={t('tx.empty')} />}
          onEndReachedThreshold={0.4}
          onEndReached={() => {
            if (query.hasNextPage && !query.isFetchingNextPage) void query.fetchNextPage();
          }}
          ListFooterComponent={query.isFetchingNextPage ? <ActivityIndicator style={{ marginTop: spacing.lg }} /> : undefined}
          refreshControl={
            <RefreshControl
              refreshing={query.isRefetching && !query.isFetchingNextPage}
              onRefresh={() => void query.refetch()}
              tintColor={colors.primary}
            />
          }
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({ flex: { flex: 1 } });
