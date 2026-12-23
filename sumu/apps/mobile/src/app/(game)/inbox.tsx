import type { NotificationDto } from '@sumu/contracts';
import { colors, space } from '@sumu/ui';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { notificationIcon } from '../../features/entries.ts';
import { useHidden } from '../../features/phone.ts';
import { api, messageOf } from '../../lib/api.ts';
import { useServerNow } from '../../lib/clock.ts';
import { money, spokenMoney, when } from '../../lib/format.ts';
import { hrefOf } from '../../lib/links.ts';
import { refresh, useInbox } from '../../lib/queries.ts';
import { showToast } from '../../lib/toast.ts';
import { t } from '../../strings/index.ts';
import { Button } from '../../ui/Button.tsx';
import { Icon } from '../../ui/Icon.tsx';
import { IconButton } from '../../ui/IconButton.tsx';
import { Press } from '../../ui/Press.tsx';
import { Screen } from '../../ui/Screen.tsx';
import { Empty, LoadError, Loading } from '../../ui/States.tsx';
import { Txt } from '../../ui/Txt.tsx';

export default function Inbox() {
  const query = useInbox();
  const router = useRouter();
  const hidden = useHidden();
  const now = useServerNow();
  const [busy, setBusy] = useState(false);
  const items = query.data?.pages.flatMap((page) => page.items) ?? [];
  const unread = query.data?.pages[0]?.unread ?? 0;

  const markRead = async (ids?: string[]) => {
    setBusy(ids === undefined);
    try {
      await api('readNotifications', { body: ids === undefined ? {} : { ids } });
      await refresh('notification');
    } catch (error) {
      showToast({ tone: 'warning', title: messageOf(error) });
    } finally {
      setBusy(false);
    }
  };

  const open = (item: NotificationDto) => {
    if (item.readAt === null) void markRead([item.id]);
    const href = hrefOf(item.link);
    if (href !== null) router.push(href);
  };

  return (
    <Screen
      title={t.inbox.title}
      fallback="/"
      testID="inbox"
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
      action={
        unread > 0 ? (
          <IconButton
            icon="check"
            label={t.inbox.readAll}
            disabled={busy}
            onPress={() => void markRead()}
            testID="read-all"
          />
        ) : null
      }
    >
      {query.data === undefined ? (
        query.isError ? (
          <LoadError error={query.error} onRetry={() => void query.refetch()} />
        ) : (
          <Loading />
        )
      ) : items.length === 0 ? (
        <Empty icon="bell" title={t.inbox.empty} body={t.inbox.emptyBody} />
      ) : (
        items.map((item, index) => (
          <Item
            key={item.id}
            item={item}
            hidden={hidden}
            now={now}
            last={index === items.length - 1}
            onPress={() => open(item)}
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

function bodyOf(item: NotificationDto, hidden: boolean, spoken: boolean): string | null {
  if (item.kind === 'welcome' || item.kind === 'security') return t.inbox.bodies[item.kind];
  if (item.amountMinor === null || item.currency === null) return null;
  if (hidden) return spoken ? t.common.hiddenSpoken : t.common.hidden;
  return spoken
    ? spokenMoney(item.amountMinor, item.currency)
    : money(item.amountMinor, item.currency);
}

function Item({
  item,
  hidden,
  now,
  last,
  onPress,
}: {
  readonly item: NotificationDto;
  readonly hidden: boolean;
  readonly now: Date;
  readonly last: boolean;
  readonly onPress: () => void;
}) {
  const unread = item.readAt === null;
  const title = t.inbox.titles[item.kind](item.subject);
  const body = bodyOf(item, hidden, false);
  const time = when(item.createdAt, now);
  return (
    <Press
      testID={`notification-${item.kind}`}
      onPress={onPress}
      accessibilityLabel={[unread ? t.inbox.unread : null, title, bodyOf(item, hidden, true), time]
        .filter((part) => part !== null)
        .join('، ')}
      style={[styles.item, !last && styles.line]}
    >
      <View style={styles.row}>
        <View style={[styles.circle, unread && styles.circleUnread]}>
          <Icon name={notificationIcon(item.kind)} size={21} color={colors.greenDarker} />
        </View>
        <View style={styles.text}>
          <Txt w={unread ? 'bold' : 'medium'} c="inkStrong">
            {title}
          </Txt>
          {body === null ? null : (
            <Txt v="label" c="inkSoft">
              {body}
            </Txt>
          )}
          <Txt v="caption" c="inkFaint">
            {time}
          </Txt>
        </View>
        {unread ? <View style={styles.dot} /> : null}
      </View>
    </Press>
  );
}

const styles = StyleSheet.create({
  item: { paddingVertical: 12 },
  line: { borderBottomWidth: 1, borderBottomColor: colors.lineWarm },
  row: { flexDirection: 'row', alignItems: 'center', gap: 13 },
  circle: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#F0F3F1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  circleUnread: { backgroundColor: colors.mintCircle },
  text: { flex: 1, gap: 1 },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.gold },
  more: { paddingTop: space.md },
});
