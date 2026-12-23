import type { CurrencyCode, FormatOptions } from '@sumu/economy';
import { colors } from '@sumu/ui';
import { use } from 'react';
import { StyleSheet, View } from 'react-native';
import { amount, spokenMoney, symbol } from '../lib/format.ts';
import { t } from '../strings/index.ts';
import { Inset } from './inset.ts';
import { useLayout } from './layout.ts';
import { fitNumber } from './numbers.ts';
import { Txt, type Weight } from './Txt.tsx';

const DOTS = '••••••';
/** عرض «ر.س» بوحدة em. بقية العملات أقصر. */
const SYMBOL_WIDTH = 2.26;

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
  /** عرض المكان المتاح للرقم وحده. الرقم الأطول يصغر ولا ينقص. */
  readonly room?: number;
  /** داخل البطاقات المرسومة الحجم ثابت، لأن مكان الرقم جزء من الرسم. */
  readonly fixed?: boolean;
  readonly showCurrency?: boolean;
  readonly gap?: number;
  /** يسبق المبلغ عند القراءة، مثل «رصيد اللعبة». */
  readonly spokenLabel?: string;
  readonly testID?: string;
}

/**
 * مبلغ بعملته: الرقم يميناً والعملة يساره كما في التصميم، والإشارة دائماً يسار الرقم.
 * يكبر مع خط الجهاز، ويوقف عند عرض المكان حتى لا يخرج رقم عن الشاشة.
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
  fixed = false,
  showCurrency = true,
  gap = 7,
  spokenLabel,
  testID,
  ...format
}: MoneyProps) {
  const { width, margin, fontScale } = useLayout();
  const text = hidden ? DOTS : amount(minor, currency, format);
  const spoken = hidden ? t.common.hiddenSpoken : spokenMoney(minor, currency);
  const grown = fixed ? 1 : Math.min(fontScale, 2);
  const symbolSize = currencySize * grown;
  const inset = use(Inset);
  const column = width - margin * 2 - inset - (showCurrency ? symbolSize * SYMBOL_WIDTH + gap : 0);
  const fontSize = fitNumber(text, room ?? column, size * grown);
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
        allowFontScaling={false}
        style={{ fontSize, lineHeight: fontSize * 1.42, color }}
      >
        {text}
      </Txt>
      {showCurrency && !hidden ? (
        <Txt
          w={currencyWeight}
          numberOfLines={1}
          allowFontScaling={false}
          style={{ fontSize: symbolSize, lineHeight: symbolSize * 1.6, color }}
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
