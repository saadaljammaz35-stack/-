import type { TransferDto } from '@sumu/contracts';
import { colors, space } from '@sumu/ui';
import { useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { useHidden } from '../../../features/phone.ts';
import { useServerNow } from '../../../lib/clock.ts';
import { spokenMoney, when } from '../../../lib/format.ts';
import { useTransfers } from '../../../lib/queries.ts';
import { t } from '../../../strings/index.ts';
import { AvatarImage } from '../../../ui/Avatar.tsx';
import { Button } from '../../../ui/Button.tsx';
import { useLayout } from '../../../ui/layout.ts';
import { Money } from '../../../ui/Money.tsx';
import { Press } from '../../../ui/Press.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Empty, LoadError, Loading } from '../../../ui/States.tsx';
import { Txt } from '../../../ui/Txt.tsx';

export default function TransferHistory() {
  const query = useTransfers();
  const hidden = useHidden();
  const now = useServerNow();
  const items = query.data?.pages.flatMap((page) => page.items) ?? [];
  return (
    <Screen
      testID="transfer-history"
      title={t.transfers.title}
      fallback="/bank"
      background={colors.bankPaper}
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
    >
      {query.data === undefined ? (
        query.isError ? (
          <LoadError error={query.error} onRetry={() => void query.refetch()} />
        ) : (
          <Loading />
        )
      ) : items.length === 0 ? (
        <Empty icon="transfer" title={t.transfers.empty} body={t.transfers.emptyBody} />
      ) : (
        items.map((transfer, index) => (
          <Row
            key={transfer.id}
            transfer={transfer}
            hidden={hidden}
            now={now}
            last={index === items.length - 1}
          />
        ))
      )}
      {query.hasNextPage ? (
        <View style={styles.more}>
          <Button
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

function Row({
  transfer,
  hidden,
  now,
  last,
}: {
  readonly transfer: TransferDto;
  readonly hidden: boolean;
  readonly now: Date;
  readonly last: boolean;
}) {
  const router = useRouter();
  const { currency, amountMinor } = transfer;
  const sent = transfer.direction === 'sent';
  const rejected = transfer.status === 'rejected';
  const other = sent ? transfer.to : transfer.from;
  const title = sent
    ? t.transfers.sent(other.displayName)
    : t.transfers.received(other.displayName);
  const time = when(transfer.postedAt ?? transfer.createdAt, now);
  const { cramped } = useLayout();
  const value = (
    <Money
      minor={sent && !rejected ? `-${amountMinor}` : amountMinor}
      currency={currency}
      sign={rejected ? 'never' : 'always'}
      hidden={hidden}
      size={18}
      showCurrency={false}
      color={rejected ? colors.inkFaint : sent ? colors.inkStrong : colors.positive}
    />
  );
  return (
    <Press
      testID="transfer-row"
      onPress={() => router.push({ pathname: '/transfers/[id]', params: { id: transfer.id } })}
      accessibilityLabel={[
        title,
        rejected ? t.transfers.rejected : null,
        hidden ? t.common.hiddenSpoken : spokenMoney(amountMinor, currency),
        time,
      ]
        .filter((part) => part !== null)
        .join('، ')}
      style={[styles.row, !last && styles.line]}
    >
      <View style={styles.inner}>
        <AvatarImage avatar={other.avatar} size={44} />
        <View style={styles.text}>
          <Txt w="semibold" c="inkStrong">
            {title}
          </Txt>
          <Txt v="label" c={rejected ? 'danger' : 'inkSoft'}>
            {rejected ? `${t.transfers.rejected} • ${time}` : time}
          </Txt>
          {cramped ? value : null}
        </View>
        {cramped ? null : value}
      </View>
    </Press>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: 64, paddingVertical: 9 },
  line: { borderBottomWidth: 1, borderBottomColor: colors.lineWarm },
  inner: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  text: { flex: 1 },
  more: { paddingTop: space.md },
});
