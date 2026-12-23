import { useState } from 'react';
import { View } from 'react-native';
import { api } from '../../../lib/api.ts';
import { useServerNow } from '../../../lib/clock.ts';
import { ago } from '../../../lib/format.ts';
import { keys, useSessions } from '../../../lib/queries.ts';
import { queryClient } from '../../../lib/query.ts';
import { showToast } from '../../../lib/toast.ts';
import { t } from '../../../strings/index.ts';
import { ConfirmSheet } from '../../../ui/ConfirmSheet.tsx';
import { Press } from '../../../ui/Press.tsx';
import { Card } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { LoadError, Loading } from '../../../ui/States.tsx';
import { Txt } from '../../../ui/Txt.tsx';

export default function Devices() {
  const query = useSessions();
  const now = useServerNow();
  const [target, setTarget] = useState<{ id: string; name: string } | null>(null);
  const sessions = query.data?.sessions;
  return (
    <Screen testID="devices" title={t.devices.title} fallback="/settings">
      {sessions === undefined ? (
        query.isError ? (
          <LoadError error={query.error} onRetry={() => void query.refetch()} />
        ) : (
          <Loading />
        )
      ) : (
        <View style={{ gap: 12, paddingTop: 8 }}>
          {sessions.map(({ id, deviceName, lastSeenAt, current }) => (
            <Card key={id} testID={current ? 'this-device' : 'other-device'}>
              <View
                style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14 }}
              >
                <View style={{ flex: 1 }}>
                  <Txt w="semibold" c="inkStrong">
                    {deviceName}
                  </Txt>
                  <Txt v="label" c={current ? 'greenLink' : 'inkSoft'}>
                    {current
                      ? t.devices.current
                      : t.devices.lastSeen(ago(new Date(lastSeenAt), now))}
                  </Txt>
                </View>
                {current ? null : (
                  <Press
                    accessibilityLabel={`${t.devices.revoke}، ${deviceName}`}
                    onPress={() => setTarget({ id, name: deviceName })}
                  >
                    <Txt w="semibold" c="danger">
                      {t.devices.revoke}
                    </Txt>
                  </Press>
                )}
              </View>
            </Card>
          ))}
        </View>
      )}
      <ConfirmSheet
        open={target !== null}
        danger
        title={t.devices.revokeTitle(target?.name ?? '')}
        body={t.devices.revokeBody}
        action={t.devices.revoke}
        onConfirm={async () => {
          if (target === null) return;
          await api('revokeSession', { params: { id: target.id } });
          await queryClient.invalidateQueries({ queryKey: keys.sessions });
          showToast({ tone: 'success', title: t.devices.revoked });
        }}
        onClose={() => setTarget(null)}
      />
    </Screen>
  );
}
