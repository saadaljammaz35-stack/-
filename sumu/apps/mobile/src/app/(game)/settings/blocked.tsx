import { useState } from 'react';
import { View } from 'react-native';
import { api, messageOf } from '../../../lib/api.ts';
import { keys, useBlocks } from '../../../lib/queries.ts';
import { queryClient } from '../../../lib/query.ts';
import { showToast } from '../../../lib/toast.ts';
import { t } from '../../../strings/index.ts';
import { AvatarImage } from '../../../ui/Avatar.tsx';
import { Press } from '../../../ui/Press.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Empty, LoadError, Loading } from '../../../ui/States.tsx';
import { Txt } from '../../../ui/Txt.tsx';

export default function Blocked() {
  const query = useBlocks();
  const [busy, setBusy] = useState<string | null>(null);
  const players = query.data?.players;

  const unblock = async (publicNo: string, name: string) => {
    setBusy(publicNo);
    try {
      await api('unblock', { params: { publicNo } });
      await queryClient.invalidateQueries({ queryKey: keys.blocks });
      showToast({ tone: 'success', title: t.blocked.unblocked(name) });
    } catch (cause) {
      showToast({ tone: 'warning', title: messageOf(cause) });
    } finally {
      setBusy(null);
    }
  };

  return (
    <Screen testID="blocked" title={t.blocked.title} fallback="/settings">
      {players === undefined ? (
        query.isError ? (
          <LoadError error={query.error} onRetry={() => void query.refetch()} />
        ) : (
          <Loading />
        )
      ) : players.length === 0 ? (
        <Empty icon="block" title={t.blocked.empty} body={t.blocked.emptyBody} />
      ) : (
        <View style={{ gap: 4 }}>
          {players.map(({ publicNo, displayName, avatar }) => (
            <View
              key={publicNo}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 66 }}
            >
              <AvatarImage avatar={avatar} size={46} />
              <View style={{ flex: 1 }}>
                <Txt w="semibold" c="inkStrong">
                  {displayName}
                </Txt>
                <Txt v="label" c="inkSoft">
                  {publicNo}
                </Txt>
              </View>
              <Press
                testID={`unblock-${publicNo}`}
                disabled={busy !== null}
                accessibilityLabel={`${t.blocked.unblock}، ${displayName}`}
                onPress={() => void unblock(publicNo, displayName)}
              >
                <Txt w="semibold" c={busy === publicNo ? 'inkFaint' : 'greenLink'}>
                  {t.blocked.unblock}
                </Txt>
              </Press>
            </View>
          ))}
        </View>
      )}
    </Screen>
  );
}
