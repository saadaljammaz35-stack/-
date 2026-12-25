import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { changePhone } from '../../../features/phone.ts';
import { useHome } from '../../../lib/queries.ts';
import { session, signOut } from '../../../lib/session.ts';
import { play } from '../../../lib/sounds.ts';
import { useStore } from '../../../lib/store.ts';
import { t } from '../../../strings/index.ts';
import { Button } from '../../../ui/Button.tsx';
import { ConfirmSheet } from '../../../ui/ConfirmSheet.tsx';
import { Card, Detail, NavRow, Section, ToggleRow } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';

export default function Settings() {
  const router = useRouter();
  const phone = useHome().data?.phone;
  const user = useStore(session, (state) => (state.status === 'in' ? state.me?.user : undefined));
  const [leaving, setLeaving] = useState(false);
  if (phone === undefined) return null;
  const demo = user?.origin === 'demo';

  return (
    <Screen testID="settings" title={t.settings.title} fallback="/">
      <View style={styles.content}>
        <Section title={t.settings.privacy}>
          <Card>
            <ToggleRow
              testID="hide-balances"
              title={t.settings.hideBalances}
              subtitle={t.settings.hideBalancesHint}
              value={phone.hideBalances}
              onChange={(hideBalances) => void changePhone({ hideBalances })}
              last
            />
          </Card>
        </Section>
        <Section title={t.settings.device}>
          <Card>
            <ToggleRow
              testID="haptics"
              title={t.settings.haptics}
              value={phone.haptics}
              onChange={(haptics) => void changePhone({ haptics })}
            />
            <ToggleRow
              testID="sounds"
              title={t.look.sounds}
              subtitle={t.look.soundsHint}
              value={phone.sounds}
              onChange={(sounds) => {
                void changePhone({ sounds }).then((saved) => {
                  if (saved && sounds) play('deal');
                });
              }}
            />
            <ToggleRow
              testID="transfer-banners"
              title={t.settings.transferBanners}
              subtitle={t.settings.transferBannersHint}
              value={phone.notifyTransfers}
              onChange={(notifyTransfers) => void changePhone({ notifyTransfers })}
            />
            <NavRow
              testID="open-look"
              icon="image"
              title={t.look.title}
              subtitle={t.look.hint}
              onPress={() => router.push('/settings/look')}
            />
            <NavRow
              testID="open-arrange"
              icon="grid"
              title={t.arrange.title}
              onPress={() => router.push('/arrange')}
              last
            />
          </Card>
        </Section>
        <Section title={t.settings.account}>
          <Card>
            {demo ? null : (
              <>
                <Detail label={t.settings.username} value={user?.username ?? ''} latin />
                <NavRow
                  testID="open-password"
                  icon="lock"
                  title={t.settings.password}
                  onPress={() => router.push('/settings/password')}
                />
                <NavRow
                  testID="open-recovery"
                  icon="shield"
                  title={t.settings.recovery}
                  onPress={() => router.push('/settings/recovery')}
                />
                <NavRow
                  testID="open-devices"
                  icon="device"
                  title={t.settings.devices}
                  onPress={() => router.push('/settings/devices')}
                />
              </>
            )}
            <NavRow
              testID="open-blocked"
              icon="block"
              title={t.settings.blocked}
              onPress={() => router.push('/settings/blocked')}
            />
            <NavRow
              testID="open-about"
              icon="info"
              title={t.about.title}
              onPress={() => router.push('/about')}
              last
            />
          </Card>
        </Section>
        <Button
          testID="sign-out"
          kind="secondary"
          label={demo ? t.settings.demoEnd : t.settings.signOut}
          onPress={() => setLeaving(true)}
        />
        {demo ? null : (
          <Button
            testID="open-delete"
            kind="quiet"
            label={t.settings.delete}
            onPress={() => router.push('/settings/delete')}
          />
        )}
      </View>
      <ConfirmSheet
        open={leaving}
        title={demo ? t.settings.demoEnd : t.settings.signOutTitle}
        body={demo ? t.settings.demoEndBody : t.settings.signOutBody}
        action={demo ? t.settings.demoEnd : t.settings.signOut}
        onConfirm={signOut}
        onClose={() => setLeaving(false)}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({ content: { gap: 24, paddingTop: 8 } });
