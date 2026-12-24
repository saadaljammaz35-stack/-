import { colors } from '@sumu/ui';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { Inset } from './inset.ts';
import { useLayout } from './layout.ts';
import { Txt } from './Txt.tsx';

const TOOTH = 26;

/** صف مثلثات نجدية خفيف أسفل البطاقة، من نقوش البيوت الطينية. */
function pattern(width: number): string {
  let d = '';
  for (let x = -TOOTH / 2; x < width + TOOTH; x += TOOTH) {
    d += `M${x} 22L${x + TOOTH / 2} 4L${x + TOOTH} 22Z`;
    d += `M${x + TOOTH / 2 - 3.4} 22L${x + TOOTH / 2} 16.4L${x + TOOTH / 2 + 3.4} 22Z`;
  }
  return d;
}

/** بطاقة الرقم الأهم في الشاشة: أخضر سُمُوّ الداكن وعليه نقش هادئ. */
export function Hero({
  label,
  side,
  children,
  testID,
}: {
  readonly label?: string;
  readonly side?: ReactNode;
  readonly children: ReactNode;
  readonly testID?: string;
}) {
  const { width, margin } = useLayout();
  const inner = width - margin * 2;
  return (
    <View testID={testID} style={styles.card}>
      <View style={styles.pattern} pointerEvents="none" aria-hidden>
        <Svg width={inner} height={22} viewBox={`0 0 ${inner} 22`}>
          <Path d={pattern(inner)} fill={colors.offWhite} fillOpacity={0.07} fillRule="evenodd" />
        </Svg>
      </View>
      {label === undefined && side === undefined ? null : (
        <View style={styles.head}>
          <Txt w="medium" style={styles.label}>
            {label}
          </Txt>
          {side}
        </View>
      )}
      <Inset value={36}>{children}</Inset>
    </View>
  );
}

/** نص ثانوي فوق البطاقة الخضراء. */
export function HeroText({
  children,
  strong = false,
}: {
  readonly children: ReactNode;
  readonly strong?: boolean;
}) {
  return (
    <Txt v="label" w={strong ? 'bold' : 'medium'} style={strong ? styles.strong : styles.soft}>
      {children}
    </Txt>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 24,
    backgroundColor: colors.greenDeep,
    paddingHorizontal: 18,
    paddingTop: 15,
    paddingBottom: 18,
    gap: 10,
    overflow: 'hidden',
  },
  pattern: { position: 'absolute', bottom: 0, start: 0, end: 0 },
  head: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: 10,
    rowGap: 6,
  },
  label: { color: colors.offWhite, fontSize: 15.5, flexShrink: 1 },
  soft: { color: 'rgba(253, 248, 242, 0.86)' },
  strong: { color: colors.offWhite },
});
