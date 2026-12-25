import type { ChatThreadDto } from '@sumu/contracts';
import { colors, space } from '@sumu/ui';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useServerNow } from '../../../lib/clock.ts';
import { when } from '../../../lib/format.ts';
import { useRead } from '../../../lib/queries.ts';
import { t } from '../../../strings/index.ts';
import { Button } from '../../../ui/Button.tsx';
import { Face, PlayerName } from '../../../ui/Face.tsx';
import { Icon } from '../../../ui/Icon.tsx';
import { IconButton } from '../../../ui/IconButton.tsx';
import { Load } from '../../../ui/Load.tsx';
import { Press } from '../../../ui/Press.tsx';
import { Card } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Segments } from '../../../ui/Segments.tsx';
import { Empty } from '../../../ui/States.tsx';
import { Txt } from '../../../ui/Txt.tsx';

type Tab = 'active' | 'request';

/** المحادثات، وطلبات المراسلة لحالها لين تنقبل. */
export default function Messages() {
  const router = useRouter();
  const params = useLocalSearchParams<{ tab?: string }>();
  const [tab, setTab] = useState<Tab>(params.tab === 'request' ? 'request' : 'active');
  const query = useRead('threads', { query: { tab } }, { every: 30_000 });
  const requests = query.data?.requests ?? 0;
  return (
    <Screen
      testID="messages"
      title={t.messages.title}
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
      action={
        <IconButton
          icon="sliders"
          label={t.community.settings}
          onPress={() => router.push('/community/settings')}
        />
      }
      footer={
        <Button
          testID="new-message"
          icon="edit"
          label={t.messages.new}
          onPress={() => router.push('/messages/new')}
        />
      }
    >
      <View style={styles.body}>
        <Segments<Tab>
          label={t.messages.title}
          value={tab}
          onChange={setTab}
          options={[
            { value: 'active', label: t.messages.tabs.active },
            { value: 'request', label: t.messages.requests(requests) },
          ]}
        />
        <Load query={query}>
          {({ items }) =>
            items.length === 0 ? (
              <Empty
                icon="chat"
                title={tab === 'active' ? t.messages.empty : t.messages.emptyRequests}
                body={tab === 'active' ? t.messages.emptyBody : t.messages.emptyRequestsBody}
              />
            ) : (
              <Card>
                {items.map((thread, index) => (
                  <ThreadRow
                    key={thread.id}
                    thread={thread}
                    last={index === items.length - 1}
                    onPress={() =>
                      router.push({ pathname: '/messages/[id]', params: { id: thread.id } })
                    }
                  />
                ))}
              </Card>
            )
          }
        </Load>
      </View>
    </Screen>
  );
}

function ThreadRow({
  thread,
  last,
  onPress,
}: {
  readonly thread: ChatThreadDto;
  readonly last: boolean;
  readonly onPress: () => void;
}) {
  const now = useServerNow();
  const { with: player, last: message, unread } = thread;
  const text =
    message === null
      ? t.messages.start
      : message.mine
        ? t.messages.lastBy(t.messages.you, message.text)
        : thread.kind === 'group'
          ? t.messages.lastBy(message.author, message.text)
          : message.text;
  return (
    <Press
      testID={`thread-${thread.name}`}
      accessibilityLabel={[thread.name, text, unread === 0 ? '' : t.messages.unread(unread)]
        .filter(Boolean)
        .join('، ')}
      onPress={onPress}
      style={[styles.row, !last && styles.line]}
    >
      <View style={styles.inner}>
        {player === null ? (
          <View style={styles.group}>
            <Icon name="users" size={24} color={colors.greenDarker} />
          </View>
        ) : (
          <Face player={player} size={50} />
        )}
        <View style={styles.text}>
          <View style={styles.top}>
            <View style={styles.name}>
              <PlayerName name={thread.name} verified={player?.verified ?? false} />
            </View>
            <Txt v="caption" c={unread > 0 ? 'greenLink' : 'inkSoft'} maxFontSizeMultiplier={1.4}>
              {when(thread.at, now)}
            </Txt>
          </View>
          <View style={styles.top}>
            <Txt
              v="label"
              c={unread > 0 ? 'inkStrong' : 'inkSoft'}
              w={unread > 0 ? 'semibold' : 'regular'}
              numberOfLines={1}
              style={styles.name}
            >
              {text}
            </Txt>
            {thread.muted ? <Icon name="bell" size={15} color={colors.inkFaint} /> : null}
            {unread > 0 ? (
              <View style={styles.badge}>
                <Txt v="caption" w="bold" style={styles.badgeText} maxFontSizeMultiplier={1.2}>
                  {unread > 99 ? '99+' : unread}
                </Txt>
              </View>
            ) : null}
          </View>
        </View>
      </View>
    </Press>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.lg, paddingTop: space.sm },
  row: { minHeight: 72, paddingVertical: 10 },
  line: { borderBottomWidth: 1, borderBottomColor: colors.lineWarm },
  inner: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  group: {
    width: 50,
    height: 50,
    borderRadius: 25,
    backgroundColor: colors.mintCircle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: { flex: 1, gap: 2 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  name: { flex: 1 },
  badge: {
    minWidth: 22,
    height: 22,
    borderRadius: 11,
    paddingHorizontal: 6,
    backgroundColor: colors.greenLink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { color: colors.surface },
});
