import { colors } from '@sumu/ui';
import { ScrollView, StyleSheet } from 'react-native';
import { Press } from './Press.tsx';
import { Txt } from './Txt.tsx';

interface SegmentsProps<T extends string> {
  readonly label: string;
  readonly value: T;
  readonly options: readonly { readonly value: T; readonly label: string }[];
  readonly onChange: (value: T) => void;
}

/** اختيار واحد من عدة تصنيفات. المحدد بلون وإطار ويُعلن لقارئ الشاشة. */
export function Segments<T extends string>({ label, value, options, onChange }: SegmentsProps<T>) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      accessibilityRole="radiogroup"
      accessibilityLabel={label}
      contentContainerStyle={styles.row}
    >
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Press
            key={option.value}
            accessibilityRole="radio"
            accessibilityState={{ checked: selected, selected }}
            onPress={() => onChange(option.value)}
            style={[styles.chip, selected && styles.selected]}
          >
            <Txt v="label" w={selected ? 'bold' : 'medium'} c={selected ? 'greenDarker' : 'ink'}>
              {option.label}
            </Txt>
          </Press>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  row: { gap: 8, flexGrow: 1 },
  chip: {
    minHeight: 44,
    paddingHorizontal: 18,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.fieldBorder,
    backgroundColor: colors.surface,
    alignItems: 'center',
  },
  selected: { borderWidth: 2, borderColor: colors.greenDarker, backgroundColor: '#DEF0E3' },
});
