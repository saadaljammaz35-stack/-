import type { CardDto } from '@sumu/contracts';
import { colors } from '@sumu/ui';
import { StyleSheet, View } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';
import { t } from '../strings/index.ts';
import { Icon } from '../ui/Icon.tsx';
import { Logo } from '../ui/Logo.tsx';
import { Txt } from '../ui/Txt.tsx';

const LOOK: Readonly<Record<CardDto['product'], { back: string; line: string }>> = {
  basic: { back: colors.greenDeep, line: '#2F7F69' },
  gold: { back: '#6E4A12', line: '#C99A4E' },
  signature: { back: '#16262C', line: '#5C7680' },
};

/** بطاقة بلاستيك اللعبة: الاسم والمنتج وآخر أربعة أرقام فقط، بلا رقم كامل ولا شعار حقيقي. */
export function PlayCard({ card, width }: { readonly card: CardDto; readonly width: number }) {
  const s = width / 360;
  const look = LOOK[card.product];
  const off = card.status !== 'active';
  const text = { color: colors.offWhite };
  return (
    <View
      testID={`card-${card.product}-${card.status}`}
      accessible
      accessibilityLabel={`${card.label}، ${card.productName}، ${t.cards.status[card.status]}، ${t.bank.accountEnding(card.last4)}`}
      style={[
        styles.card,
        { width, height: width / 1.62, borderRadius: 22 * s, backgroundColor: look.back },
        off && styles.off,
      ]}
    >
      <Svg
        width={width}
        height={width / 1.62}
        viewBox="0 0 360 222"
        style={StyleSheet.absoluteFill}
        aria-hidden
      >
        <Path
          d="M-20 222 L70 96 L160 222 Z M40 222 L150 62 L260 222 Z"
          fill="none"
          stroke={look.line}
          strokeOpacity={0.5}
          strokeWidth={1.2}
        />
        <Path
          d="M96 222 L150 148 L204 222 Z M34 222 L70 170 L106 222 Z"
          fill={look.line}
          fillOpacity={0.22}
        />
        <Rect x={300} y={84} width={38} height={29} rx={6} fill={colors.goldBright} />
        <Path d="M300 98.5h13M325 98.5h13M313 84v29M325 84v29" stroke="#8A5A0E" strokeWidth={1.2} />
      </Svg>
      <View style={[styles.inside, { padding: 20 * s }]}>
        <View style={styles.row}>
          <Txt
            w="bold"
            allowFontScaling={false}
            style={[text, { fontSize: 18 * s, lineHeight: 28 * s }]}
          >
            {card.label}
          </Txt>
          <Logo width={64 * s} on="green" />
        </View>
        <View style={styles.grow} />
        <View style={styles.row}>
          <View>
            <Txt
              w="bold"
              latin
              allowFontScaling={false}
              style={[text, { fontSize: 20 * s, lineHeight: 30 * s }]}
            >
              {`•••• ${card.last4}`}
            </Txt>
            <Txt
              w="medium"
              allowFontScaling={false}
              style={[text, { fontSize: Math.max(12.5, 14 * s), lineHeight: 22 * s }]}
            >
              {card.productName}
            </Txt>
          </View>
          <View style={styles.status}>
            <Icon
              name={off ? 'lock' : 'check'}
              size={15 * s}
              color={colors.offWhite}
              weight={2.4}
            />
            <Txt
              w="bold"
              allowFontScaling={false}
              style={[text, { fontSize: Math.max(12.5, 13.5 * s), lineHeight: 21 * s }]}
            >
              {t.cards.status[card.status]}
            </Txt>
          </View>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { overflow: 'hidden' },
  off: { opacity: 0.72 },
  inside: { flex: 1 },
  grow: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', gap: 10 },
  status: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: 10,
    paddingHorizontal: 9,
    paddingVertical: 3,
    backgroundColor: 'rgba(0, 0, 0, 0.26)',
  },
});
