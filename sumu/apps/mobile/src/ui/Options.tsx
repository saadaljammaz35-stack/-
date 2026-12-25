import { colors, type IconName } from '@sumu/ui';
import { StyleSheet, View } from 'react-native';
import { Icon } from './Icon.tsx';
import { useLayout } from './layout.ts';
import { Press } from './Press.tsx';
import { Txt } from './Txt.tsx';

export interface Option<T> {
  readonly value: T;
  readonly label: string;
  readonly hint?: string;
  readonly side?: string;
  readonly icon?: IconName;
  readonly disabled?: boolean;
}

/** اختيار واحد من بطاقات عمودية. المحدد بإطار وعلامة، ويُعلن لقارئ الشاشة. */
export function Options<T extends string | number>({
  label,
  value,
  options,
  onChange,
  testID = 'option',
}: {
  readonly label: string;
  readonly value: T | null;
  readonly options: readonly Option<T>[];
  readonly onChange: (value: T) => void;
  readonly testID?: string;
}) {
  // المبلغ ينزل تحت الاسم إذا ضاق السطر عليه أو على الشرح، بدل ما تنقسم الكلمات.
  const { cramped, width, margin, fontScale } = useLayout();
  const card = width - margin * 2;
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={styles.list}>
      {options.map((option) => {
        const active = option.value === value;
        const length = option.side?.replace(/[\u200e\u200f]/g, '').length ?? 0;
        const side = length * 8.6 * fontScale;
        const rest = card - FRAME - (option.icon === undefined ? 0 : 34) - side;
        const below =
          cramped || side > card * 0.4 || (option.hint !== undefined && rest < 130 * fontScale);
        return (
          <Press
            key={option.value}
            testID={`${testID}-${option.value}`}
            accessibilityRole="radio"
            accessibilityState={{
              checked: active,
              selected: active,
              disabled: option.disabled === true,
            }}
            accessibilityLabel={[option.label, option.hint, option.side].filter(Boolean).join('، ')}
            disabled={option.disabled === true}
            onPress={() => onChange(option.value)}
            style={[
              styles.option,
              active && styles.active,
              option.disabled === true && styles.disabled,
            ]}
          >
            <View style={styles.row}>
              <View style={[styles.mark, active && styles.marked]}>
                {active ? <Icon name="check" size={14} color={colors.surface} weight={3} /> : null}
              </View>
              {option.icon === undefined ? null : (
                <Icon name={option.icon} size={23} color={colors.greenDarker} />
              )}
              <View style={styles.text}>
                <Txt w="semibold" c="inkStrong">
                  {option.label}
                </Txt>
                {option.hint === undefined ? null : (
                  <Txt v="label" c="inkSoft">
                    {option.hint}
                  </Txt>
                )}
                {option.side === undefined || !below ? null : (
                  <Txt w="bold" c="inkStrong">
                    {option.side}
                  </Txt>
                )}
              </View>
              {option.side === undefined || below ? null : (
                <Txt w="bold" c="inkStrong" style={styles.sideText}>
                  {option.side}
                </Txt>
              )}
            </View>
          </Press>
        );
      })}
    </View>
  );
}

/** الحواف والعلامة والفواصل حول النص. */
const FRAME = 74;

const styles = StyleSheet.create({
  list: { gap: 9 },
  option: {
    minHeight: 56,
    borderRadius: 15,
    borderWidth: 1,
    borderColor: colors.fieldBorder,
    backgroundColor: colors.surface,
    paddingHorizontal: 13,
    paddingVertical: 10,
  },
  active: { borderWidth: 2, borderColor: colors.greenDarker, backgroundColor: '#EFF8F1' },
  disabled: { opacity: 0.5 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  mark: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    borderColor: colors.fieldBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  marked: { borderColor: colors.greenDarker, backgroundColor: colors.greenDarker },
  text: { flex: 1 },
  sideText: { maxWidth: '42%' },
});
