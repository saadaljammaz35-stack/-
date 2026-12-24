import { colors, type IconName } from '@sumu/ui';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Icon } from './Icon.tsx';
import { Txt } from './Txt.tsx';

export type TagTone = 'mint' | 'gold' | 'gray' | 'red' | 'dark';

const LOOK: Readonly<Record<TagTone, { back: string; text: string }>> = {
  mint: { back: colors.mintTile, text: colors.greenDarker },
  gold: { back: colors.warningSoft, text: colors.warning },
  gray: { back: '#ECF0EE', text: colors.inkSoft },
  red: { back: colors.dangerSoft, text: colors.danger },
  dark: { back: 'rgba(255, 255, 255, 0.16)', text: colors.offWhite },
};

/** وصف قصير لحالة. اللون يساعد والنص يكفي وحده. */
export function Tag({
  text,
  tone = 'mint',
  icon,
}: {
  readonly text: string;
  readonly tone?: TagTone;
  readonly icon?: IconName;
}) {
  const look = LOOK[tone];
  return (
    <View style={[styles.tag, { backgroundColor: look.back }]}>
      {icon === undefined ? null : <Icon name={icon} size={15} color={look.text} weight={2} />}
      <Txt
        v="caption"
        w="bold"
        maxFontSizeMultiplier={1.5}
        style={[styles.text, { color: look.text }]}
      >
        {text}
      </Txt>
    </View>
  );
}

export function Tags({ children }: { readonly children: ReactNode }) {
  return <View style={styles.row}>{children}</View>;
}

const styles = StyleSheet.create({
  tag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 9,
    paddingHorizontal: 9,
    paddingVertical: 3,
    maxWidth: '100%',
  },
  text: { flexShrink: 1 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' },
});
