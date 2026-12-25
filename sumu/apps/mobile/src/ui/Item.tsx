import type { CurrencyCode } from '@sumu/economy';
import { colors, type IconName } from '@sumu/ui';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { money, spokenMoney } from '../lib/format.ts';
import { t } from '../strings/index.ts';
import { Icon } from './Icon.tsx';
import { useLayout } from './layout.ts';
import { Press } from './Press.tsx';
import { Txt } from './Txt.tsx';

export type Tone = 'green' | 'gold' | 'gray' | 'red' | 'blue';
const DISC: Readonly<Record<Tone, { back: string; ink: string }>> = {
  green: { back: colors.mintRow, ink: colors.greenDarker },
  gold: { back: '#FAEFD9', ink: '#8A5A0E' },
  gray: { back: '#ECF0EE', ink: colors.inkSoft },
  red: { back: colors.dangerSoft, ink: colors.danger },
  blue: { back: '#E5EFF8', ink: '#1D4F80' },
};

export function Disc({
  icon,
  tone = 'green',
  size = 44,
}: {
  readonly icon: IconName;
  readonly tone?: Tone;
  readonly size?: number;
}) {
  const look = DISC[tone];
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size * 0.34,
        backgroundColor: look.back,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Icon name={icon} size={size * 0.55} color={look.ink} weight={1.8} />
    </View>
  );
}

export interface ItemProps {
  readonly icon?: IconName;
  readonly tone?: Tone;
  readonly leading?: ReactNode;
  readonly title: string;
  readonly subtitle?: string | undefined;
  /** مبلغ على الطرف، ومعه وصف صغير تحته مثل «باليوم». */
  readonly minor?: string | undefined;
  readonly currency?: CurrencyCode;
  readonly value?: string | undefined;
  readonly note?: string | undefined;
  readonly hidden?: boolean;
  readonly trailing?: ReactNode;
  readonly children?: ReactNode;
  readonly onPress?: (() => void) | undefined;
  readonly last?: boolean;
  /** بطاقة مستقلة بدل صف داخل قائمة. */
  readonly boxed?: boolean;
  readonly testID?: string;
}

/** صف القائمة الموحّد في كل الأقسام: رمز، عنوان ووصف، ثم مبلغ أو حالة. */
export function Item({
  icon,
  tone = 'green',
  leading,
  title,
  subtitle,
  minor,
  currency = 'SAR',
  value,
  note,
  hidden = false,
  trailing,
  children,
  onPress,
  last = false,
  boxed = false,
  testID,
}: ItemProps) {
  const shown = minor === undefined ? value : hidden ? t.common.hidden : money(minor, currency);
  const spoken =
    minor === undefined ? value : hidden ? t.common.hiddenSpoken : spokenMoney(minor, currency);
  const label = [title, subtitle, spoken, note].filter((part) => part !== undefined).join('، ');
  // المبلغ الطويل جنب صورة يخنق العنوان، فينزل تحته بدل ما تنقسم كلمات العنوان. العرض تقدير من طول النص.
  const { cramped, width, margin, fontScale } = useLayout();
  const row = width - margin * 2 - 28;
  const longest = Math.max(shown?.length ?? 0, note?.length ?? 0);
  const room =
    row -
    Math.min(longest * 8 * fontScale, row * 0.48) -
    (leading === undefined && icon === undefined ? 0 : 56) -
    (trailing === undefined || trailing === null ? 0 : 80);
  const stacked = cramped || (longest > 0 && room < 108 * fontScale);
  const side =
    shown === undefined && note === undefined ? null : (
      <View style={stacked ? null : styles.side}>
        {shown === undefined ? null : (
          <Txt w="bold" c="inkStrong" style={styles.value}>
            {shown}
          </Txt>
        )}
        {note === undefined ? null : (
          <Txt v="caption" c="inkSoft">
            {note}
          </Txt>
        )}
      </View>
    );
  const body = (
    <>
      <View style={styles.row}>
        {leading ?? (icon === undefined ? null : <Disc icon={icon} tone={tone} />)}
        <View style={styles.text}>
          <Txt w="semibold" c="inkStrong" style={styles.title}>
            {title}
          </Txt>
          {subtitle === undefined ? null : (
            <Txt v="label" c="inkSoft">
              {subtitle}
            </Txt>
          )}
          {stacked ? side : null}
        </View>
        {stacked ? null : side}
        {trailing}
      </View>
      {children}
    </>
  );
  const style = [styles.item, boxed ? styles.boxed : !last && styles.line];
  if (onPress === undefined) {
    return (
      <View testID={testID} style={style}>
        {body}
      </View>
    );
  }
  return (
    <Press testID={testID} onPress={onPress} accessibilityLabel={label} style={style}>
      {body}
    </Press>
  );
}

const styles = StyleSheet.create({
  item: { minHeight: 64, paddingVertical: 11, gap: 9, justifyContent: 'center' },
  line: { borderBottomWidth: 1, borderBottomColor: colors.lineWarm },
  boxed: {
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
    paddingHorizontal: 14,
    paddingVertical: 13,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  text: { flex: 1, gap: 1 },
  title: { fontSize: 16.5, lineHeight: 25 },
  side: { alignItems: 'flex-end', maxWidth: '48%' },
  value: { fontSize: 16, lineHeight: 25 },
});
