import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { api, errorCodeOf } from '@/api';
import { Button, haptic, Icon, Screen, Text, TextField } from '@/components/ui';
import { useI18n } from '@/i18n';
import { normalizeFullName } from '@/lib/name';
import { useSession } from '@/store/session';
import { useTheme } from '@/theme/ThemeProvider';

/** Onboarding after the first sign-in: name and consent open the customer's riyal account. */
export default function ProfileScreen() {
  const { t } = useI18n();
  const { colors, spacing, radius } = useTheme();
  const completeProfile = useSession((s) => s.completeProfile);
  const signOut = useSession((s) => s.signOut);
  const [name, setName] = useState('');
  const [accepted, setAccepted] = useState(false);
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const fullName = normalizeFullName(name);
  const nameError = touched && !fullName ? t('profile.nameInvalid') : null;

  const submit = async () => {
    setTouched(true);
    if (!fullName || !accepted) return;
    setLoading(true);
    setError(null);
    try {
      const user = await api.me.completeProfile({ fullName, acceptTerms: true });
      haptic('success');
      await completeProfile(user); // the root navigator moves on to PIN creation
    } catch (e) {
      haptic('error');
      setError(t(`errors.${errorCodeOf(e)}`));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Screen
      scroll
      footer={
        <>
          {error ? (
            <Text variant="label" color="danger" align="center" accessibilityLiveRegion="assertive">
              {error}
            </Text>
          ) : null}
          <Button
            label={t('profile.open')}
            onPress={() => void submit()}
            loading={loading}
            disabled={!accepted || name.trim().length === 0}
            testID="profile-submit"
          />
        </>
      }
    >
      <View style={{ gap: spacing.xxl }}>
        <View style={{ gap: spacing.xs }}>
          <Text variant="title">{t('profile.title')}</Text>
          <Text color="textMuted">{t('profile.subtitle')}</Text>
        </View>

        <TextField
          label={t('profile.name')}
          value={name}
          onChangeText={setName}
          onBlur={() => setTouched(name.trim().length > 0)}
          placeholder={t('profile.namePlaceholder')}
          autoComplete="name"
          textContentType="name"
          autoCapitalize="words"
          autoCorrect={false}
          maxLength={80}
          error={nameError}
          returnKeyType="done"
          onSubmitEditing={() => void submit()}
        />

        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked: accepted }}
          onPress={() => {
            haptic('light');
            setAccepted((v) => !v);
          }}
          style={[styles.terms, { gap: spacing.md }]}
          hitSlop={8}
        >
          <View
            style={[
              styles.box,
              {
                borderRadius: radius.sm,
                borderColor: accepted ? colors.primary : colors.border,
                backgroundColor: accepted ? colors.primary : colors.surface,
              },
            ]}
          >
            {accepted ? <Icon name="checkmark" size={16} color="onPrimary" /> : null}
          </View>
          <Text variant="label" style={{ flex: 1 }}>
            {t('profile.terms')}
          </Text>
        </Pressable>

        <View style={[styles.notice, { gap: spacing.sm, backgroundColor: colors.surfaceAlt, borderRadius: radius.md, padding: spacing.md }]}>
          <Icon name="information-circle-outline" size={18} color="textMuted" />
          <Text variant="caption" color="textMuted" style={{ flex: 1 }}>
            {t('profile.notice')}
          </Text>
        </View>

        <Pressable accessibilityRole="button" onPress={() => void signOut()} hitSlop={12} style={{ alignSelf: 'center' }}>
          <Text variant="label" color="textMuted">
            {t('otp.changeNumber')}
          </Text>
        </Pressable>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  terms: { flexDirection: 'row', alignItems: 'center' },
  box: { width: 24, height: 24, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  notice: { flexDirection: 'row', alignItems: 'flex-start' },
});
