import { type CurrencyCode, formatMinor, parseAmountInput } from '@sumu/economy';
import { colors } from '@sumu/ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { money } from '../lib/format.ts';
import { Press } from '../ui/Press.tsx';
import { Txt } from '../ui/Txt.tsx';
import { AmountField } from './AmountField.tsx';
import { amountProblem, tidyAmount } from './amount.ts';

export interface AmountInput {
  readonly text: string;
  readonly currency: CurrencyCode;
  /** null = فاضي أو غير صحيح أو صفر. */
  readonly minor: bigint | null;
  readonly problem: string | null;
  readonly type: (text: string) => void;
  readonly put: (minor: bigint) => void;
}

/** حالة حقل مبلغ: النص كما كُتب، وقيمته بالهللات إن كانت صحيحة. */
export function useAmount(currency: CurrencyCode, initial: bigint | null = null): AmountInput {
  const [text, setText] = useState(initial === null ? '' : formatMinor(initial, currency));
  const parsed = parseAmountInput(text, currency);
  return {
    text,
    currency,
    minor: parsed.ok && parsed.minor > 0n ? parsed.minor : null,
    problem: amountProblem(parsed),
    type: setText,
    put: (minor) => setText(formatMinor(minor, currency)),
  };
}

/** حقل مبلغ بعنوانه وسببه القريب منه، ومبالغ جاهزة بضغطة. */
export function MoneyField({
  label,
  input,
  hint,
  problem = null,
  presets = [],
  testID = 'amount',
}: {
  readonly label: string;
  readonly input: AmountInput;
  readonly hint?: string | undefined;
  /** سبب من الشاشة نفسها، مثل تجاوز الرصيد. */
  readonly problem?: string | null;
  readonly presets?: readonly { readonly label?: string; readonly minor: bigint }[];
  readonly testID?: string;
}) {
  const [touched, setTouched] = useState(false);
  const shown = problem ?? (touched ? input.problem : null);
  return (
    <View style={styles.group}>
      <Txt v="label" w="semibold" c="ink">
        {label}
      </Txt>
      <AmountField
        testID={testID}
        label={label}
        value={input.text}
        currency={input.currency}
        invalid={shown !== null}
        hint={shown ?? hint ?? null}
        onChange={input.type}
        onBlur={() => {
          setTouched(input.text !== '');
          input.type(tidyAmount(input.text, input.currency));
        }}
      />
      {shown !== null || hint !== undefined ? (
        <Txt
          v="label"
          c={shown === null ? 'inkSoft' : 'danger'}
          w={shown === null ? 'regular' : 'medium'}
          accessibilityLiveRegion={shown === null ? 'none' : 'polite'}
        >
          {shown ?? hint}
        </Txt>
      ) : null}
      {presets.length === 0 ? null : (
        <View style={styles.presets}>
          {presets.map(({ label: name, minor }) => (
            <Press
              key={name ?? minor.toString()}
              onPress={() => input.put(minor)}
              accessibilityLabel={name ?? money(minor.toString(), input.currency)}
              style={styles.preset}
            >
              <Txt v="label" w="semibold" c="greenDarker" center>
                {name ?? formatMinor(minor, input.currency, { decimals: 'auto' })}
              </Txt>
            </Press>
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: 7 },
  presets: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  preset: {
    flexGrow: 1,
    minWidth: 72,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: colors.fieldBorder,
    backgroundColor: colors.surface,
    paddingHorizontal: 12,
  },
});
