import * as Clipboard from 'expo-clipboard';
import Constants from 'expo-constants';
import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Platform, StyleSheet, Switch, View } from 'react-native';

import { Avatar, Badge, Button, Card, haptic, Icon, ListItem, Screen, Segmented, Text } from '@/components/ui';
import { usePrimaryAccount } from '@/features/queries';
import { useBiometrics } from '@/features/security/useBiometrics';
import { useI18n } from '@/i18n';
import { ltr } from '@/lib/bidi';
import { authenticateWithBiometrics } from '@/lib/biometrics';
import { formatAccountNumber } from '@/lib/account-number';
import { formatIban } from '@/lib/iban';
import { formatMoney, type Lang } from '@/lib/money';
import { formatSaudiMobile } from '@/lib/phone';
import { useSession } from '@/store/session';
import { useSettings, type ThemePreference } from '@/store/settings';
import { useTheme } from '@/theme/ThemeProvider';

export default function AccountScreen() {
  const { t, lang } = useI18n();
  const { colors, spacing } = useTheme();
  const user = useSession((s) => s.user);
  const signOut = useSession((s) => s.signOut);
  const settings = useSettings();
  const biometrics = useBiometrics();
  const { account } = usePrimaryAccount();
  const [copied, setCopied] = useState(false);

  const switchColors = { trackColor: { true: colors.primary, false: colors.border }, thumbColor: '#FFFFFF' };

  const confirmSignOut = () => {
    const go = () => void signOut();
    if (Platform.OS === 'web') {
      if (window.confirm(`${t('account.signOut')}\n${t('account.signOutBody')}`)) go();
      return;
    }
    Alert.alert(t('account.signOut'), t('account.signOutBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('account.signOut'), style: 'destructive', onPress: go },
    ]);
  };

  const toggleBiometrics = async (enabled: boolean) => {
    if (!enabled) {
      settings.setBiometricsEnabled(false);
      return;
    }
    // Proving the biometric works before relying on it.
    const ok = await authenticateWithBiometrics(t('pin.biometricPrompt'), t('common.cancel'));
    if (ok) settings.setBiometricsEnabled(true);
  };

  return (
    <Screen scroll edges={['top']}>
      <View style={{ gap: spacing.xl }}>
        <Text variant="title">{t('account.title')}</Text>

        <Card style={[styles.profile, { gap: spacing.md }]}>
          <Avatar name={user?.fullName ?? ''} size={56} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text variant="heading" numberOfLines={1}>
              {user?.fullName}
            </Text>
            <Text variant="caption" color="textMuted">
              {user ? ltr(formatSaudiMobile(user.phone)) : ''}
            </Text>
            <Badge
              label={user?.tier === 'verified' ? t('account.verified') : t('account.basic')}
              tone={user?.tier === 'verified' ? 'success' : 'neutral'}
            />
          </View>
        </Card>

        <Section title={t('account.sectionAccount')}>
          <ListItem
            icon="wallet-outline"
            title={t('account.accountNumber')}
            subtitle={account ? ltr(formatAccountNumber(account.number)) : '…'}
            divider
            trailing={<Icon name={copied ? 'checkmark' : 'copy-outline'} size={18} color="primary" />}
            onPress={async () => {
              if (!account) return;
              await Clipboard.setStringAsync(account.number);
              haptic('success');
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
          />
          <ListItem
            icon="business-outline"
            title={t('account.iban')}
            subtitle={account?.iban ? ltr(formatIban(account.iban)) : t('account.ibanPending')}
            divider
          />
          <ListItem
            icon="speedometer-outline"
            title={t('account.dailyLimit')}
            subtitle={
              account
                ? `${formatMoney(account.dailyTransferRemainingMinor, { lang })} / ${formatMoney(account.dailyTransferLimitMinor, { lang })}`
                : '…'
            }
          />
        </Section>

        <Section title={t('account.sectionSecurity')}>
          <ListItem
            icon={biometrics.icon}
            title={t('account.biometrics')}
            subtitle={biometrics.available ? undefined : t('account.biometricsUnavailable')}
            divider
            trailing={
              <Switch
                accessibilityLabel={t('account.biometrics')}
                value={settings.biometricsEnabled && biometrics.available}
                disabled={!biometrics.available}
                onValueChange={(v) => void toggleBiometrics(v)}
                {...switchColors}
              />
            }
          />
          <ListItem
            icon="eye-off-outline"
            title={t('account.hideBalance')}
            divider
            trailing={
              <Switch
                accessibilityLabel={t('account.hideBalance')}
                value={settings.hideBalance}
                onValueChange={settings.setHideBalance}
                {...switchColors}
              />
            }
          />
          <ListItem icon="keypad-outline" title={t('account.changePin')} chevron onPress={() => router.push('/change-pin')} />
        </Section>

        <Section title={t('account.sectionPreferences')}>
          <View style={{ gap: spacing.sm, paddingVertical: spacing.md }}>
            <Text variant="label" color="textMuted">
              {t('account.language')}
            </Text>
            <Segmented<Lang>
              value={lang}
              onChange={settings.setLanguage}
              options={[
                { value: 'ar', label: 'العربية' },
                { value: 'en', label: 'English' },
              ]}
            />
          </View>
          <View style={{ gap: spacing.sm, paddingBottom: spacing.lg }}>
            <Text variant="label" color="textMuted">
              {t('account.theme')}
            </Text>
            <Segmented<ThemePreference>
              value={settings.theme}
              onChange={settings.setTheme}
              options={[
                { value: 'system', label: t('account.themes.system') },
                { value: 'light', label: t('account.themes.light') },
                { value: 'dark', label: t('account.themes.dark') },
              ]}
            />
          </View>
        </Section>

        <Section title={t('account.sectionAbout')}>
          <ListItem
            icon="information-circle-outline"
            title={t('account.version', { version: Constants.expoConfig?.version ?? '—' })}
          />
        </Section>

        <Button label={t('account.signOut')} variant="danger" icon="log-out-outline" onPress={confirmSignOut} />
      </View>
    </Screen>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  const { spacing } = useTheme();
  return (
    <View style={{ gap: spacing.sm }}>
      <Text variant="label" color="textMuted">
        {title}
      </Text>
      <Card padded={false} style={{ paddingHorizontal: spacing.lg }}>
        {children}
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  profile: { flexDirection: 'row', alignItems: 'center' },
});
