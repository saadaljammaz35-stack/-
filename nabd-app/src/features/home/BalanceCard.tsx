import * as Clipboard from 'expo-clipboard';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import type { Account } from '@/api';
import { haptic, Icon, PulseLine, Skeleton, Text } from '@/components/ui';
import { useI18n } from '@/i18n';
import { ltr } from '@/lib/bidi';
import { formatIban } from '@/lib/iban';
import { currencySymbol, formatMoney } from '@/lib/money';
import { useSettings } from '@/store/settings';
import { useTheme } from '@/theme/ThemeProvider';

export function BalanceCard({ account, demo }: { account: Account | undefined; demo?: boolean }) {
  const { t, lang } = useI18n();
  const { colors, spacing, radius } = useTheme();
  const hideBalance = useSettings((s) => s.hideBalance);
  const [revealed, setRevealed] = useState(!hideBalance);
  const [copied, setCopied] = useState(false);

  const copyIban = async () => {
    if (!account) return;
    await Clipboard.setStringAsync(account.iban);
    haptic('success');
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <View style={[styles.card, { backgroundColor: colors.hero, borderRadius: radius.xl, padding: spacing.xl, gap: spacing.lg }]}>
      <View style={styles.pulse} pointerEvents="none">
        <PulseLine width={260} height={120} color={colors.accent} opacity={0.18} />
      </View>

      <View style={styles.row}>
        <Text variant="label" color="onHeroMuted">
          {t('home.availableBalance')}
        </Text>
        {demo ? (
          <View style={[styles.demo, { borderColor: colors.accent, borderRadius: radius.pill }]}>
            <Text variant="caption" weight="semibold" style={{ color: colors.accent }}>
              {t('common.demoMode')}
            </Text>
          </View>
        ) : null}
      </View>

      <View style={[styles.row, { gap: spacing.md }]}>
        {account ? (
          <View style={[styles.amountRow, { gap: spacing.sm }]} accessible accessibilityLabel={revealed ? formatMoney(account.availableMinor, { lang }) : t('home.showBalance')}>
            <Text variant="display" color="onHero" tabular>
              {revealed ? formatMoney(account.availableMinor, { lang, bare: true }) : '••••••'}
            </Text>
            <Text variant="bodyStrong" color="onHeroMuted">
              {currencySymbol(lang)}
            </Text>
          </View>
        ) : (
          <Skeleton width={180} height={40} />
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={revealed ? t('home.hideBalance') : t('home.showBalance')}
          onPress={() => {
            haptic('light');
            setRevealed((v) => !v);
          }}
          hitSlop={12}
          style={[styles.eye, { backgroundColor: colors.heroAlt }]}
        >
          <Icon name={revealed ? 'eye-off-outline' : 'eye-outline'} size={20} color="onHero" />
        </Pressable>
      </View>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${t('account.iban')} ${t('common.copy')}`}
        onPress={copyIban}
        style={[styles.ibanRow, { backgroundColor: colors.heroAlt, borderRadius: radius.md, padding: spacing.md, gap: spacing.sm }]}
      >
        <View style={{ flex: 1 }}>
          <Text variant="caption" color="onHeroMuted">
            {t('home.accountName')} · {t('account.iban')}
          </Text>
          {account ? (
            <Text variant="label" color="onHero" weight="semibold" tabular numberOfLines={1}>
              {ltr(formatIban(account.iban))}
            </Text>
          ) : (
            <Skeleton width={200} height={14} />
          )}
        </View>
        <Icon name={copied ? 'checkmark' : 'copy-outline'} size={18} color="onHero" />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { overflow: 'hidden' },
  pulse: { position: 'absolute', top: 0, end: -30 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  amountRow: { flexDirection: 'row', alignItems: 'baseline', flexShrink: 1 },
  eye: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  demo: { borderWidth: 1, paddingHorizontal: 10, paddingVertical: 1 },
  ibanRow: { flexDirection: 'row', alignItems: 'center' },
});
