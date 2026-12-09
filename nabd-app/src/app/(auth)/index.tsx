import { router } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button, Icon, LogoMark, PulseLine, Text, type IconName } from '@/components/ui';
import { useI18n } from '@/i18n';
import { useSettings } from '@/store/settings';
import { useTheme } from '@/theme/ThemeProvider';

export default function WelcomeScreen() {
  const { t, lang } = useI18n();
  const { colors, spacing, radius } = useTheme();
  const setLanguage = useSettings((s) => s.setLanguage);

  const points: { icon: IconName; text: string }[] = [
    { icon: 'phone-portrait-outline', text: t('welcome.pointAccount') },
    { icon: 'receipt-outline', text: t('welcome.pointLedger') },
    { icon: 'shield-checkmark-outline', text: t('welcome.pointSecure') },
  ];

  return (
    <View style={[styles.flex, { backgroundColor: colors.hero }]}>
      <SafeAreaView edges={['top']} style={styles.flex}>
        <View style={[styles.topBar, { paddingHorizontal: spacing.xl }]}>
          <Pressable
            accessibilityRole="button"
            onPress={() => setLanguage(lang === 'ar' ? 'en' : 'ar')}
            hitSlop={12}
            style={[styles.lang, { borderColor: colors.onHeroMuted, borderRadius: radius.pill }]}
          >
            <Icon name="language-outline" size={16} color="onHero" />
            <Text variant="label" color="onHero">
              {t('welcome.language')}
            </Text>
          </Pressable>
        </View>
        <View style={[styles.hero, { padding: spacing.xl, gap: spacing.lg }]}>
          <View style={styles.pulse} pointerEvents="none">
            <PulseLine width={420} height={220} color={colors.accent} opacity={0.14} />
          </View>
          <LogoMark size={76} />
          <View style={{ gap: spacing.sm }}>
            <Text variant="display" color="onHero" style={{ fontSize: 44, lineHeight: 60 }}>
              نَبض
            </Text>
            <Text variant="title" color="onHero">
              {t('welcome.tagline')}
            </Text>
            <Text color="onHeroMuted">{t('welcome.subtitle')}</Text>
          </View>
        </View>
      </SafeAreaView>
      <SafeAreaView
        edges={['bottom']}
        style={[styles.sheet, { backgroundColor: colors.background, borderTopLeftRadius: 28, borderTopRightRadius: 28 }]}
      >
        <View style={{ padding: spacing.xl, gap: spacing.lg }}>
          {points.map((point) => (
            <View key={point.icon} style={[styles.point, { gap: spacing.md }]}>
              <View style={[styles.pointIcon, { backgroundColor: colors.primarySoft, borderRadius: radius.md }]}>
                <Icon name={point.icon} size={20} color="primary" />
              </View>
              <Text variant="bodyStrong" style={styles.flex}>
                {point.text}
              </Text>
            </View>
          ))}
          <Button label={t('welcome.start')} onPress={() => router.push('/phone')} style={{ marginTop: spacing.sm }} testID="start" />
        </View>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  topBar: { flexDirection: 'row', justifyContent: 'flex-end', paddingTop: 8 },
  lang: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 4 },
  hero: { flex: 1, justifyContent: 'flex-end', overflow: 'hidden' },
  pulse: { position: 'absolute', top: 10, start: -40 },
  sheet: {},
  point: { flexDirection: 'row', alignItems: 'center' },
  pointIcon: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
});
