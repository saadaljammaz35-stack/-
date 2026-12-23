import type { CurrencyCode, FormatOptions } from '@sumu/economy';
import { colors } from '@sumu/ui';
import { StyleSheet, View } from 'react-native';
import { amount, spokenMoney, symbol } from '../lib/format.ts';
import { t } from '../strings/index.ts';
import { fitNumber } from './numbers.ts';
import { Txt, type Weight } from './Txt.tsx';

const DOTS = '••••••';

interface MoneyProps extends FormatOptions {
  readonly minor: string;
  readonly currency: CurrencyCode;
  readonly size?: number;
  readonly currencySize?: number;
  readonly color?: string;
  readonly weight?: Weight;
  readonly currencyWeight?: Weight;
  /** الخصوصية: نقاط بدل الرقم، وقارئ الشاشة يقول «مخفي». */
  readonly hidden?: boolean;
  readonly room?: number;
  readonly showCurrency?: boolean;
  readonly gap?: number;
  /** يسبق المبلغ عند القراءة، مثل «رصيد اللعبة». */
  readonly spokenLabel?: string;
  readonly testID?: string;
}

/**
 * مبلغ بعملته: الرقم يميناً والعملة يساره كما في التصميم، والإشارة دائماً يسار الرقم.
 * حجم الخط ثابت مع تكبير الجهاز داخل البطاقات لأن الرقم يُحسب على المساحة المتاحة.
 */
export function Money({
  minor,
  currency,
  size = 16,
  currencySize = size * 0.72,
  color = colors.inkStrong,
  weight = 'bold',
  currencyWeight = 'semibold',
  hidden = false,
  room,
  showCurrency = true,
  gap = 7,
  spokenLabel,
  testID,
  ...format
}: MoneyProps) {
  const text = hidden ? DOTS : amount(minor, currency, format);
  const fontSize = room === undefined ? size : fitNumber(text, room, size);
  const spoken = hidden ? t.common.hiddenSpoken : spokenMoney(minor, currency);
  const fixed = room !== undefined;
  return (
    <View
      accessible
      testID={testID}
      accessibilityLabel={spokenLabel === undefined ? spoken : `${spokenLabel}، ${spoken}`}
      style={[styles.row, { gap }]}
    >
      <Txt
        w={weight}
        latin
        numberOfLines={1}
        allowFontScaling={!fixed}
        style={{ fontSize, lineHeight: fontSize * 1.42, color }}
      >
        {text}
      </Txt>
      {showCurrency && !hidden ? (
        <Txt
          w={currencyWeight}
          numberOfLines={1}
          allowFontScaling={!fixed}
          style={{ fontSize: currencySize, lineHeight: currencySize * 1.6, color }}
        >
          {symbol(currency)}
        </Txt>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'baseline' },
});
