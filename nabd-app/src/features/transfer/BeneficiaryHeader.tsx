import { StyleSheet, View } from 'react-native';

import type { Beneficiary } from '@/api';
import { Avatar, Text } from '@/components/ui';
import { useI18n } from '@/i18n';
import { ltr } from '@/lib/bidi';
import { bankForIban, maskIban } from '@/lib/iban';
import { useTheme } from '@/theme/ThemeProvider';

export function BeneficiaryHeader({ beneficiary }: { beneficiary: Beneficiary }) {
  const { t, lang } = useI18n();
  const { spacing } = useTheme();
  const bank = bankForIban(beneficiary.iban);
  return (
    <View style={[styles.row, { gap: spacing.md }]}>
      <Avatar name={beneficiary.name} size={48} />
      <View style={{ flex: 1 }}>
        <Text variant="bodyStrong" numberOfLines={1}>
          {beneficiary.name}
        </Text>
        <Text variant="caption" color="textMuted" numberOfLines={1}>
          {bank ? (lang === 'ar' ? bank.nameAr : bank.nameEn) : t('beneficiary.unknownBank')} · {ltr(maskIban(beneficiary.iban))}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({ row: { flexDirection: 'row', alignItems: 'center' } });
