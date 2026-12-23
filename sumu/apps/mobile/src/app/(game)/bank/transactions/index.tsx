import type { StatementEntryDto } from '@sumu/contracts';
import { colors, space } from '@sumu/ui';
import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { EntryRow } from '../../../../features/EntryRow.tsx';
import { useHidden } from '../../../../features/phone.ts';
import { useServerNow } from '../../../../lib/clock.ts';
import { dayTitle } from '../../../../lib/format.ts';
import { type StatementFilter, useStatement } from '../../../../lib/queries.ts';
import { t } from '../../../../strings/index.ts';
import { Button } from '../../../../ui/Button.tsx';
import { Screen } from '../../../../ui/Screen.tsx';
import { Segments } from '../../../../ui/Segments.tsx';
import { Empty, LoadError, Loading } from '../../../../ui/States.tsx';
import { Txt } from '../../../../ui/Txt.tsx';

type Filter = 'all' | 'in' | 'out';

export default function Transactions() {
  const [filter, setFilter] = useState<Filter>('all');
  const query = useStatement(useMemo(() => filterOf(filter), [filter]));
  const hidden = useHidden();
  const now = useServerNow();
  const items = query.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <Screen
      testID="transactions"
      title={t.statement.title}
      fallback="/bank"
      background={colors.bankPaper}
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
    >
      <Segments
        label={t.statement.title}
        value={filter}
        onChange={setFilter}
        options={[
          { value: 'all', label: t.statement.all },
          { value: 'in', label: t.statement.in },
          { value: 'out', label: t.statement.out },
        ]}
      />
      {query.data === undefined ? (
        query.isError ? (
          <LoadError error={query.error} onRetry={() => void query.refetch()} />
        ) : (
          <Loading />
        )
      ) : items.length === 0 ? (
        <Empty
          icon="wallet"
          title={filter === 'all' ? t.bank.noEntries : t.statement.empty}
          {...(filter === 'all' ? { body: t.bank.noEntriesBody } : {})}
        />
      ) : (
        groupByDay(items, now).map(({ title, entries }) => (
          <View key={title} style={styles.group}>
            <Txt v="label" w="bold" c="inkSoft" accessibilityRole="header">
              {title}
            </Txt>
            {entries.map((entry, index) => (
              <EntryRow
                key={entry.id}
                entry={entry}
                hidden={hidden}
                now={now}
                showTime
                last={index === entries.length - 1}
              />
            ))}
          </View>
        ))
      )}
      {query.hasNextPage ? (
        <View style={styles.more}>
          <Button
            testID="load-more"
            kind="quiet"
            label={t.common.loadMore}
            busy={query.isFetchingNextPage}
            onPress={() => void query.fetchNextPage()}
          />
        </View>
      ) : null}
    </Screen>
  );
}

function filterOf(filter: Filter): StatementFilter {
  return filter === 'all' ? {} : { direction: filter };
}

function groupByDay(items: readonly StatementEntryDto[], now: Date) {
  const groups: { title: string; entries: StatementEntryDto[] }[] = [];
  for (const entry of items) {
    const title = dayTitle(entry.occurredAt, now);
    const last = groups.at(-1);
    if (last?.title === title) last.entries.push(entry);
    else groups.push({ title, entries: [entry] });
  }
  return groups;
}

const styles = StyleSheet.create({
  group: { paddingTop: space.lg },
  more: { paddingTop: space.md },
});
