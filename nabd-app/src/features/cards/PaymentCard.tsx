import { StyleSheet, View } from 'react-native';

import type { Card, CardSecrets } from '@/api';
import { PulseLine, Text } from '@/components/ui';
import { useI18n } from '@/i18n';
import { ltr } from '@/lib/bidi';
import { palette } from '@/theme/tokens';
import { useTheme } from '@/theme/ThemeProvider';

function groupPan(pan: string): string {
  return pan.replace(/(\d{4})(?=\d)/g, '$1 ');
}

export function PaymentCard({ card, secrets, width }: { card: Card; secrets?: CardSecrets | null; width: number }) {
  const { t } = useI18n();
  const { radius, spacing, scheme } = useTheme();
  const frozen = card.status === 'frozen';
  const background = card.kind === 'virtual' ? palette.ink : scheme === 'dark' ? '#1D4A44' : palette.teal;

  return (
    <View
      accessible
      accessibilityLabel={`${t(card.kind === 'virtual' ? 'cards.virtual' : 'cards.physical')} ${card.network} •••• ${card.last4}`}
      style={[
        styles.card,
        { width, height: width / 1.586, borderRadius: radius.xl, backgroundColor: background, padding: spacing.xl, opacity: frozen ? 0.6 : 1 },
      ]}
    >
      <View style={styles.pulse} pointerEvents="none">
        <PulseLine width={width * 0.9} height={width * 0.45} color={palette.pulse} opacity={0.2} />
      </View>
      {/* Card faces are printed left-to-right in every market. */}
      <View style={[styles.face, { direction: 'ltr' }]}>
        <View style={styles.top}>
          <Text variant="heading" weight="bold" style={styles.white}>
            نَبض
          </Text>
          <Text variant="caption" weight="semibold" style={styles.muted}>
            {t(card.kind === 'virtual' ? 'cards.virtual' : 'cards.physical')}
          </Text>
        </View>
        <Text variant="heading" weight="semibold" tabular style={[styles.white, styles.pan]}>
          {ltr(secrets ? groupPan(secrets.pan) : `••••  ••••  ••••  ${card.last4}`)}
        </Text>
        <View style={styles.bottom}>
          <View style={{ gap: 2 }}>
            <Text variant="caption" style={styles.muted}>
              {card.holderName}
            </Text>
            <Text variant="label" weight="semibold" tabular style={styles.white}>
              {ltr(
                secrets
                  ? `${secrets.expiry}   CVV ${secrets.cvv}`
                  : `${String(card.expiryMonth).padStart(2, '0')}/${String(card.expiryYear).slice(-2)}`,
              )}
            </Text>
          </View>
          <Text variant="title" weight="bold" style={[styles.white, { fontStyle: card.network === 'visa' ? 'italic' : 'normal' }]}>
            {card.network === 'visa' ? 'VISA' : 'mada'}
          </Text>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { overflow: 'hidden', alignSelf: 'center' },
  pulse: { position: 'absolute', bottom: -10, left: 0 },
  face: { flex: 1, justifyContent: 'space-between' },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  bottom: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' },
  pan: { letterSpacing: 1.5, textAlign: 'left' },
  white: { color: '#FFFFFF' },
  muted: { color: 'rgba(255,255,255,0.7)' },
});
