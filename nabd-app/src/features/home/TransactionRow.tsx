import { Pressable, StyleSheet, View } from 'react-native';

import type { Transaction, TxCategory } from '@/api';
import { Icon, Text, type IconName } from '@/components/ui';
import { useI18n } from '@/i18n';
import { formatTime } from '@/lib/date';
import { formatMoney } from '@/lib/money';
import { useTheme } from '@/theme/ThemeProvider';

const ICONS: Record<TxCategory, IconName> = {
  transfer: 'swap-horizontal',
  card: 'card-outline',
  topup: 'add-circle-outline',
  salary: 'briefcase-outline',
  bill: 'receipt-outline',
  refund: 'return-down-back-outline',
  fee: 'pricetag-outline',
};

export function TransactionRow({ tx, onPress }: { tx: Transaction; onPress?: () => void }) {
  const { t, lang } = useI18n();
  const { colors, spacing, radius } = useTheme();
  const credit = tx.direction === 'credit';
  const amount = formatMoney(credit ? tx.amountMinor : -tx.amountMinor, { lang, signed: true });
  const category = t(`tx.categories.${tx.category}`);
  const title = tx.title || category;
  const subtitle = [category, formatTime(tx.createdAt, lang)].join(' · ');

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title}, ${amount}, ${subtitle}`}
      onPress={onPress}
      style={({ pressed }) => [styles.row, { paddingVertical: spacing.md, gap: spacing.md, opacity: pressed ? 0.6 : 1 }]}
    >
      <View
        style={[
          styles.icon,
          { borderRadius: radius.md, backgroundColor: credit ? colors.successSoft : colors.surfaceAlt },
        ]}
      >
        <Icon name={ICONS[tx.category]} size={20} color={credit ? 'success' : 'textMuted'} />
      </View>
      <View style={styles.body}>
        <Text variant="bodyStrong" numberOfLines={1}>
          {title}
        </Text>
        <Text variant="caption" color="textMuted" numberOfLines={1}>
          {subtitle}
        </Text>
      </View>
      <View style={styles.amount}>
        <Text variant="bodyStrong" color={credit ? 'success' : 'text'} tabular numberOfLines={1}>
          {amount}
        </Text>
        {tx.status === 'pending' || tx.status === 'reversed' ? (
          <Text variant="caption" color={tx.status === 'pending' ? 'warning' : 'textMuted'}>
            {t(`tx.statuses.${tx.status}`)}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  icon: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  body: { flex: 1, minWidth: 0 },
  amount: { alignItems: 'flex-end' },
});
