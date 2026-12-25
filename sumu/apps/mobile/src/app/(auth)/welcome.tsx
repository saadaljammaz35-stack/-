import { colors, space } from '@sumu/ui';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { ServerSheet } from '../../features/ServerSheet.tsx';
import { api, messageOf } from '../../lib/api.ts';
import { thisDevice } from '../../lib/device.ts';
import { canChooseServer, server } from '../../lib/server.ts';
import { session, signedIn } from '../../lib/session.ts';
import { useStore } from '../../lib/store.ts';
import { t } from '../../strings/index.ts';
import { Button } from '../../ui/Button.tsx';
import { Icon } from '../../ui/Icon.tsx';
import { useLayout } from '../../ui/layout.ts';
import { Logo } from '../../ui/Logo.tsx';
import { Notice } from '../../ui/Notice.tsx';
import { Press } from '../../ui/Press.tsx';
import { Screen } from '../../ui/Screen.tsx';
import { Txt } from '../../ui/Txt.tsx';

export default function Welcome() {
  const router = useRouter();
  const { scale } = useLayout();
  const reason = useStore(session, (state) => (state.status === 'out' ? state.reason : 'none'));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // نسخة تجربة توها مثبتة ما تعرف خادمها: نسأل عنه أول شي، بدل ما يدور اللاعب على الزر.
  const [serverOpen, setServerOpen] = useState(canChooseServer && server.get() === '');

  const demo = async () => {
    setBusy(true);
    setError(null);
    try {
      await signedIn(await api('startDemo', { body: { device: thisDevice() } }));
    } catch (cause) {
      setError(messageOf(cause));
      setBusy(false);
    }
  };

  return (
    <Screen
      back={false}
      testID="welcome"
      footer={
        <>
          {error === null ? null : <Notice tone="danger" text={error} />}
          <Button
            testID="go-register"
            label={t.welcome.create}
            onPress={() => router.push('/register')}
          />
          <Button
            testID="go-login"
            kind="secondary"
            label={t.welcome.login}
            onPress={() => router.push('/login')}
          />
          <Press
            testID="start-demo"
            onPress={() => void demo()}
            disabled={busy}
            accessibilityLabel={`${t.welcome.demo}، ${t.welcome.demoHint}`}
            accessibilityState={{ busy }}
            style={styles.demo}
          >
            <Txt w="bold" c="greenLink" center>
              {busy ? t.common.loading : t.welcome.demo}
            </Txt>
            <Txt v="label" c="inkSoft" center>
              {t.welcome.demoHint}
            </Txt>
          </Press>
        </>
      }
    >
      <View style={styles.hero}>
        <Logo width={188 * scale} />
        <Txt w="semibold" c="greenLink" center style={styles.slogan}>
          {t.common.slogan}
        </Txt>
      </View>
      {reason === 'none' ? null : (
        <View style={styles.reason}>
          <Notice
            tone={reason === 'suspended' ? 'danger' : 'info'}
            text={t.welcome[reason]}
            testID={`signed-out-${reason}`}
          />
        </View>
      )}
      <View style={styles.pitch}>
        <Txt v="title" w="bold" c="inkStrong" center accessibilityRole="header">
          {t.welcome.title}
        </Txt>
        <Txt c="inkSoft" center style={styles.body}>
          {t.welcome.body}
        </Txt>
      </View>
      <View style={styles.virtual}>
        <Icon name="info" size={17} color={colors.inkFaint} />
        <Txt v="label" c="inkFaint" style={styles.shrink}>
          {t.welcome.virtual}
        </Txt>
      </View>
      {canChooseServer ? (
        <Press onPress={() => setServerOpen(true)} style={styles.server}>
          <Txt v="label" w="medium" c="inkFaint" center>
            {t.welcome.server}
          </Txt>
        </Press>
      ) : null}
      {canChooseServer ? (
        <ServerSheet open={serverOpen} onClose={() => setServerOpen(false)} />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  hero: { alignItems: 'center', paddingTop: 64, gap: space.md },
  slogan: { fontSize: 17 },
  reason: { marginTop: space.xl },
  pitch: { marginTop: 46, gap: space.sm, alignItems: 'center' },
  body: { maxWidth: 330 },
  virtual: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
    marginTop: space.xl,
  },
  shrink: { flexShrink: 1 },
  server: { alignSelf: 'center', marginTop: space.xs, paddingHorizontal: space.md },
  demo: { alignItems: 'center', paddingVertical: 6 },
});
