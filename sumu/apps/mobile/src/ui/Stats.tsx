import type { CurrencyCode } from '@sumu/economy';
import { colors, type IconName } from '@sumu/ui';
import { StyleSheet, View } from 'react-native';
import { amount, spokenMoney, symbol } from '../lib/format.ts';
import { t } from '../strings/index.ts';
import { Icon } from './Icon.tsx';
import { useLayout } from './layout.ts';
import { fitNumber } from './numbers.ts';
import { Txt } from './Txt.tsx';

export interface Stat {
  readonly label: string;
  readonly value?: string;
  readonly minor?: string;
  readonly currency?: CurrencyCode;
  readonly hint?: string;
  readonly icon?: IconName;
  readonly hidden?: boolean;
  readonly testID?: string;
}

/** مربعات أرقام قصيرة، اثنين في الصف أو ثلاثة. الرقم الطويل يصغر ولا ينقص. */
export function Stats({
  items,
  columns = 2,
}: {
  readonly items: readonly Stat[];
  readonly columns?: 2 | 3;
}) {
  const { width, margin, cramped } = useLayout();
  const across = cramped ? 1 : columns;
  const tile = (width - margin * 2 - GAP * (across - 1)) / across;
  return (
    <View style={styles.grid}>
      {items.map((item) => (
        <Tile key={item.label} item={item} width={tile} small={across === 3} />
      ))}
    </View>
  );
}

function Tile({
  item,
  width,
  small,
}: {
  readonly item: Stat;
  readonly width: number;
  readonly small: boolean;
}) {
  const { fontScale } = useLayout();
  const { label, minor, currency = 'SAR', hint, icon, hidden = false } = item;
  const size = (small ? 16.5 : 19) * Math.min(fontScale, 1.5);
  const symbolSize = size * 0.68;
  const text =
    minor === undefined
      ? (item.value ?? '')
      : hidden
        ? t.common.hidden
        : amount(minor, currency, { decimals: 'auto' });
  const spoken =
    minor === undefined ? text : hidden ? t.common.hiddenSpoken : spokenMoney(minor, currency);
  const room = width - 26 - (minor === undefined ? 0 : symbolSize * 2.3 + 5);
  const fontSize = minor === undefined ? size : fitNumber(text, room, size, 11.5);
  return (
    <View
      testID={item.testID}
      accessible
      accessibilityLabel={`${label}، ${spoken}${hint === undefined ? '' : `، ${hint}`}`}
      style={[styles.tile, { width }]}
    >
      <View style={styles.head}>
        {icon === undefined ? null : <Icon name={icon} size={17} color={colors.greenLink} />}
        <Txt v="caption" w="medium" c="inkSoft" style={styles.label} maxFontSizeMultiplier={1.5}>
          {label}
        </Txt>
      </View>
      <View style={styles.value}>
        <Txt
          w="bold"
          c="inkStrong"
          allowFontScaling={false}
          latin={minor !== undefined}
          numberOfLines={minor === undefined ? 2 : 1}
          style={{ fontSize, lineHeight: fontSize * 1.45 }}
        >
          {text}
        </Txt>
        {minor === undefined || hidden ? null : (
          <Txt
            w="semibold"
            c="inkSoft"
            allowFontScaling={false}
            numberOfLines={1}
            style={{ fontSize: symbolSize, lineHeight: symbolSize * 1.6 }}
          >
            {symbol(currency)}
          </Txt>
        )}
      </View>
      {hint === undefined ? null : (
        <Txt v="caption" c="inkSoft" maxFontSizeMultiplier={1.5}>
          {hint}
        </Txt>
      )}
    </View>
  );
}

const GAP = 10;
const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: GAP },
  tile: {
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
    paddingHorizontal: 12,
    paddingVertical: 11,
    gap: 3,
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  label: { flexShrink: 1 },
  value: { flexDirection: 'row', alignItems: 'baseline', gap: 5 },
});
